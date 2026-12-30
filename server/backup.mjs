// A backup: everything that only this app knows, in one file. Restoring only adds: nothing that's here is ever deleted or replaced, and a file that isn't whole changes nothing.
// The file: a first line that says what it is, the version of this layout, then the parts one after the other: a few words about the backup, your settings, the database, and the
// files you attached. Each part is squeezed and ends with a checksum of its name and content. Tokens and keys are never in it: only what's named here gets in.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import { newer } from './app-update.mjs';
import { FILES } from './attach.mjs';
import { DATA_DIR, MEMBERS, PROVIDERS, VERSION, defaults, settings } from './config.mjs';
import { db, kvGet, kvSet, q, tx } from './db.mjs';
import { emit } from './events.mjs';
import { find, noteProjects } from './found.mjs';
import { guarded, repoNow } from './repos.mjs';
import { twinOf } from './twins.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TMP = path.join(DATA_DIR, 'backups', 'tmp'), END = '.accbackup', FIRST = Buffer.from('AI Command Center backup\n'), LAYOUT = 1;
const MOST = Number(process.env.ACC_BACKUP_MOST) || 500 * 2 ** 20; // so much of your attached files goes along, the newest first

// ---- What's in it ----
const json = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
/** Is there something in each of these columns that can be read? An empty one is fine. */
const reads = (r, ...columns) => columns.every((c) => r[c] == null || json(r[c]) !== undefined);
const has = (r, k, v) => (k in r ? { [k]: v } : {}); // an older table may not have it
const row = (sql) => (...a) => q(sql).get(...a);
const roomIn = (id) => String(id ?? '').replace(/^room:/, '');
/** A note to an answer in a group names it by its number, and that one is another here. */
const moved = (r, chat, now) => ({ ...r, ...has(r, 'message', now.rooms.has(roomIn(r[chat])) ? String(now.ids.room_messages.get(Number(r.message)) ?? r.message) : r.message) });
const known = (seats) => Array.isArray(seats) && seats.length > 0 && seats.every((s) => MEMBERS[s?.provider]);

/**
 * The tables of a backup, in the order they come back. One that isn't here stays out of it: see LEFT below.
 * by: what tells that a row is here already. Without it, the table's own key does. with: its rows only come along with something new: [table, column]. fresh: this number is given anew.
 * as(row, now): the row as it comes in here, or null if it stays out. now: { ids: table → old id → id here, added: table → ids that came in, chats, rooms: what's here }. tells: who hears of it.
 */
const TABLES = {
  projects: { tells: 'projects', as: project },
  chats: { tells: 'chats', as: chat },
  messages: { with: ['chats', 'chat_id'] },
  steps: { with: ['chats', 'chat_id'], fresh: 'n' },
  replaced: { with: ['chats', 'chat_id'] },
  turns: { with: ['chats', 'chat_id'], fresh: 'id', as: (r) => ({ ...r, parts: reads(r, 'parts') ? r.parts : '[]', state: r.state === 'working' ? 'stopped' : r.state }) },
  rooms: { by: 'id', tells: 'rooms', as: (r, now) => (known(json(r.seats)) && MEMBERS[r.lead] && Array.isArray(json(r.context_chats)) && reads(r, 'places') ? { ...r, status: 'idle', stage: null, project_id: now.ids.projects.get(r.project_id) ?? r.project_id } : null) },
  room_messages: { fresh: 'id', as: message },
  usage: { tells: 'limits', as: spent },
  readings: {},
  peaks: {},
  schedule: { by: 'id', tells: 'schedule', as: (r, now) => (reads(r, 'setup', 'days') && json(r.setup) ? { ...r, paused: 1, ...has(r, 'waits_from', null), setup: JSON.stringify(setup(json(r.setup), now)) } : null) },
  courses: { by: 'id', tells: 'courses', as: (r, now) => ({ ...r, projects: JSON.stringify((json(r.projects) || []).map((id) => now.ids.projects.get(id) ?? id)) }) },
  course_chats: { with: ['courses', 'course'] },
  course_dates: { with: ['courses', 'course'] },
  library: { tells: 'library', as: (r) => ({ ...r, there: null, size: null }) },
  library_days: {},
  queue: { by: 'id', tells: 'queue', as: (r, now) => (reads(r, 'setup', 'files') ? { ...r, ...has(r, 'setup', r.setup && JSON.stringify(setup(json(r.setup), now))), state: /^(done|failed)$/.test(r.state) ? r.state : 'stopped' } : null) },
  saved: { by: 'id', tells: 'saved', as: (r, now) => (reads(r, 'setup') ? { ...r, ...has(r, 'setup', r.setup && JSON.stringify(setup(json(r.setup), now))) } : null) },
  // The folder is still known, but nothing starts by itself until you turn it on again.
  watches: { with: ['saved', 'id'], tells: 'saved', as: (r) => ({ ...r, active: 0, error: null }) },
  labels: { by: 'id', same: 'name', tells: 'labels' },
  // A chat that has labels here keeps just those.
  chat_labels: { tells: 'chats', as: (r, now) => (now.labelled.has(r.chat_id) ? null : { ...r, label: now.ids.labels.get(r.label) ?? r.label }) },
  // A chat has one that's open at a time.
  reminders: { by: 'id', tells: 'reminders', as: (r) => (r.done_at == null && row('SELECT 1 FROM reminders WHERE chat = ? AND done_at IS NULL')(r.chat) ? null : { ...r, ...has(r, 'told_at', r.told_at ?? (r.at < Date.now() ? Date.now() : null)) }) },
  stars: { by: 'id', tells: 'stars', as: (r, now) => moved(r, 'chat', now) },
  snippets: { by: 'id', same: 'name', tells: 'snippets' },
  decks: { by: 'id', tells: 'cards', as: (r, now) => ({ ...moved(r, 'source', now), ...has(r, 'state', r.state === 'making' ? 'failed' : r.state) }) },
  cards: { with: ['decks', 'deck'] },
};
/** What stays out: how far the tools' records were read, what holds only for this moment or this Mac, and who may come in. test/backup.test.mjs stops when a table is in neither list. */
export const LEFT = ['kv', 'files', 'limits', 'cloud', 'library_seen', 'phones', 'saved_runs', 'bibs'];
export const tables = () => Object.keys(TABLES);
/** The few notes besides the tables that belong to you. With a colon at the end: all that start like this. */
const NOTES = ['from:', 'next:', 'pick:', 'twin:', 'codex-name:', 'claude-projects', 'web-projects', 'last-seats', 'agy-own', 'grok-own'];
/** Your settings without a token, a key, a program's place or a permission. */
const SETTINGS = ['name', 'ui', 'extras', 'autoContinue', 'notify', 'updates', 'plans', 'keep', 'tidy'], SECRET = /token|secret|passw|credential|cookie|keys?$/i;
const open = (v) => (Array.isArray(v) ? v.map(open) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(k)).map(([k, x]) => [k, open(x)])) : v);
const mySettings = () => { const s = settings(); return open(Object.fromEntries(SETTINGS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]))); };
/** What the page counts, from the numbers of the tables. */
const COUNTS = { chats: 'chats', groups: 'rooms', projects: 'projects', courses: 'courses', scheduled: 'schedule', queue: 'queue', saved: 'saved', labels: 'labels', reminders: 'reminders', stars: 'stars', snippets: 'snippets', cards: 'cards' };
const counted = (n) => Object.fromEntries(Object.entries(COUNTS).map(([k, t]) => [k, n[t] || 0]));

// ---- Writing the file ----
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
async function* part(name, size, from, level = 6) {
  const head = Buffer.from(JSON.stringify({ name, size })), sum = createHash('sha256').update(head), squeeze = zlib.createDeflateRaw({ level });
  yield u32(head.length); yield head;
  let n = 0;
  const fed = pipeline(async function* counted_() { for await (const c of from) { n += c.length; sum.update(c); yield c; } }, squeeze);
  fed.catch(() => {});
  for await (const b of squeeze) { yield u32(b.length); yield b; }
  await fed;
  if (n !== size) throw new Error('A file changed while it was being copied. Try again.');
  yield u32(0); yield sum.digest();
}
const small = (name, data) => { const b = Buffer.from(JSON.stringify(data)); return part(name, b.length, [b]); };
const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const FULL = 'There isn’t enough free space on this Mac for that.';
const own = (dir) => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; };
const room_ = async (bytes) => { const s = await fs.promises.statfs(own(TMP)); if (s.bavail * s.bsize < bytes * 1.1 + 50 * 2 ** 20) throw new Refused(FULL); };

/** What you attached, the newest first, up to the limit. left: what didn't fit. */
async function attachments(most) {
  const all = [];
  for (const d of await fs.promises.readdir(FILES, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && HEX.test(d.name)) for (const n of await fs.promises.readdir(path.join(FILES, d.name)).catch(() => [])) {
    const file = path.join(FILES, d.name, n), s = await fs.promises.lstat(file).catch(() => null);
    if (s?.isFile()) all.push({ name: `attachments/${d.name}/${n}`, file, size: s.size, at: s.mtimeMs });
  }
  const fit = [], left = { files: 0, bytes: 0 };
  let sum = 0;
  for (const f of all.sort((a, b) => b.at - a.at)) if (sum + f.size <= most) { sum += f.size; fit.push(f); } else { left.files++; left.bytes += f.size; }
  return { fit, left, sum };
}
const HEX = /^[\da-f]{8}$/;
const copyDatabase = (to) => new Promise((done, fail) => {
  const w = new Worker(new URL('./backup-copy.mjs', import.meta.url), { workerData: { from: path.join(DATA_DIR, 'data.db'), to, tables: tables(), notes: NOTES } });
  let got = null;
  w.on('message', (m) => { got = m; }); w.on('error', fail); w.on('exit', () => (got ? done(got) : fail(new Error('Your chats couldn’t be copied. Try again.'))));
});

let making = null, byItself = false;
/** Is a backup being written right now, or on its way into your folder? */
export const running = () => !!making || byItself;
/** Makes a backup in the app's own folder: { path, name, size, counts }. Whoever asked moves it to where it belongs. files: what you attached goes along. */
export function make({ files = true, most = MOST } = {}) {
  if (making) throw new Error('A backup is being made already. Wait until it’s done.');
  return (making = (async () => {
    await tidy();
    const dir = own(path.join(own(TMP), randomUUID())), copy = path.join(dir, 'data.db'), name = `AI Command Center ${day()}${END}`, file = path.join(dir, name);
    try {
      const a = files ? await attachments(most) : { fit: [], left: { files: 0, bytes: 0 }, sum: 0 };
      const db_ = ['data.db', 'data.db-wal'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0);
      await room_(db_ * 2 + a.sum);
      const n = await copyDatabase(copy), size = fs.statSync(copy).size, counts = { ...counted(n), files: a.fit.length, left: a.left };
      let written = 0;
      await pipeline(async function* all() {
        yield FIRST; yield u32(LAYOUT);
        yield* small('about.json', { version: VERSION, date: Date.now(), counts, files: FILES, bytes: size + a.sum });
        yield* small('settings.json', mySettings());
        yield* part('data.db', size, fs.createReadStream(copy));
        for (const f of a.fit) {
          const h = await fs.promises.open(f.file).catch(() => null); // you may have taken it out again meanwhile
          if (!h) continue;
          try { const s = (await h.stat()).size; yield* part(f.name, s, s ? h.createReadStream({ end: s - 1, autoClose: false }) : [], 1); written++; } finally { await h.close(); }
        }
        yield* small('end', { parts: written });
      }, fs.createWriteStream(`${file}.part`, { mode: 0o600, flush: true }));
      fs.renameSync(`${file}.part`, file); fs.rmSync(copy, { force: true });
      return { path: file, name, size: fs.statSync(file).size, counts: { ...counts, files: written } };
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e.code === 'ENOSPC' ? new Error(FULL) : e instanceof Refused ? new Error(e.message) : e; }
  })().finally(() => { making = null; }));
}
/** What was left behind more than a day ago goes. */
export async function tidy(now = Date.now()) {
  for (const n of await fs.promises.readdir(TMP).catch(() => [])) { const p = path.join(TMP, n), s = await fs.promises.lstat(p).catch(() => null); if (s && now - s.mtimeMs > DAY) await fs.promises.rm(p, { recursive: true, force: true }).catch(() => {}); }
}

// ---- Reading a file ----
/** Why a file isn't taken, in words for you. Everything else that goes wrong while reading means that it's damaged. */
class Refused extends Error {}
const DAMAGED = 'This backup is damaged, so nothing was restored. Try another one.', FOREIGN = 'This isn’t a backup of AI Command Center.', NEWER = 'This backup is from a newer version. Update AI Command Center first, then open it again.';
const BLOCK = 4 * 2 ** 20, SMALL = 2 ** 20;
/** Hands out exactly as many bytes as asked for. */
function taker(from) {
  const it = from[Symbol.asyncIterator]();
  let held = [], size = 0;
  return async (n) => {
    while (size < n) { const { value, done } = await it.next(); if (done) throw new Refused(DAMAGED); held.push(value); size += value.length; }
    const all = held.length === 1 ? held[0] : Buffer.concat(held);
    held = all.length > n ? [all.subarray(n)] : []; size = all.length - n;
    return all.subarray(0, n);
  };
}
/** The next part. to(name): a file for its content, or nothing: then a small one comes back as what it says, and any other is only checked. */
async function nextPart(take, to) {
  const length = (await take(4)).readUInt32BE();
  if (length > 4096) throw new Refused(DAMAGED);
  const head = Buffer.from(await take(length)), { name, size } = JSON.parse(head), sum = createHash('sha256').update(head);
  if (typeof name !== 'string' || !Number.isSafeInteger(size) || size < 0) throw new Refused(DAMAGED);
  const file = to(name), chunks = [], keep = !file && size <= SMALL;
  let n = 0;
  async function* blocks() { for (let l; (l = (await take(4)).readUInt32BE());) { if (l > BLOCK) throw new Refused(DAMAGED); yield take(l); } }
  // Never more than it says, so a small file can't fill the disk.
  async function* checked(from) { for await (const c of from) { n += c.length; if (n > size) throw new Refused(DAMAGED); sum.update(c); if (keep) chunks.push(c); if (file) yield c; } }
  await pipeline(blocks, zlib.createInflateRaw(), checked, file ? fs.createWriteStream(file, { mode: 0o600, flags: 'wx' }) : async (from) => { for await (const c of from) void c; });
  if (n !== size || !sum.digest().equals(await take(32))) throw new Refused(DAMAGED);
  return { name, size, value: keep && name.endsWith('.json') || name === 'end' ? JSON.parse(Buffer.concat(chunks)) : null };
}
/** Takes a whole backup in and checks all of it, before anything is changed. Returns { token, date, version, newer, counts }. */
export async function read(req) {
  await tidy();
  const token = randomUUID(), dir = own(path.join(own(TMP), token));
  try {
    const take = taker(req), first = await take(FIRST.length).catch(() => null);
    if (!first?.equals(FIRST)) throw new Refused(FOREIGN);
    if ((await take(4)).readUInt32BE() > LAYOUT) throw new Refused(NEWER);
    const got = { files: 0 };
    for (;;) {
      const p = await nextPart(take, (name) => {
        if (name === 'data.db') return path.join(dir, name);
        const [, folder, file] = /^attachments\/([^/]+)\/([^/\\\0]+)$/.exec(name) || [];
        if (!file || !HEX.test(folder) || file === '.' || file === '..') return null;
        got.files++;
        return path.join(own(path.join(dir, 'attachments', folder)), file);
      });
      if (p.name === 'end') { if (p.value.parts !== got.files) throw new Refused(DAMAGED); break; }
      if (p.name === 'about.json') { got.about = p.value; if (Number.isFinite(p.value?.bytes)) await room_(p.value.bytes); }
      if (p.name === 'settings.json') got.settings = p.value;
      if (p.name === 'data.db') got.db = true;
    }
    const a = got.about;
    if (!got.db || !Number.isFinite(a?.date) || !/^\d+\.\d+\.\d+$/.test(a.version) || typeof a.counts !== 'object') throw new Refused(DAMAGED);
    fs.writeFileSync(path.join(dir, 'about.json'), JSON.stringify({ ...a, settings: got.settings || {} }), { mode: 0o600 });
    return { token, date: a.date, version: a.version, newer: newer(a.version, VERSION), counts: a.counts };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(e instanceof Refused ? e.message : req.aborted ? 'The upload was interrupted.' : e.code === 'ENOSPC' ? FULL : DAMAGED);
  }
}

// ---- Bringing it back ----
/** A project is the same if it's for the same folder, repository or website project, whatever its name. */
function project(r, now) {
  const same = row('SELECT id FROM projects WHERE id = ?')(r.id) || (r.key && row('SELECT id FROM projects WHERE key = ?')(r.key)) || (!r.auto && ((r.path && row('SELECT id FROM projects WHERE auto IS NULL AND path = ?')(r.path)) || (r.repo && row('SELECT id FROM projects WHERE auto IS NULL AND LOWER(repo) = LOWER(?)')(r.repo))
    || (!r.path && !r.repo && r.cf_name && row('SELECT id FROM projects WHERE auto IS NULL AND cf_account IS ? AND cf_kind IS ? AND cf_name = ?')(r.cf_account, r.cf_kind, r.cf_name))));
  if (same) { now.ids.projects.set(r.id, same.id); return null; }
  if (r.path) now.folders.add(r.path);
  return r;
}
/** A chat that's here gets only the marks it doesn't have. One that isn't comes in whole. */
function chat(r, now) {
  if (!PROVIDERS[r.provider] || twinOf(r.id)) return null; // the full copy of this one is here
  const here = row('SELECT * FROM chats WHERE id = ?')(r.id);
  if (!here) { if (r.read_to) now.read.push(r.id); return { ...r, turn: r.turn === 'working' ? 'waiting' : r.turn }; }
  const fill = {};
  for (const k of ['done_at', 'note', 'pinned', 'read_to', 'name']) if (k in here && !here[k] && r[k]) fill[k] = r[k];
  if (here.placed == null && r.placed) Object.assign(fill, { placed: 1, project_key: r.project_key ?? null });
  const keys = Object.keys(fill);
  if (keys.length) { q(`UPDATE chats SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(fill), r.id); now.marks++; }
  return null;
}
/** The messages of a group that's here are here, too, but maybe under another number. */
function message(r, now) {
  if (now.added.rooms.has(r.room_id)) return r.author === 'you' || MEMBERS[r.author] ? { ...r, ...Object.fromEntries(['detail', 'steps'].filter((k) => k in r && !reads(r, k)).map((k) => [k, null])), status: r.status === 'writing' ? 'stopped' : r.status, activity: null } : null;
  const same = row('SELECT id FROM room_messages WHERE room_id = ? AND created_at = ? AND author = ?')(r.room_id, r.created_at, r.author);
  if (same) now.ids.room_messages.set(r.id, same.id);
  return null;
}
/** What a group or a chat in here used is noted under a number of this database. Under the same one, something else may stand here. */
function spent(r, now) {
  const [, kind, n] = /^(room|turn):(\d+)$/.exec(r.id) || [];
  if (!kind) return r;
  const id = now.ids[kind === 'room' ? 'room_messages' : 'turns'].get(Number(n));
  if (id !== undefined) return { ...r, id: `${kind}:${id}` };
  return row('SELECT ts FROM usage WHERE id = ?')(r.id)?.ts === r.ts ? null : { ...r, id: `${r.id}@${r.ts}` };
}
const setup = (s, now) => (s?.projectId ? { ...s, projectId: now.ids.projects.get(s.projectId) ?? s.projectId } : s);

/** One table. What's here already stays as it is. */
function bring(from, table, now) {
  const { by, same, fresh, with: along, as = (r) => r } = TABLES[table], columns = (d) => d.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name), mine = new Set(columns(db)), both = columns(from).filter((c) => mine.has(c));
  if (!both.length) return 0;
  const insert = db.prepare(`INSERT OR IGNORE INTO "${table}" (${both.filter((c) => c !== fresh).map((c) => `"${c}"`).join(', ')}) VALUES (${both.filter((c) => c !== fresh).map(() => '?').join(', ')})`);
  const here = by && db.prepare(`SELECT 1 FROM "${table}" WHERE "${by}" = ?`), alike = same && db.prepare(`SELECT "${by}" AS id FROM "${table}" WHERE LOWER("${same}") = LOWER(?)`);
  let n = 0;
  for (const was of from.prepare(`SELECT ${both.map((c) => `"${c}"`).join(', ')} FROM "${table}"${fresh ? ` ORDER BY "${fresh}"` : ''}`).iterate()) {
    if (along && !now.added[along[0]].has(was[along[1]])) continue;
    if (by && here.get(was[by])) continue;
    const twin = same && alike.get(was[same]);
    if (twin) { now.ids[table].set(was[by], twin.id); continue; }
    const r = as(was, now);
    if (!r) continue;
    // Your files lie in the app's own folder, and that one can be elsewhere on this Mac.
    const done = insert.run(...both.filter((c) => c !== fresh).map((c) => (typeof r[c] === 'string' ? now.place(r[c]) : r[c])));
    if (!done.changes) continue;
    n++;
    if (fresh) now.ids[table].set(was[fresh], Number(done.lastInsertRowid)); else if (r.id != null) now.added[table].add(r.id);
  }
  return n;
}
/** Lists get longer, and what has a name here keeps it. */
function bringNotes(from) {
  for (const { key, value } of from.prepare('SELECT key, value FROM kv').iterate()) {
    if (!NOTES.some((n) => (n.endsWith(':') ? key.startsWith(n) : key === n)) || typeof value !== 'string') continue;
    if (q('INSERT OR IGNORE INTO kv (key, value) VALUES (?, ?)').run(key, value).changes || key.includes(':')) continue;
    const there = json(value), here = kvGet(key);
    if (Array.isArray(here) && Array.isArray(there)) kvSet(key, [...new Set([...there, ...here])]);
    else if (key !== 'last-seats' && here && there && typeof here === 'object' && typeof there === 'object') kvSet(key, { ...there, ...here });
  }
  const web = Object.entries(kvGet('web-projects') || {}).map(([key, p]) => ({ key, ...p }));
  noteProjects(web); // it remembers them, so it has to hear of new ones
}
/** Your attached files, next to those that are here. Returns the ones that came in, so they can go again if something fails. */
function bringFiles(dir) {
  const from = path.join(dir, 'attachments'), done = [];
  for (const d of fs.existsSync(from) ? fs.readdirSync(from) : []) for (const n of fs.readdirSync(path.join(from, d))) {
    const to = path.join(own(path.join(FILES, d)), n);
    if (!fs.existsSync(to)) { fs.renameSync(path.join(from, d, n), to); done.push(to); }
  }
  return done;
}
const drop = (files) => { for (const f of files) { fs.rmSync(f, { force: true }); try { fs.rmdirSync(path.dirname(f)); } catch { /* there's more in it */ } } };
/** Only what nobody changed here yet. */
function bringSettings(saved, apply) {
  const now = settings(), first = defaults(), like = (a, b) => JSON.stringify(a) === JSON.stringify(b), group = (v) => v && typeof v === 'object' && !Array.isArray(v);
  for (const k of SETTINGS) {
    if (saved?.[k] === undefined || like(saved[k], now[k])) continue;
    const patch = group(saved[k]) && group(first[k]) ? Object.fromEntries(Object.entries(saved[k]).filter(([x, v]) => x in first[k] && like(now[k]?.[x], first[k][x]) && !like(v, first[k][x]))) : like(now[k], first[k]) ? saved[k] : undefined;
    // One that this version doesn't take is no reason to stop.
    if (patch !== undefined && !(group(patch) && !Object.keys(patch).length)) try { apply({ [k]: patch }); } catch { /* it stays as it is */ }
  }
}

/** Adds what a backup has and this Mac doesn't. All of it or nothing. apply: takes changed settings and checks them. missing: folders of your projects and pages that aren't on this Mac. */
export function restore(token, apply = () => {}) {
  const dir = path.join(TMP, String(token)), about = /^[\da-f-]{36}$/.test(token) ? json((() => { try { return fs.readFileSync(path.join(dir, 'about.json'), 'utf8'); } catch { return ''; } })()) : null;
  if (!about) throw new Error('This backup isn’t open any more. Open it again.');
  if (newer(about.version, VERSION)) throw new Error(`This backup is from version ${about.version}. Update AI Command Center first, then restore it.`);
  const old = typeof about.files === 'string' && about.files.endsWith(`${path.sep}attachments`) && about.files !== FILES ? about.files + path.sep : null;
  const now = { ids: {}, added: {}, folders: new Set(), read: [], marks: 0, labelled: new Set(), rooms: new Set(), place: (s) => (old && s.includes(old) ? s.replaceAll(old, FILES + path.sep) : s) };
  for (const t of tables()) { now.ids[t] = new Map(); now.added[t] = new Set(); }
  const n = {};
  let from = null, files = [];
  try {
    from = new DatabaseSync(path.join(dir, 'data.db'), { readOnly: true });
    from.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON');
    const there = new Set(from.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name)), here = new Set(q("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    if (!there.has('chats') || !there.has('kv')) throw new Error('no chats');
    files = bringFiles(dir);
    tx(() => {
      if (here.has('chat_labels')) now.labelled = new Set(db.prepare('SELECT DISTINCT chat_id FROM chat_labels').all().map((r) => r.chat_id));
      for (const t of tables()) {
        if (there.has(t) && here.has(t)) n[t] = bring(from, t, now);
        if (t === 'room_messages') now.rooms = new Set(q('SELECT id FROM rooms').all().map((r) => r.id));
      }
      // A second opinion belongs to one answer, and in a group that one has another number here.
      for (const id of now.added.rooms) { const about = json(row('SELECT about FROM rooms WHERE id = ?')(id)?.about); if (about) q('UPDATE rooms SET about = ? WHERE id = ?').run(JSON.stringify(moved(about, 'id', now)), id); }
      // What you had read stays read: that note also names the last try that failed, which has another number here.
      for (const id of now.read) { const r = row('SELECT read_to FROM chats WHERE id = ?')(id), m = /^(\d*,\d*,)(\d+)$/.exec(r?.read_to || ''); if (m && now.ids.turns.has(Number(m[2]))) q('UPDATE chats SET read_to = ? WHERE id = ?').run(m[1] + now.ids.turns.get(Number(m[2])), id); }
      bringNotes(from);
    });
  } catch (e) { drop(files); console.error('Backup:', e); throw new Error('This backup can’t be read, so nothing was changed. Try another one.'); } finally { from?.close(); }
  bringSettings(about.settings, apply);
  fs.rmSync(dir, { recursive: true, force: true });
  find();
  // Folders of courses count, too. Nobody looks where macOS would ask you first.
  for (const c of q('SELECT places FROM courses').all()) for (const p of json(c.places) || []) if (p?.kind === 'folder') now.folders.add(p.path);
  const missing = [...now.folders].filter((f) => typeof f === 'string' && !guarded(f) && !fs.existsSync(f));
  for (const f of now.folders) repoNow(f); // so each page can say whether its folder is here
  for (const kind of new Set([...Object.entries(n).filter(([, x]) => x).map(([t]) => TABLES[t].tells).filter(Boolean), 'chats', 'projects', 'settings'])) emit(kind);
  return { ...counted(n), files: files.length, marks: now.marks, missing: missing.slice(0, 50) };
}

// ---- By itself, into a folder you picked ----
const AUTO = 'backup:auto', KEEP = 5;
/** at: the last one that worked. made: the files it wrote itself, the newest first. Only these are ever deleted. */
const auto = () => ({ at: null, tried: null, error: null, folder: null, made: [], ...kvGet(AUTO) });
export function backups() {
  const { folder, every } = settings().backup, a = auto(), last = a.made[0];
  return { folder, every, running: running(), last: a.at && last ? { at: a.at, name: path.basename(last.path), path: last.path, size: last.size } : null, error: a.error, next: every && folder ? (a.at && a.folder === folder ? a.at + every * DAY : Date.now()) : null };
}
export async function lookAtBackup(now = Date.now()) {
  const { folder, every } = settings().backup, a = auto();
  if (!every || !folder || running()) return false;
  if (a.folder === folder && ((a.at && !a.error && now - a.at < every * DAY - HOUR) || (a.error && now - a.tried < HOUR))) return false;
  let made = null;
  byItself = true;
  try {
    // What an earlier one left when the app was closed in the middle of it.
    for (const n of await fs.promises.readdir(folder).catch(() => [])) if (n.startsWith('.AI Command Center ') && n.endsWith(`${END}.part`)) await fs.promises.rm(path.join(folder, n), { force: true }).catch(() => {});
    if (!(await fs.promises.stat(folder).catch(() => null))?.isDirectory()) throw new Error('The folder for your backups can’t be found. Pick it again, or connect its disk.');
    made = await make();
    let to = path.join(folder, made.name);
    for (let i = 2; fs.existsSync(to); i++) to = path.join(folder, made.name.replace(END, ` ${i}${END}`));
    const part_ = path.join(folder, `.${path.basename(to)}.part`);
    try { await fs.promises.copyFile(made.path, part_); await fs.promises.rename(part_, to); } finally { await fs.promises.rm(part_, { force: true }); }
    const all = [{ path: to, size: made.size, at: now }, ...a.made], old = all.filter((m) => path.dirname(m.path) === folder).slice(KEEP);
    // A file that isn't as this app left it is yours by now.
    for (const m of old) if ((await fs.promises.lstat(m.path).catch(() => null))?.size === m.size) await fs.promises.rm(m.path, { force: true });
    kvSet(AUTO, { at: now, tried: now, error: null, folder, made: all.filter((m) => !old.includes(m)).slice(0, 50) });
  } catch (e) {
    kvSet(AUTO, { ...a, tried: now, folder, error: /^E[A-Z]+/.test(e.code || '') ? 'The backup couldn’t be written into its folder. Check whether there’s room and whether you may change it.' : e.message });
  } finally { byItself = false; if (made) fs.rmSync(path.dirname(made.path), { recursive: true, force: true }); }
  emit('backup');
  return true;
}
export function startBackup() {
  const look = () => lookAtBackup().catch((e) => console.error('Backup:', e));
  setTimeout(look, 4 * MIN * PACE).unref(); setInterval(look, 10 * MIN * PACE).unref(); setInterval(() => tidy().catch(() => {}), HOUR).unref();
  tidy().catch(() => {});
}
