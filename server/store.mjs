import { db, q, tx } from './db.mjs';
import { onItsOwn } from './limit-store.mjs';

const DAY = 86_400_000;
const clip = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
export const titleFrom = (s) => clip(s, 80);

/** Adds or updates a chat. Only the fields given are changed; the user's own marks are never touched. */
export function upsertChat(c) {
  q(`INSERT INTO chats (id, provider, source, native_id) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).run(c.id, c.provider, c.source, c.nativeId);
  const cols = { title: c.title, cwd: c.cwd, branch: c.branch, model: c.model, url: c.url, project: c.project, exported_at: c.exportedAt, turn: c.turn, tasks_done: c.tasksDone, tasks_total: c.tasksTotal, created_at: c.createdAt, updated_at: c.updatedAt, first_text: c.firstText, last_text: c.lastText, last_role: c.lastRole, message_count: c.messageCount };
  const set = Object.entries(cols).filter(([, v]) => v !== undefined);
  if (set.length) q(`UPDATE chats SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...set.map(([, v]) => v), c.id);
}

export function addMessages(chatId, list) {
  let seq = q('SELECT COALESCE(MAX(seq), 0) n FROM messages WHERE chat_id = ?').get(chatId).n;
  const ins = q(`INSERT INTO messages (chat_id, mid, seq, role, text, ts) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id, mid) DO UPDATE SET text = excluded.text, ts = excluded.ts`);
  // A message you sent again is still in the tool's own file. Reading that file once more must not bring the first try back.
  const old = new Set(q('SELECT mid FROM replaced WHERE chat_id = ?').all(chatId).map((r) => r.mid));
  for (const m of list) if (!old.has(m.mid)) ins.run(chatId, m.mid, ++seq, m.role, m.text, m.ts ?? null);
}

/** Refreshes the counts and previews that the chat list shows. */
export function summarize(chatId) {
  const n = q('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(chatId).n;
  const last = q('SELECT role, text FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 1').get(chatId);
  const first = q("SELECT text FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY seq LIMIT 1").get(chatId);
  q('UPDATE chats SET message_count = ?, last_role = ?, last_text = ?, first_text = ? WHERE id = ?')
    .run(n, last?.role ?? null, last ? clip(last.text, 220) : null, first ? clip(first.text, 220) : null, chatId);
  arrived(chatId);
}

export function addUsage(u) {
  q(`INSERT INTO usage (id, provider, source, chat_id, model, ts, input, cached, output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET input = excluded.input, cached = excluded.cached, output = excluded.output`)
    .run(u.id, u.provider, u.source, u.chatId ?? null, u.model ?? null, u.ts, u.input | 0, u.cached | 0, u.output | 0);
}

/**
 * working: the assistant is active right now. waiting: it stopped and the next move is yours.
 * quiet: nothing for two days, an imported chat, or it goes on by itself once a limit has reset. done: you marked it done and nothing happened since.
 */
export function statusOf(c, now = Date.now()) {
  if (c.done_at && c.done_at >= (c.updated_at || 0)) return 'done';
  if (!c.turn) return 'quiet';
  const age = now - (c.updated_at || 0);
  if (c.turn === 'working' && age < 10 * 60_000) return 'working';
  if (onItsOwn('chat').includes(c.id)) return 'quiet';
  return age < 2 * DAY ? 'waiting' : 'quiet';
}

/** What stands at the end of a chat: its newest message, how long that one is by now, and a message of yours that got no answer. */
const endOf = (id) => {
  const m = q('SELECT seq, LENGTH(text) n FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 1').get(id);
  return [m?.seq, m?.n, q("SELECT MAX(id) n FROM turns WHERE chat_id = ? AND state = 'failed'").get(id).n].join();
};
const seen = (id) => { const end = endOf(id); return q('UPDATE chats SET read_to = ? WHERE id = ? AND read_to IS NOT ?').run(end, id, end).changes > 0; };
/** The chat in front of you. The page renews this while you look at it, so a window that's gone can't hold on to it. */
let inFront = null; // { id, until }
export function readChat(id, on) {
  if (on) inFront = { id, until: Date.now() + 45_000 };
  else if (inFront?.id === id) inFront = null;
  return seen(id);
}
/** Something new is in this chat. If you're looking at it, you've read it. */
export const arrived = (id) => { if (inFront?.id === id && inFront.until > Date.now()) seen(id); };
/** Chats in which an AI asks whether it may do something. They count as new until you've answered. */
export const asking = new Set();
/** Is there a reply you haven't seen, or the reason why there is none? */
function isUnread(c, status) {
  if (status !== 'waiting') return false;
  if (asking.has(c.id)) return true;
  const end = endOf(c.id);
  return c.read_to !== end && (c.last_role === 'assistant' || !end.endsWith(','));
}

const like = (s) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** Chats about code live in one of these tools. All others are regular chats. */
const CODING = "'claude-code', 'codex', 'antigravity'";

export function listChats({ provider, kind, status, search, cwd, limit = 60, offset = 0 } = {}) {
  const where = ['message_count > 0'];
  const args = [];
  if (provider) { where.push('provider = ?'); args.push(provider); }
  if (kind === 'coding' || kind === 'regular') where.push(`source ${kind === 'coding' ? '' : 'NOT '}IN (${CODING})`);
  if (cwd) { where.push("(cwd = ? OR substr(cwd, 1, ?) = ?)"); const p = cwd.replace(/[\\/]+$/, ''); const sep = p.includes('\\') ? '\\' : '/'; args.push(p, p.length + 1, p + sep); }
  if (search) {
    where.push(`(title LIKE ? ESCAPE '\\' OR id IN (SELECT DISTINCT chat_id FROM messages WHERE text LIKE ? ESCAPE '\\'))`);
    args.push(like(search), like(search));
  }
  // The same rules as statusOf, in SQL, so that paging and counts are right.
  const now = Date.now();
  const st = `CASE WHEN done_at IS NOT NULL AND done_at >= COALESCE(updated_at, 0) THEN 'done'
    WHEN turn IS NULL THEN 'quiet'
    WHEN turn = 'working' AND ${now} - COALESCE(updated_at, 0) < 600000 THEN 'working'
    WHEN id IN (${onItsOwn('chat').map((id) => `'${id.replaceAll("'", "''")}'`).join()}) THEN 'quiet'
    WHEN ${now} - COALESCE(updated_at, 0) < ${2 * DAY} THEN 'waiting' ELSE 'quiet' END`;
  const base = `FROM (SELECT *, ${st} AS status FROM chats) WHERE ${where.join(' AND ')}`;
  const counts = { all: 0, working: 0, waiting: 0, quiet: 0, done: 0, unread: 0 };
  // SQL text changes with the clock here, so it is not cached as a prepared statement.
  for (const r of raw(`SELECT status, COUNT(*) n ${base} GROUP BY status`).all(...args)) { counts[r.status] = r.n; counts.all += r.n; }
  for (const c of raw(`SELECT id, last_role, read_to ${base} AND status = 'waiting'`).all(...args)) if (isUnread(c, 'waiting')) counts.unread += 1;
  const only = status ? ' AND status = ?' : '';
  const chats = raw(`SELECT * ${base}${only} ORDER BY pinned DESC, updated_at DESC LIMIT ? OFFSET ?`).all(...args, ...(status ? [status] : []), limit, offset);
  return { chats: chats.map(present), counts };
}

const raw = (sql) => db.prepare(sql);

/** The folder's own name. A worktree that Claude Code made belongs to its project. */
export const folderName = (p) => (p || '').replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '').split(/[\\/]/).filter(Boolean).pop() || '';

/** A project at claude.ai. Until its name is known, only its id is kept, and that's nothing to show. */
export const UNNAMED = 'project-id:';
export const projectName = (c) => (c.project && !c.project.startsWith(UNNAMED) ? c.project : null);

const RESUME = { 'claude-code': (id) => `claude --resume ${id}`, codex: (id) => `codex resume ${id}`, antigravity: (id) => `agy --conversation ${id}` };

export function present(c) {
  const status = c.status || statusOf(c);
  return {
    id: c.id, provider: c.provider, source: c.source, title: c.title || c.first_text || 'Untitled chat', lastText: c.last_text, lastRole: c.last_role,
    cwd: c.cwd, project: projectName(c), branch: c.branch, model: c.model, url: c.url, createdAt: c.created_at, updatedAt: c.updated_at, messages: c.message_count,
    tasks: c.tasks_total ? { done: c.tasks_done || 0, total: c.tasks_total } : null,
    pinned: !!c.pinned, note: c.note || '', status, unread: isUnread(c, status), resume: /^[\w-]+$/.test(c.native_id) ? RESUME[c.source]?.(c.native_id) ?? null : null,
  };
}

export function getChat(id, { before, limit = 80 } = {}) {
  const c = q('SELECT * FROM chats WHERE id = ?').get(id);
  if (!c) return null;
  const rows = q('SELECT seq, role, text, ts FROM messages WHERE chat_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(id, before ?? Number.MAX_SAFE_INTEGER, limit + 1);
  const more = rows.length > limit;
  return { chat: present(c), messages: rows.slice(0, limit).reverse(), more };
}

export function markChat(id, { done, pinned, note }) {
  tx(() => {
    if (done !== undefined) q('UPDATE chats SET done_at = ? WHERE id = ?').run(done ? Date.now() : null, id);
    if (pinned !== undefined) q('UPDATE chats SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id);
    if (note !== undefined) q('UPDATE chats SET note = ? WHERE id = ?').run(String(note).slice(0, 5000), id);
  });
}
