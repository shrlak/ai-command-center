import { bare } from './attach.mjs';
import { db, q, tx } from './db.mjs';
import { onItsOwn } from './limit-store.mjs';
import { marksOf } from './marks.mjs';

const DAY = 86_400_000;
const clip = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
export const titleFrom = (s) => clip(bare(s), 80);

/** Adds or updates a chat. Only the fields given are changed; the user's own marks are never touched. */
export function upsertChat(c) {
  q(`INSERT INTO chats (id, provider, source, native_id) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).run(c.id, c.provider, c.source, c.nativeId);
  const cols = { title: c.title, cwd: c.cwd, branch: c.branch, model: c.model, level: c.level, url: c.url, project: c.project, project_key: c.projectKey, repo: c.repo, exported_at: c.exportedAt, turn: c.turn, tasks_done: c.tasksDone, tasks_total: c.tasksTotal, created_at: c.createdAt, updated_at: c.updatedAt, first_text: c.firstText, last_text: c.lastText, last_role: c.lastRole, message_count: c.messageCount };
  const set = Object.entries(cols).filter(([, v]) => v !== undefined);
  // An export doesn't move a chat out of the project that you chose for it.
  if (set.length) q(`UPDATE chats SET ${set.map(([k]) => (k === 'project_key' ? 'project_key = IIF(placed, project_key, ?)' : `${k} = ?`)).join(', ')} WHERE id = ?`).run(...set.map(([, v]) => v), c.id);
}

export function addMessages(chatId, list) {
  let seq = q('SELECT COALESCE(MAX(seq), 0) n FROM messages WHERE chat_id = ?').get(chatId).n;
  const ins = q(`INSERT INTO messages (chat_id, mid, seq, role, text, ts) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id, mid) DO UPDATE SET text = excluded.text, ts = COALESCE(excluded.ts, ts)`);
  // A message you sent again is still in the tool's own file. Reading that file once more must not bring the first try back.
  const old = new Set(q('SELECT mid FROM replaced WHERE chat_id = ?').all(chatId).map((r) => r.mid));
  const did = list.some((m) => m.role === 'step'), place = did && q('SELECT seq FROM messages WHERE chat_id = ? AND mid = ?');
  let at = seq;
  for (const m of list) {
    // Read once more, a step finds its message again by name.
    if (m.role === 'step') { addStep(chatId, (m.behind && place.get(chatId, m.behind)?.seq) ?? at, m); continue; }
    if (!old.has(m.mid)) ins.run(chatId, m.mid, ++seq, m.role, m.text, m.ts ?? null);
    if (did) at = place.get(chatId, m.mid)?.seq ?? at;
  }
  if (did) q('DELETE FROM steps WHERE chat_id = ? AND n <= (SELECT n FROM steps WHERE chat_id = ? ORDER BY n DESC LIMIT 1 OFFSET ?)').run(chatId, chatId, STEPS);
}
/** So many steps of a chat are kept, the newest ones. */
const STEPS = 400;
/** A step stands after the message that was the newest then. detail: what a helper answered, which comes later than the step itself. */
function addStep(chatId, after, { mid, text, detail, ts }) {
  if (text) q('INSERT INTO steps (chat_id, mid, after, text, ts) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chat_id, mid) DO NOTHING').run(chatId, mid, after, text, ts ?? null);
  if (detail) q('UPDATE steps SET detail = ? WHERE chat_id = ? AND mid = ?').run(detail.length > 12_000 ? `${detail.slice(0, 12_000).trimEnd()}…` : detail, chatId, mid);
}
/** What it did last, if that came after its last message. */
export const lastStep = (id) => q('SELECT text FROM steps WHERE chat_id = ? AND after >= (SELECT COALESCE(MAX(seq), 0) FROM messages WHERE chat_id = ?) ORDER BY n DESC LIMIT 1').get(id, id)?.text || null;

export const images = (n) => (n === 1 ? 'an image' : `${n} images`);
/** Names what you attached to a message, or says how many pictures it had. */
export const attached = (files, pictures = 0) => (files.length ? `Attached: ${files.join(', ')}` : pictures ? `Attached: ${images(pictures)}` : '');

/** Refreshes the counts and previews that the chat list shows. */
export function summarize(chatId) {
  const n = q('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(chatId).n;
  const last = q('SELECT role, text FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 1').get(chatId);
  const first = q("SELECT text FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY seq LIMIT 1").get(chatId);
  q('UPDATE chats SET message_count = ?, last_role = ?, last_text = ?, first_text = ? WHERE id = ?')
    .run(n, last?.role ?? null, last ? clip(bare(last.text), 220) : null, first ? clip(bare(first.text).replace(/\n\nAttached: [^\n]*$/, ''), 220) : null, chatId);
  arrived(chatId);
}

export function addUsage(u) {
  q(`INSERT INTO usage (id, provider, source, chat_id, model, ts, input, cached, output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET input = excluded.input, cached = excluded.cached, output = excluded.output`)
    .run(u.id, u.provider, u.source, u.chatId ?? null, u.model ?? null, u.ts, u.input | 0, u.cached | 0, u.output | 0);
}

/** Chats whose tool says it's still at work, although it wrote nothing for a while: a long command, a long thought. */
export const atWork = new Set();
/** Chats with a reminder that's due: it's your turn there, whatever else is going on, until you've answered or it's done. reminders.mjs keeps this list. */
export const nudged = new Set();
/**
 * working: the assistant is active right now. waiting: it stopped and the next move is yours.
 * quiet: nothing for two days, an imported chat, or it goes on by itself once a limit has reset. done: you marked it done and nothing happened since.
 */
export function statusOf(c, now = Date.now()) {
  if (nudged.has(c.id) && !(c.turn === 'working' && (now - (c.updated_at || 0) < 10 * 60_000 || atWork.has(c.id)))) return 'waiting';
  if (c.done_at && c.done_at >= (c.updated_at || 0)) return 'done';
  if (!c.turn) return 'quiet';
  const age = now - (c.updated_at || 0);
  if (c.turn === 'working' && (age < 10 * 60_000 || atWork.has(c.id))) return 'working';
  if (onItsOwn('chat').includes(c.id)) return 'quiet';
  return age < 2 * DAY ? 'waiting' : 'quiet';
}

/** What stands at the end of a chat: its newest message, how long that one is by now, and a message of yours that got no answer. */
const endOf = (id) => {
  const m = q('SELECT seq, LENGTH(text) n FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 1').get(id);
  return [m?.seq, m?.n, q("SELECT MAX(id) n FROM turns WHERE chat_id = ? AND state = 'failed'").get(id).n].join();
};
/** You've read this chat to its end. */
export const seen = (id) => { const end = endOf(id); return q('UPDATE chats SET read_to = ? WHERE id = ? AND read_to IS NOT ?').run(end, id, end).changes > 0; };
const lastAt = (id) => q('SELECT MAX(ts) t FROM messages WHERE chat_id = ?').get(id).t || 0;
/** For a chat that's about to be read again from its start: takes its messages out. What you had read stays read, even if the app finds more in there this time. */
export function readAgain(id) {
  if (q('SELECT read_to FROM chats WHERE id = ?').get(id)?.read_to === endOf(id)) q('UPDATE chats SET read_to = ? WHERE id = ?').run(`until ${lastAt(id)}`, id);
  q('DELETE FROM messages WHERE chat_id = ?').run(id); q('DELETE FROM steps WHERE chat_id = ?').run(id);
}
/** The chats in front of you: one, or two next to each other. The page renews this while you look at them, so a window that's gone can't hold on to them. */
const inFront = new Map(); // id → until
export function readChat(id, on) {
  const now = Date.now();
  for (const [k, until] of inFront) if (until < now) inFront.delete(k);
  if (on) inFront.set(id, now + 45_000); else inFront.delete(id);
  return seen(id);
}
/** Are you looking at this chat right now? */
export const front = (id) => inFront.get(id) > Date.now();
/** All of them. */
export const inView = () => [...inFront.keys()].filter(front);
/** Something new is in this chat. If you're looking at it, you've read it. */
export const arrived = (id) => { if (front(id)) seen(id); };
/** Chats in which an AI asks whether it may do something. They count as new until you've answered. */
export const asking = new Set();
/** Is there a reply you haven't seen, or the reason why there is none? */
function isUnread(c, status) {
  if (status !== 'waiting') return false;
  if (asking.has(c.id) || nudged.has(c.id)) return true;
  const end = endOf(c.id), until = c.read_to?.match(/^until (\d+)$/);
  if (until ? lastAt(c.id) <= until[1] && end.endsWith(',') : c.read_to === end) return false;
  return c.last_role === 'assistant' || !end.endsWith(',');
}

const ids = (list) => list.map((id) => `'${id.replaceAll("'", "''")}'`).join();
const like = (s) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** Claude Code in the cloud. These chats have a name and a time before their messages are here. */
export const CLOUD = 'claude-cloud';
/** Chats about code live in one of these tools. All others are regular chats. */
const CODING = `'claude-code', '${CLOUD}', 'codex', 'antigravity', 'grok'`;

/** places, folder: those of a project, see found.mjs. among: only these chats. group: makes something else than a list of them, from the SQL that picks them. */
export function listChats({ provider, kind, status, search, cwd, repo, projectKey, places, folder, label, among, group, ready, limit = 60, offset = 0 } = {}) {
  // A chat from the cloud is listed before its messages are here. ready: only chats that can be read.
  const where = [ready ? 'message_count > 0' : `(message_count > 0 OR source = '${CLOUD}')`];
  const args = [];
  // Duet's chats run on the Claude account, but you look for them on their own.
  if (provider) { where.push(provider === 'duet' ? "source LIKE 'duet-%'" : `provider = ?${provider === 'claude' ? " AND source NOT LIKE 'duet-%'" : ''}`); if (provider !== 'duet') args.push(provider); }
  if (kind === 'coding' || kind === 'regular') where.push(`source ${kind === 'coding' ? '' : 'NOT '}IN (${CODING})`);
  const within = (dir) => { const p = dir.replace(/[\\/]+$/, ''), sep = p.includes('\\') ? '\\' : '/'; args.push(p, p.length + 1, p + sep); return '(cwd = ? OR substr(cwd, 1, ?) = ?)'; };
  if (cwd) where.push(within(cwd));
  if (places) { args.push(...places); where.push(`(place_of(repo, cwd, project_key) IN (${places.map(() => '?').join()})${folder ? ` OR ${within(folder)}` : ''})`); }
  if (repo) { where.push('LOWER(repo) = LOWER(?)'); args.push(repo); }
  if (projectKey) { where.push('project_key = ?'); args.push(projectKey); }
  if (label) { where.push('id IN (SELECT chat_id FROM chat_labels WHERE label = ?)'); args.push(label); }
  if (among) { where.push('id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify([...among])); }
  if (search) {
    where.push(`(title LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR id IN (SELECT DISTINCT chat_id FROM messages WHERE text LIKE ? ESCAPE '\\'))`);
    args.push(like(search), like(search), like(search));
  }
  // The same rules as statusOf, in SQL, so that paging and counts are right.
  const now = Date.now();
  const st = `CASE WHEN id IN (${ids([...nudged])}) AND NOT (turn IS 'working' AND (${now} - COALESCE(updated_at, 0) < 600000 OR id IN (${ids([...atWork])}))) THEN 'waiting'
    WHEN done_at IS NOT NULL AND done_at >= COALESCE(updated_at, 0) THEN 'done'
    WHEN turn IS NULL THEN 'quiet'
    WHEN turn = 'working' AND (${now} - COALESCE(updated_at, 0) < 600000 OR id IN (${ids([...atWork])})) THEN 'working'
    WHEN id IN (${ids(onItsOwn('chat'))}) THEN 'quiet'
    WHEN ${now} - COALESCE(updated_at, 0) < ${2 * DAY} THEN 'waiting' ELSE 'quiet' END`;
  const base = `FROM (SELECT *, ${st} AS status FROM chats) WHERE ${where.join(' AND ')}`;
  const counts = { all: 0, working: 0, waiting: 0, quiet: 0, done: 0, unread: 0 };
  // SQL text changes with the clock here, so it is not cached as a prepared statement.
  for (const r of raw(`SELECT status, COUNT(*) n ${base} GROUP BY status`).all(...args)) { counts[r.status] = r.n; counts.all += r.n; }
  for (const c of raw(`SELECT id, last_role, read_to ${base} AND status = 'waiting'`).all(...args)) if (isUnread(c, 'waiting')) counts.unread += 1;
  const only = status ? ' AND status = ?' : '';
  if (group) return { groups: group(base + only, status ? [...args, status] : args), counts };
  const chats = raw(`SELECT * ${base}${only} ORDER BY pinned DESC, updated_at DESC LIMIT ? OFFSET ?`).all(...args, ...(status ? [status] : []), limit, offset);
  return { chats: chats.map(present), counts };
}

const raw = (sql) => db.prepare(sql);

/** A worktree that Claude Code made belongs to its main folder. */
export const mainFolder = (p) => (p || '').replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '');
export const folderName = (p) => mainFolder(p).split(/[\\/]/).filter(Boolean).pop() || '';

/** A project at claude.ai. Until its name is known, only its id is kept, and that's nothing to show. */
export const UNNAMED = 'project-id:';
/** The name a project has in this app comes first. You may have changed it. */
export function projectName(c) {
  const here = c.project_key && q('SELECT name FROM projects WHERE key = ?').get(c.project_key)?.name;
  return here || (c.project && !c.placed && !c.project.startsWith(UNNAMED) ? c.project : null);
}

const RESUME = { 'claude-code': (id) => `claude --resume ${id}`, [CLOUD]: (id) => `claude --teleport ${id}`, codex: (id) => `codex resume ${id}`, antigravity: (id) => `agy --conversation ${id}`, grok: (id) => `grok --resume ${id}` };

/** What it's called: the name you gave it comes first. */
export const titleOf = (c) => c.name || c.title || c.first_text || 'Untitled chat';
export function present(c) {
  const status = c.status || statusOf(c);
  return {
    id: c.id, provider: c.provider, source: c.source, title: titleOf(c), ...(c.name && { ownName: true, original: titleOf({ ...c, name: null }) }), lastText: c.last_text, lastRole: c.last_role,
    cwd: c.cwd, project: projectName(c), projectKey: c.project_key || null, repo: c.repo || null, branch: c.branch, model: c.model, url: c.url, createdAt: c.created_at, updatedAt: c.updated_at, messages: c.message_count,
    tasks: c.tasks_total ? { done: c.tasks_done || 0, total: c.tasks_total } : null,
    ...marksOf(c.id), tidied: status === 'done' && c.tidied === c.done_at ? c.tidied : null,
    pinned: !!c.pinned, note: c.note || '', status, unread: isUnread(c, status), resume: /^[\w-]+$/.test(c.native_id) ? RESUME[c.source]?.(c.native_id) ?? null : null,
  };
}

export function getChat(id, { before, limit = 80 } = {}) {
  const c = q('SELECT * FROM chats WHERE id = ?').get(id);
  if (!c) return null;
  const rows = q('SELECT mid, seq, role, text, ts FROM messages WHERE chat_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(id, before ?? Number.MAX_SAFE_INTEGER, limit + 1);
  const more = rows.length > limit;
  const messages = rows.slice(0, limit).reverse();
  return { chat: present(c), messages, steps: q('SELECT mid, after, text, detail, ts FROM steps WHERE chat_id = ? AND after >= ? AND after < ? ORDER BY n').all(id, more ? messages[0].seq : 0, before ?? Number.MAX_SAFE_INTEGER), more };
}

/** project: the one on the same website that you chose for a chat, or nothing. name: your own name for it, empty for the original one. */
export function markChat(id, { done, pinned, note, project, name }) {
  tx(() => {
    if (name !== undefined) q('UPDATE chats SET name = ? WHERE id = ?').run(clip(String(name ?? ''), 120) || null, id);
    if (done !== undefined) q('UPDATE chats SET done_at = ?, tidied = NULL, kept_at = ? WHERE id = ?').run(done ? Date.now() : null, done ? null : Date.now(), id);
    if (pinned !== undefined) q('UPDATE chats SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id);
    if (note !== undefined) q('UPDATE chats SET note = ? WHERE id = ?').run(String(note).slice(0, 5000), id);
    if (project !== undefined) q("UPDATE chats SET placed = 1, project_key = (SELECT key FROM projects WHERE projects.id = ? AND key LIKE provider || ':%') WHERE id = ? AND (source LIKE '%-export' OR source LIKE '%-live')").run(project || null, id);
  });
}
