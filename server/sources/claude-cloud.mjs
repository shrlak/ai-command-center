// Claude Code in the cloud: the chats at claude.ai/code. The official way to them from a computer is “claude --teleport”.
// Without an id it shows a list of the newest 20. The app opens that list on a screen of its own, reads it, and finds out there which chat is which.
// With an id it brings one chat with its messages to this computer. The app has it do so for “/usage”, which asks Claude nothing, reads the copy and deletes it.
import fs from 'node:fs';
import path from 'node:path';
import { place } from '../../web/js/turns.js';
import { launch, lastLine, parseLine, providerBin, run, stopTree, whenReady } from '../cli.mjs';
import { SCRATCH_DIR, settings } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { ownSession } from '../duet.mjs';
import { screenOf } from '../screen.mjs';
import { CLOUD, front, inView, seen, upsertChat } from '../store.mjs';
import { claudeCodeRoot, readWhole, saveSession } from './claude-code.mjs';
import { walk } from './jsonl.mjs';

/** An empty folder just for this. In a project's folder, the list would show only the chats of that project. */
const ROOM = path.join(SCRATCH_DIR, 'cloud');
const room = () => { fs.mkdirSync(ROOM, { recursive: true, mode: 0o700 }); return ROOM; };
/** What looks like a fresh copy of a chat's repository from outside. Claude Code hands a chat over only there. Nothing is ever fetched into it. */
const COPY = path.join(ROOM, 'repo');
const OPEN = { DISABLE_AUTOUPDATER: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0' }, QUIET = { ...OPEN, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
/**
 * A chat that may use your computer only opens on a trusted device. By its documentation, Claude Code can show that this computer is one only while nothing keeps
 * it from asking which features are on, so such a chat is asked for without that switch.
 */
const trusting = new Set();
async function ask(id, args, more) {
  const go = () => run(claude(), args, { ...more, env: trusting.has(id) ? OPEN : QUIET }), r = await go();
  if (trusting.has(id) || !/trusted.device/i.test(`${r.stderr}\n${r.stdout.slice(0, 2000)}`) || more.signal?.aborted) return r;
  trusting.add(id);
  return go();
}
const COLS = 400, ROWS = 60, LONGEST = 20_000;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;

const WHY = {
  missing: 'Claude Code isn’t installed on this computer yet.',
  windows: 'This works on a Mac and on Linux.',
  'signed-out': 'Claude Code isn’t signed in. Sign in under Settings, AIs.',
  first: 'Open Claude Code once in Terminal and answer its first questions. Then your cloud chats show up here.',
  ask: 'Claude Code wants to know if it may open an empty folder of this app. It reads the list from there.',
  service: 'Claude’s service didn’t answer. The app tries again by itself.',
  old: 'This version of Claude Code is too old for it. Update it under Settings, Updates.',
  changed: 'Claude Code shows the list in a way this version of the app can’t read.',
  gone: 'This chat is no longer at claude.ai.',
  trusted: 'Claude can use your computer in this chat, so it only opens on a trusted device. Run “claude /login” in Terminal, sign in, and press Try again within 10 minutes. That registers this computer.',
  elsewhere: 'Claude can use your computer in this chat, and it refused to open it here even after registering this computer again. Signing in once more doesn’t change that. The chat opens at claude.ai and in the Claude app.',
  paused: 'Claude can use your computer in this chat, and Claude’s service isn’t registering any computers for that right now. The app tries again by itself.',
};
/** words: what Claude Code says itself. That's the best there is when the app doesn't know the reason. */
const problem = (why, words) => {
  const said = /service|trusted/.test(why) && lastLine(words, 200).replace(/^error:\s*/i, '');
  return Object.assign(new Error(!said ? WHY[why] : why === 'trusted' ? `${WHY.trusted} Claude Code says: “${said}”` : `Claude Code couldn’t fetch this chat. It says: “${said}” The app tries again by itself.`), { why });
};
const claude = () => { const bin = providerBin('claude'); if (!bin) throw problem('missing'); if (process.platform === 'win32') throw problem('windows'); return bin; };

const chatId = (id) => `${CLOUD}:${id}`;
/** The same chat is “session_…” in its address and “cse_…” in some messages. */
const sid = (id) => id.replace(/^cse_/, 'session_');
const all = () => q('SELECT * FROM cloud').all(), one = (id) => q('SELECT * FROM cloud WHERE id = ?').get(id);

// ---- Reading the list ----
/** What the screen says: the chats, which chat a row stands for, a question, or why there's no list. Null while it's still loading. */
export function readList(grid) {
  const lines = grid.map((r) => r.join('').trimEnd()), find = (re) => lines.findIndex((l) => re.test(l));
  for (const l of lines) { const m = /--teleport ((?:session|cse)_\w+) from a checkout of (\S+?)\.?$/.exec(l); if (m) return { told: { id: sid(m[1]), repo: m[2] } }; }
  // “Updated”, “Session title”, and between them whatever this version of Claude Code has to say. “Origin” is there only while one of the chats has one.
  const cols = lines.map((l) => [...l.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ name: m[0].toLowerCase(), at: m.index })));
  const head = cols.findIndex((c) => c.length > 1 && c[0].name === 'updated' && c.at(-1).name === 'session title'), foot = find(/enter to resume/i);
  if (head >= 0 && foot > head) {
    const c = cols[head], at = c.at(-1).at, o = c.findIndex((x) => x.name === 'origin'), rows = [], names = {};
    const text = (cells, from, to) => cells.slice(from, to).join('').replace(/\s+/g, ' ').trim();
    for (const cells of grid.slice(head + 1, foot)) {
      const m = /^\s*([^\s\d]?)\s*(\d+)\.\s+(.+?)\s*$/.exec(cells.slice(0, c[1].at).join('')), title = text(cells, at);
      if (m && title) { names[title] = (names[title] || 0) + 1; rows.push({ n: +m[2], on: m[1] === '❯', ago: m[3], title, key: `${title}#${names[title]}`, ...(o > 0 && /remote control/i.test(text(cells, c[o].at, c[o + 1].at)) && { remote: true }) }); }
    }
    return rows.length && rows.every((r, i) => r.n === i + 1) ? { rows } : { why: 'changed' };
  }
  if (foot >= 0) return { why: 'changed' };
  if (find(/no cloud sessions yet/i) >= 0) return { rows: [] };
  if (find(/couldn.t load cloud sessions/i) >= 0) return { why: find(/sign-in|auth login/i) >= 0 ? 'signed-out' : 'service' };
  const yes = find(/yes, i trust this folder/i);
  if (yes >= 0) return { ask: lines.some((l) => l.trim() === ROOM || l.trim() === real(ROOM)), on: /^\s*❯/.test(lines[yes]) };
  return find(/welcome to claude code/i) >= 0 ? { why: 'first' } : null;
}
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

/** Is it fine to say that Claude Code may use that empty folder? Yes if the AIs may do everything anyway, otherwise once you've pressed the button. */
const fine = () => settings().may === 'all' || !!kvGet('cloud-folder');
export const allowFolder = () => kvSet('cloud-folder', true);

/**
 * Which chat has just been picked? Out here, Claude Code won't open one that belongs to a repository, and says which one that is. A chat without a repository
 * opens right away, so there only the tool's own log tells. It's stopped then, before anything is sent. sure: false as long as more may be on its way.
 */
function picked(file, sure) {
  let log = '';
  try { log = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const id = /Resuming code session ID: ((?:session|cse)_\w+)/.exec(log)?.[1], repo = /Session is for repository: (\S+?),? /.exec(log)?.[1];
  return id && (repo || sure || /no repo requirement/i.test(log)) ? { id: sid(id), repo: repo || '' } : null;
}
/** Opens the list once and closes it again. stranger(rows): a row the app can't place yet. Then the tool is asked which chat that is. */
async function look(stranger) {
  const bin = claude();
  await whenReady(bin);
  room();
  for (const f of fs.readdirSync(ROOM)) if (f === 'latest' || Date.now() - parseInt(f, 10) > MIN) fs.rmSync(path.join(ROOM, f), { force: true });
  return new Promise((done, fail) => {
    const from = Date.now(), log = path.join(ROOM, `${from}.log`);
    const child = launch(bin, ['--teleport', '--safe-mode', '--strict-mcp-config', '--debug-file', log], { cwd: ROOM, screen: { cols: COLS, rows: ROWS }, env: QUIET });
    let out = '', before = null, soon = null, over = false, downs = 0, said = false, list = null, key = null, moves = 0, asked = 0;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(soon); clearTimeout(late); stopTree(child); fn(v); };
    const late = setTimeout(() => (list ? end(done, { ...list, stuck: true }) : end(fail, problem('service'))), LONGEST);
    const again = (ms = 120) => { if (!over) soon ??= setTimeout(check, ms); };
    const press = (keys) => { if (child.stdin.writable) child.stdin.write(keys); };
    const check = () => {
      soon = null;
      if (/unknown option/i.test(out)) return end(fail, problem('old'));
      const s = readList(screenOf(out, COLS, ROWS)), now = JSON.stringify(s);
      if (asked) {
        const told = s?.told || picked(log, Date.now() - asked > 4 * SEC && !s?.rows);
        if (told) return end(done, { ...list, told: { ...told, row: list.rows.find((r) => r.key === key) } });
        return Date.now() - asked > 8 * SEC ? end(done, { ...list, stuck: true }) : again(50);
      }
      if (!s || (said && 'ask' in s)) return;
      // It counts once it looks the same twice in a row, so nothing is read while it's being drawn.
      if (now !== before) { before = now; return again(); }
      if (s.rows) {
        list ??= { rows: s.rows.map((r) => ({ ...r, ...span(r.ago, from, Date.now()) })), to: Date.now() };
        if (list.rows.some((r) => !r.hi)) return end(fail, problem('changed'));
        key ??= stranger(list.rows)?.key;
        const to = s.rows.findIndex((r) => r.key === key), on = s.rows.findIndex((r) => r.on);
        if (!key) return end(done, list);
        if (to < 0 || on < 0 || moves > 3) return end(done, { ...list, stuck: true });
        // Enter only once the mark stands on exactly that row.
        if (to === on) { asked = Date.now(); press('\r'); return again(50); }
        moves += 1; before = null;
        press((to > on ? '\x1b[B' : '\x1b[A').repeat(Math.abs(to - on)));
        return again();
      }
      if (s.why) return end(fail, problem(s.why));
      if (!s.ask || downs > 3) return end(fail, problem('changed'));
      if (!fine()) return end(fail, problem('ask'));
      before = null; said = s.on; downs += 1;
      press(s.on ? '\r' : '\x1b[B');
    };
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; again(); });
    child.stderr.resume();
    child.stdin.on('error', () => { /* it has ended */ });
    child.on('error', () => end(fail, problem('missing')));
    child.on('close', () => { if (soon) check(); if (list) end(done, { ...list, stuck: true }); end(fail, problem('service')); for (const f of [log, path.join(ROOM, 'latest')]) fs.rmSync(f, { force: true }); });
  });
}

// ---- Which chat is which ----
const UNIT = { s: [SEC, SEC], m: [MIN, MIN], h: [HOUR, HOUR], d: [DAY, DAY], w: [7 * DAY, 7 * DAY], mo: [30 * DAY, 31 * DAY], y: [365 * DAY, 366 * DAY] };
/** “3h ago” is rounded down, so it can be anything from 3 to 4 hours. from, to: when the list was drawn. */
export function span(ago, from, to) {
  const m = /^(in )?(\d+)(s|m|h|d|w|mo|y)( ago)?$/.exec(ago);
  if (!m || !m[1] === !m[4]) return null;
  const n = +m[2], [short, long] = UNIT[m[3]];
  // “in 5s”: the clock of the service is a little ahead of this one.
  return m[1] ? { lo: from + n * short, hi: to + (n + 1) * long } : { lo: from - (n + 1) * long, hi: to - n * short };
}
const meets = (k, r) => r.lo <= k.hi && r.hi >= k.lo;

/**
 * Finds the chats of the list among the known ones, by their name and by when something last happened: row → chat.
 * A row that could mean two chats, or none, is left out. told: what Claude Code has just said about such rows, by their key.
 */
export function match(rows, known, told = new Map()) {
  const of = new Map(), taken = new Set(), is = (r, k) => { of.set(r, k); taken.add(k.id); };
  for (const r of rows) { const k = told.has(r.key) && known.find((x) => x.id === told.get(r.key)); if (k) is(r, k); }
  for (const title of new Set(rows.map((r) => r.title))) {
    const rs = rows.filter((r) => r.title === title && !of.has(r)), ks = known.filter((k) => k.title === title && !taken.has(k.id));
    const last = ks.filter((k) => k.place).sort((a, b) => a.place - b.place);
    // Nothing happened in any chat of this name, so they stand in the same order as last time.
    if (rs.length && rs.length === last.length && rs.every((r, i) => meets(last[i], r))) rs.forEach((r, i) => is(r, last[i]));
    // Something happened in the only one of this name, and it was in the list just now.
    else if (rs.length === 1 && ks.length === 1 && ks[0].place) is(rs[0], ks[0]);
    else for (const r of rs) { const fit = ks.filter((k) => meets(k, r)); if (fit.length === 1 && rs.filter((x) => meets(fit[0], x)).length === 1) is(r, fit[0]); }
  }
  return of;
}

const about = () => kvGet(CLOUD) || {};
/** Since when the app follows these chats. What's older than that isn't new to you. */
function follow() { const a = about(); if (!a.since) kvSet(CLOUD, { ...a, since: Date.now() }); }
/** Puts the chat into the app's own list. */
function show(k, title, at, more) {
  if (k.gone === 2) return;
  upsertChat({ id: chatId(k.id), provider: 'claude', source: CLOUD, nativeId: k.id, title, repo: k.repo || undefined, url: `https://claude.ai/code/${k.id}`, ...(!k.loaded_at && at && { updatedAt: Math.round(at) }), ...more });
}
/** Writes down what the list says. Returns how many chats have a new name, are new, or have gone. */
function keep({ rows, to }, told) {
  const known = all(), of = match(rows, known, told), here = new Set([...of.values()].map((k) => k.id));
  let news = 0;
  tx(() => {
    q('UPDATE cloud SET place = NULL WHERE place IS NOT NULL').run();
    for (const [r, k] of of) {
      const same = k.lo && meets(k, r), lo = same ? Math.max(k.lo, r.lo) : r.lo, hi = same ? Math.min(k.hi, r.hi) : r.hi;
      // Up to r.hi something can have happened that isn't here yet. The clocks may differ a little.
      const stale = !k.loaded_at || r.hi + 15 * SEC > k.loaded_at;
      // The list also names archived chats. One that's known to be archived is back once something new happens in it, or if it had left the list before.
      // What Claude Code says about the archive itself settles it.
      const back = k.gone === 1 && !shelf?.ids.has(k.id) && (shelf?.whole || k.missed > 0 || !same), gone = back ? 0 : k.gone;
      q('UPDATE cloud SET title = ?, lo = ?, hi = ?, place = ?, missed = 0, gone = ?, stale = ? WHERE id = ?').run(r.title, lo, hi, r.n, gone, stale ? 1 : 0, k.id);
      const before = q('SELECT title FROM chats WHERE id = ?').get(chatId(k.id));
      show(k, r.title, Math.min(to, (lo + hi) / 2));
      if (back) q('UPDATE chats SET done_at = NULL WHERE id = ?').run(chatId(k.id));
      if (back || (k.gone !== 2 && before?.title !== r.title)) news++;
    }
    // A chat that ought to stand in the list and doesn't was archived or deleted at claude.ai. Once can be a hiccup.
    const last = rows.at(-1), few = known.filter((k) => !k.gone).length <= 20 && rows.length < 20;
    if (rows.every((r) => r.remote || of.has(r))) for (const k of known) {
      if (k.gone === 2 || here.has(k.id) || !(few || (last && k.lo > last.hi))) continue;
      if (k.gone) { if (!k.missed) q('UPDATE cloud SET missed = 1 WHERE id = ?').run(k.id); continue; }
      const missed = k.missed + 1;
      q('UPDATE cloud SET missed = ?, gone = ? WHERE id = ?').run(missed, missed > 1 ? 1 : 0, k.id);
      if (missed > 1) { q('UPDATE chats SET done_at = ? WHERE id = ?').run(to, chatId(k.id)); news++; }
    }
  });
  return news;
}

/** Claude Code has just said that this chat is archived, so it counts as done here. */
function archived(id) {
  shelf?.ids.add(id);
  q('UPDATE cloud SET gone = 1, missed = 0 WHERE id = ? AND gone = 0').run(id);
  q('UPDATE chats SET done_at = ? WHERE id = ?').run(Date.now(), chatId(id));
}

/** What's archived, as Claude Code last said. whole: that was all of it, so whatever isn't among it isn't archived. */
let shelf = null, notBefore = 0;
/**
 * Asks Claude Code which chats are archived. That sends nothing to Claude and uses nothing of the plan. Claude Code doesn't document this question,
 * so only an answer that says itself that it's about the archive counts. Without that flag it would be the list of all chats.
 */
async function askShelf() {
  const ids = new Set(), asked = new Set();
  let pipe, whole = false, said = null;
  const next = (cursor) => { asked.add(cursor); pipe.write(`${JSON.stringify({ type: 'control_request', request_id: 'shelf', request: { subtype: 'list_cloud_sessions', only_archived: true, ...(cursor && { cursor }) } })}\n`); };
  await run(claude(), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--safe-mode', '--strict-mcp-config', '--tools', '', '--no-session-persistence'], {
    cwd: SCRATCH_DIR, env: OPEN, timeout: 45 * SEC, input: `${JSON.stringify({ type: 'control_request', request_id: 'hello', request: { subtype: 'initialize' } })}\n`, talk: (p) => { pipe = p; },
    onLine: (line) => {
      const d = parseLine(line), r = d?.type === 'control_response' ? d.response : null, a = r?.response;
      if (r?.request_id === 'hello') return next('');
      if (r?.request_id !== 'shelf') return;
      if (r.subtype !== 'success') said = /support|unknown/i.test(r.error) ? 'no' : null;
      else if (a?.only_archived === true && Array.isArray(a.sessions)) {
        said = 'yes';
        for (const s of a.sessions) if (typeof s?.id === 'string') ids.add(sid(s.id));
        const more = a.next_cursor;
        if (typeof more === 'string' && more && !asked.has(more) && asked.size < 40) return next(more);
        whole = !more && !a.truncated;
      } else if (Array.isArray(a?.sessions)) said = 'no';
      pipe.end();
    },
  });
  return { ids, whole, said };
}
/** Chats you archived at claude.ai count as done here, and come back once you take them out of the archive. Returns how many changed. */
export async function readShelf() {
  if (Date.now() < notBefore) return 0;
  let r = null;
  try { r = await askShelf(); } catch { /* no network, or a version that doesn't know how to be asked. The list says what's wrong. */ }
  // A version that can't tell isn't asked again all the time, and what an earlier one said no longer counts. An update may change that.
  if (r?.said === 'no') shelf = null;
  if (r?.said !== 'yes') { notBefore = Date.now() + (r?.said === 'no' ? HOUR : 5 * MIN); return 0; }
  shelf = r;
  let news = 0;
  tx(() => {
    for (const k of all()) {
      if (k.gone === 0 && shelf.ids.has(k.id)) archived(k.id);
      else if (k.gone === 1 && k.place && shelf.whole && !shelf.ids.has(k.id)) {
        q('UPDATE cloud SET gone = 0, missed = 0 WHERE id = ?').run(k.id);
        q('UPDATE chats SET done_at = NULL WHERE id = ?').run(chatId(k.id));
      } else continue;
      news++;
    }
  });
  return news;
}
// Up to version 1.8.1, a chat whose last reply was cut off got the time at which the app fetched it, over and over. Its real time is that of its last message.
if (!kvGet('cloud-times')) {
  q(`UPDATE chats SET updated_at = COALESCE((SELECT MAX(m.ts) FROM messages m WHERE m.chat_id = chats.id AND m.ts <= c.hi + 60000), c.hi)
     FROM cloud c WHERE c.id = chats.native_id AND chats.source = ? AND c.loaded_at IS NOT NULL AND chats.updated_at > c.hi + 60000`).run(CLOUD);
  kvSet('cloud-times', true);
}

let askAgain = 0;
/** Reads the list. Returns how many chats have news there. Their messages come with nextLoad(). One under Remote Control runs on a computer of yours, and comes from there. */
export async function syncClaudeCloud() {
  follow();
  const told = new Map();
  for (let news = 0; ;) {
    const list = await look((rows) => (told.size < 25 && Date.now() >= askAgain ? rows.find((r) => !r.remote && !match(rows, all(), told).has(r)) : null));
    if (list.stuck) askAgain = Date.now() + 5 * MIN;
    const t = list.told;
    if (t) {
      told.set(t.row.key, t.id);
      q(`INSERT INTO cloud (id, title, repo, lo, hi, gone) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, repo = excluded.repo`).run(t.id, t.row.title, t.repo, t.row.lo, t.row.hi, t.id === ownSession() ? 2 : 0);
    }
    news += keep(list, told);
    if (!t) return news;
  }
}

// ---- Bringing chats over ----
const NAME = /^[\w.-]+\/[\w.-]+$/;
/** Where Claude Code hands this chat over: what looks like a copy of its repository, or a plain folder if it has none. */
function standIn(repo) {
  room();
  if (!repo) return ROOM;
  if (!NAME.test(repo)) throw problem('service');
  for (const d of ['objects', 'refs']) fs.mkdirSync(path.join(COPY, '.git', d), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(COPY, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(COPY, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/${repo}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  return COPY;
}
/** Claude Code tells a computer that isn't registered yet from one that was refused all the same. Only for the first does it help to sign in. */
const trustOf = (text) => (/paused/i.test(text) ? 'paused' : /still refused|isn.t one\b.*open it at/i.test(text) ? 'elsewhere' : 'trusted');
const reasonOf = (text) => (/session not found/i.test(text) ? 'gone' : /trusted.device/i.test(text) ? trustOf(text) : /unknown option/i.test(text) ? 'old' : /not logged in|log ?in|sign.?in|\bauth/i.test(text) ? 'signed-out' : 'service');
/** Claude Code saves its copy where it saves every chat: in a folder named after the one it ran in. */
const copies = (dir) => path.join(claudeCodeRoot(), real(dir).replace(/[^a-z\d]/gi, '-'));
const toss = (copy) => { fs.rmSync(copy, { force: true }); fs.rmSync(copy.slice(0, -'.jsonl'.length), { recursive: true, force: true }); };
// Copies that were left behind because the app was closed in the middle. Nobody else uses these two folders.
for (const d of [copies(ROOM), copies(COPY)]) for (const [f, stat] of walk(d, 0, (n) => n.endsWith('.jsonl'))) if (Date.now() - stat.mtimeMs > 5 * MIN) toss(f);

/** Has something you sent from here not turned up in the chat yet? Then Claude is about to start, whatever the copy says. */
function onItsWay(id) {
  const t = q("SELECT text, after_seq afterSeq, created_at at FROM turns WHERE chat_id = ? AND state = 'done' ORDER BY id DESC LIMIT 1").get(id);
  if (!t || Date.now() - t.at > 10 * MIN) return false;
  return !place({ ...t, state: 'done', exact: true, parts: [] }, q('SELECT seq, role, text FROM messages WHERE chat_id = ? AND seq > ?').all(id, t.afterSeq)).you;
}
const looksLike = (id) => { const c = q('SELECT message_count n, last_text t, updated_at at, turn, title, tasks_done d, repo FROM chats WHERE id = ?').get(id); return c ? Object.values(c).join('|') : ''; };

async function load(k, fresh = true) {
  const id = chatId(k.id), from = Date.now();
  const r = await ask(k.id, ['-p', '/usage', '--teleport', k.id, '--output-format', 'json', '--safe-mode', '--strict-mcp-config', '--tools', ''], { cwd: standIn(k.repo), timeout: 2 * MIN });
  const a = parseLine(lastLine(r.stdout, Infinity)), says = `${r.stderr}\n${a?.is_error ? a.result : ''}`;
  if (r.code || !a?.session_id || a.is_error) {
    // The chat moved to another repository, or the app didn't know which one it belongs to.
    const repo = /from a checkout of (\S+?)\.?$/m.exec(says)?.[1];
    if (repo && fresh && repo !== k.repo) { q('UPDATE cloud SET repo = ? WHERE id = ?').run(repo, k.id); return load({ ...k, repo }, false); }
    if (/remote control session/i.test(says)) { q('UPDATE cloud SET gone = 2 WHERE id = ?').run(k.id); q('DELETE FROM chats WHERE id = ? AND message_count = 0').run(id); return 1; }
    throw problem(reasonOf(says), says);
  }
  const file = [copies(ROOM), copies(COPY)].map((d) => path.join(d, `${a.session_id}.jsonl`)).find((f) => fs.existsSync(f)) || walk(claudeCodeRoot(), 1, (n) => n === `${a.session_id}.jsonl`)[0]?.[0];
  if (!file) throw problem('service');
  let cut = false;
  const chat = { id, source: CLOUD, nativeId: k.id }, before = looksLike(id);
  try {
    // Only what comes from the cloud is part of the chat. The rest Claude Code writes down while it brings the chat over. Some of that looks like it came from
    // the cloud too, for example after a reply that was cut off, and only its time gives it away. Counting it would make an old chat look busy for good.
    const s = await readWhole(file, chat, (d) => {
      if (d.remoteSourced !== true || Date.parse(d.timestamp) >= from) return null;
      if (d.isCompactSummary || d.subtype === 'compact_boundary') cut = true;
      return { ...d, cwd: undefined, gitBranch: undefined };
    });
    show(k, k.title, (k.lo + k.hi) / 2);
    const c = q('SELECT created_at, updated_at FROM chats WHERE id = ?').get(id), sent = onItsWay(id);
    saveSession(chat, { ...s, title: k.title || undefined, created: c.created_at || s.created, updated: sent ? Math.max(s.updated || 0, c.updated_at) : s.updated, turn: sent ? 'working' : s.turn, branch: /^Branch '([^']+)' wasn/m.exec(r.stderr)?.[1] });
    // What happened before the app came to know this chat isn't new to you.
    if (!k.loaded_at && (s.updated || 0) < about().since) seen(id);
  } finally { toss(file); }
  q('UPDATE cloud SET loaded_at = ?, took = ?, cut = MAX(cut, ?), stale = 0, tries = 0, next_at = NULL, error = NULL WHERE id = ?').run(from, Date.now() - from, cut ? 1 : 0, k.id);
  return looksLike(id) === before ? 0 : 1;
}

/** Chats that come first: you've just opened them or written in them. id → { until, every } */
const wanted = new Map();
let current = null, rest = null, fails = 0;
/** sent: you've written in this chat, so there will be more to fetch soon. again: you've pressed “Try again”. */
const refused = new Map(), needsTrust = (k) => /trusted device/i.test(k.error || '');
export function wantCloud(id, { sent, again } = {}) {
  const k = one(q('SELECT native_id FROM chats WHERE id = ?').get(id)?.native_id), now = Date.now();
  // You may have signed in since then, so opening such a chat is reason enough to try it.
  const signIn = k && needsTrust(k) && now - (refused.get(k.id) || 0) > 30 * SEC;
  if (!k || (!sent && !again && !signIn && ((k.loaded_at && !k.stale) || k.next_at > now))) return;
  if (again) q('UPDATE cloud SET next_at = NULL, error = NULL WHERE id = ?').run(k.id);
  if (sent || !wanted.has(k.id)) wanted.set(k.id, { sent, until: now + (sent ? 10 : 1) * MIN, every: 4 * SEC });
}
/** The chat whose messages are to be fetched next, or null. quiet: an old one that nobody waits for. */
function next(who, pace) {
  const now = Date.now(), can = '(next_at IS NULL OR next_at <= ?)';
  rest ??= now + 8 * SEC * pace; // the app has enough to do in its first seconds
  for (const [id, w] of wanted) {
    const k = one(id);
    if (!k || now > w.until || (w.open && !front(chatId(id)))) { wanted.delete(id); continue; }
    if (now - (w.last || 0) >= Math.max(w.every * pace, 3 * (k.took || 0))) { w.last = now; return k; }
  }
  if (now < rest) return null;
  // A long chat takes longer to fetch, so it has to wait longer.
  const due = (k, every, times) => now - k.loaded_at >= Math.max(every * pace, times * (k.took || 0));
  // The one in front of you comes first, so you can follow it, also when you write in it on your phone.
  for (const id of who === 'main' ? inView() : []) {
    const k = q(`SELECT cloud.*, chats.turn FROM cloud JOIN chats ON chats.native_id = cloud.id AND chats.source = '${CLOUD}' WHERE chats.id = ? AND gone = 0 AND loaded_at IS NOT NULL AND ${can}`).get(id, now);
    if (k && due(k, (k.turn === 'working' ? 4 : 10) * SEC, k.turn === 'working' ? 3 : 6)) return k;
  }
  // An archived one too: its last answer may have come right before you put it away.
  const news = q(`SELECT * FROM cloud WHERE place IS NOT NULL AND gone < 2 AND stale = 1 AND ${can} ORDER BY place LIMIT 1`).get(now);
  if (news) return news;
  // Claude is at work in these. When it's done, the list says so. Until then, a look now and then shows how far it is.
  for (const k of q(`SELECT cloud.* FROM cloud JOIN chats ON chats.native_id = cloud.id AND chats.source = '${CLOUD}' WHERE chats.turn = 'working' AND chats.updated_at > ? AND gone = 0 AND loaded_at IS NOT NULL AND ${can} ORDER BY loaded_at`).all(now - 30 * MIN, now)) {
    if (due(k, who === 'main' ? 20 * SEC : who ? MIN : 5 * MIN, who === 'main' ? 12 : 40)) return k;
  }
  const old = q(`SELECT * FROM cloud WHERE loaded_at IS NULL AND gone < 2 AND ${can} ORDER BY hi DESC LIMIT 1`).get(now);
  return old && { ...old, quiet: true };
}
/** Fetches the messages of one chat, if there's one to fetch. Returns null if not, otherwise { changed, quiet } once that's done. */
export function nextLoad(who, pace = 1) {
  if (current) return null;
  const k = next(who, pace);
  if (!k) return null;
  current = k.id;
  return load(k).then((changed) => {
    fails = 0; rest = Date.now() + (k.quiet ? 2.5 * SEC : 0) * pace;
    const at = chatId(k.id);
    if (!wanted.get(k.id)?.sent || (!onItsWay(at) && q('SELECT turn FROM chats WHERE id = ?').get(at)?.turn !== 'working')) wanted.delete(k.id);
    return { id: chatId(k.id), changed: !!changed, quiet: k.quiet };
  }, (e) => {
    const gone = e.why === 'gone', only = gone || /^(trusted|elsewhere|paused)$/.test(e.why), tries = k.tries + 1; // only: this one chat, so the others needn't wait
    fails += only ? 0 : 1; rest = Date.now() + (only ? 2.5 * SEC : Math.min(30 * MIN, 15 * SEC * 2 ** Math.min(7, fails))) * pace;
    q('UPDATE cloud SET tries = ?, next_at = ?, error = ?, gone = MAX(gone, ?) WHERE id = ?').run(tries, Date.now() + (gone ? 365 * DAY : (only ? 6 * HOUR : Math.min(DAY, MIN * 2 ** tries)) * pace), e.why ? e.message : WHY.service, gone ? 1 : 0, k.id);
    if (gone) q('UPDATE chats SET done_at = ? WHERE id = ? AND done_at IS NULL').run(Date.now(), chatId(k.id));
    const w = wanted.get(k.id), at = chatId(k.id);
    if (e.why === 'trusted') refused.set(k.id, Date.now());
    if (w?.sent && !gone) w.every *= 2;
    else if (e.why === 'trusted' && front(at)) wanted.set(k.id, { until: w?.open ? w.until : Date.now() + 15 * MIN, every: 30 * SEC, last: Date.now(), open: true }); // the steps are on the screen, so it shows up soon after you've signed in
    else wanted.delete(k.id);
    return { id: chatId(k.id), changed: true, quiet: false };
  }).finally(() => { current = null; });
}

/** Writes into the chat at claude.ai. Claude goes on with it there, so the answer comes with one of the next loads. */
export async function sendToCloud(id, text, signal) {
  const r = await ask(id, ['-p', '--cloud', id, '--output-format', 'json'], { cwd: room(), input: text, timeout: MIN, signal });
  const a = parseLine(lastLine(r.stdout, Infinity)), says = a?.error || lastLine(r.stderr);
  if (a?.ok) return;
  if (/is archived/i.test(says)) archived(id);
  if (/is archived/i.test(says)) throw Object.assign(new Error('This chat is archived at claude.ai, so nothing can be added to it.'), { gone: true });
  const why = reasonOf(says || '');
  throw Object.assign(problem(why, why === 'trusted' ? says : ''), { gone: why === 'gone' });
}

// ---- For the pages ----
/** What the chat page has to know: are its messages here, why not, and is a part of them missing? */
export function cloudView(id) {
  const k = one(q('SELECT native_id FROM chats WHERE id = ?').get(id)?.native_id);
  return k ? { here: !!k.loaded_at, error: k.loaded_at ? null : k.error, cut: !!k.cut, gone: k.gone === 1, ...(!k.loaded_at && needsTrust(k) && { trust: true, says: /says: “(.+?)”/.exec(k.error)?.[1] }), ...(!k.loaded_at && k.error === WHY.elsewhere && { elsewhere: true }) } : null;
}
/** away: chats that Claude opens only in its own app or on its website, so waiting doesn't bring them here. */
export const cloudCount = () => ({ ...q("SELECT COUNT(*) total, COUNT(loaded_at) here, COUNT(CASE WHEN loaded_at IS NULL AND error LIKE 'Claude can use your computer in this chat%' THEN 1 END) away FROM cloud WHERE gone < 2").get() });

/**
 * A list of older chats from elsewhere, since Claude Code itself only names the newest 20:
 * { kind, from, repos: [names], chats: [[id, which of the repos or -1, created, last changed, archived, title]] }, times in minutes after `from`.
 */
export const isCloudList = (d) => d?.kind === 'claude-code-cloud' && d.from > 0 && Array.isArray(d.repos) && Array.isArray(d.chats);
export function takeCloudList({ from, repos, chats }) {
  let all = 0, added = 0;
  follow();
  tx(() => {
    for (const [short, at, created, updated, archived, title] of chats) {
      if (!/^\w{8,60}$/.test(short) || !(updated >= 0) || typeof title !== 'string') continue;
      const id = `session_${short}`, repo = NAME.test(repos[at] || '') ? repos[at] : '', lo = from + updated * MIN;
      all++;
      // What Claude Code says about a chat itself is newer than any list.
      if (one(id)) { q("UPDATE cloud SET repo = ? WHERE id = ? AND COALESCE(repo, '') = ''").run(repo, id); show(one(id)); continue; }
      q('INSERT INTO cloud (id, title, repo, lo, hi, gone) VALUES (?, ?, ?, ?, ?, ?)').run(id, title.trim(), repo, lo, lo + MIN, archived ? 1 : 0);
      show(one(id), title.trim(), lo, { createdAt: from + created * MIN });
      if (archived) q('UPDATE chats SET done_at = ? WHERE id = ?').run(Date.now(), chatId(id));
      added++;
    }
  });
  return { all, added };
}
