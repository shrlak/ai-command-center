// Every file that an AI made or changed in a chat or a group, and every file you added to a message, in one list. It fills itself in the background: one chat
// at a time, the newest first, only chats that have changed and are calm again, and in small pieces, so that nothing waits for it. The files themselves are never opened.
import fs from 'node:fs';
import path from 'node:path';
import { copyOf } from './access.mjs';
import { filesIn, isPicture } from './attach.mjs';
import { filesOf } from './changes.mjs';
import { DATA_DIR, HOME, MEMBERS } from './config.mjs';
import { inProject, membersOf } from './courses.mjs';
import { db, q, tx } from './db.mjs';
import { emit, listen } from './events.mjs';
import { byPlace, nowhere } from './found.mjs';
import { guarded, mayLook } from './repos.mjs';
import { getRoom } from './rooms.mjs';
import { atWork, mainFolder, titleOf } from './store.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, SEC = 1000, MIN = 60 * SEC;
const within = (p, dir) => !!dir && p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// ---- Which files count ----
const TYPES = {
  code: 'c h cc cpp cxx hpp hh ino m mm swift py ipynb js mjs cjs jsx ts tsx java kt kts go rs rb php cs fs scala r jl lua pl sh bash zsh fish ps1 bat sql html htm css scss less vue svelte v sv vhd vhdl s asm cmake make mk gradle proto graphql tcl f f90 f95',
  doc: 'md markdown mdx txt rtf tex bib pdf doc docx odt pages ppt pptx odp key epub rst adoc org',
  image: 'png jpg jpeg gif webp heic heif svg tif tiff bmp ico psd ai avif',
  data: 'csv tsv json jsonl ndjson geojson xml yaml yml toml ini plist xls xlsx ods numbers parquet mat npy npz h5 hdf5 db sqlite dat log',
};
const TYPE = new Map(Object.entries(TYPES).flatMap(([t, l]) => l.split(' ').map((x) => [x, t])));
const typeOf = (name) => TYPE.get(path.extname(name).slice(1).toLowerCase()) || (/^(makefile|dockerfile|cmakelists\.txt|gemfile|rakefile)$/i.test(name) ? 'code' : /^(readme|license|changelog)$/i.test(name) ? 'doc' : 'other');
db.function('file_type', { deterministic: true }, (name) => typeOf(String(name)));

/** What tools build or keep for themselves, and what's only there for a moment. */
const BUILT = new Set(['node_modules', '.git', 'build', '.build', 'dist', 'DerivedData', '__pycache__', '.pytest_cache', '.venv', 'venv', '.next', '.cache', '.gradle', 'Pods', 'tmp', '.tmp', 'temp']), LEFTOVER = /^\.DS_Store$|~$|\.(?:tmp|temp|swp|pyc|part)$/i;
const COPIES = path.join(DATA_DIR, 'repos');
/** home: the folder the work was in. Only what's below it says that a file was built: your own folder may be called “build”. */
export function counts(file, home) {
  if (!path.isAbsolute(file) || LEFTOVER.test(path.basename(file))) return false;
  const top = [COPIES, home, mainFolder(home), HOME].find((d) => within(file, d));
  if (top !== COPIES && nowhere(file)) return false;
  const steps = (top ? path.relative(top, file) : file).split(path.sep), dirs = steps.slice(0, -1);
  // The hidden folders in your home folder belong to the tools: their plans, notes and settings.
  return !dirs.some((d) => BUILT.has(d)) && !(top === HOME && dirs[0]?.startsWith('.') && dirs[0] !== '.config');
}

// ---- Is it still there? ----
const folders = new Map(); // folder → { at, may }
/** Looks for a file: { there, size }. Null where macOS would ask you first, also if only a link leads there. Then nobody looks. */
async function look(file) {
  const dir = path.dirname(file);
  let f = folders.get(dir);
  if (!f || Date.now() - f.at > 10 * MIN) { if (folders.size > 2000) folders.clear(); folders.set(dir, (f = { at: Date.now(), may: guarded(file) ? false : mayLook(dir) })); }
  return await f.may ? stat(file, fs.promises.lstat) : { there: null, size: null };
}
const stat = (file, ask) => ask(file).then((s) => (s.isDirectory() ? { there: 0, size: null } : { there: 1, size: s.size }), (e) => ({ there: e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 0 : null, size: null }));
const soonOr = (job, ms, other) => { let t; return Promise.race([job, new Promise((r) => { t = setTimeout(r, ms, other); })]).finally(() => clearTimeout(t)); }; // a disk in the network that doesn't answer
const learn = (file, s) => q('UPDATE library SET there = ?, size = ? WHERE path = ? AND (there IS NOT ? OR size IS NOT ?)').run(s.there, s.size, file, s.there, s.size).changes;

// ---- Filling it ----
/** The day of a moment, as a number: 20261230. */
export const dayOf = (at) => { const d = new Date(at); return d.getFullYear() * 10_000 + (d.getMonth() + 1) * 100 + d.getDate(); };
/** guess: nobody wrote down when, so the time of the chat stands in for it. That counts only once, however often the chat is read. */
function worked(r) {
  const key = [r.path.toWellFormed(), r.chat || '', r.room || ''];
  if (r.kind !== 'added' && !(r.guess && q('SELECT 1 FROM library_days WHERE path = ? AND chat = ? AND room = ? LIMIT 1').get(...key))) q('INSERT OR IGNORE INTO library_days (day, path, chat, room) VALUES (?, ?, ?, ?)').run(dayOf(r.at), ...key);
}
const put = (r) => q(`INSERT INTO library (path, chat, room, provider, name, folder, kind, at, there, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(path, chat, room) DO UPDATE SET kind = IIF(kind = 'made', kind, excluded.kind), at = MAX(at, excluded.at), provider = excluded.provider, there = excluded.there, size = excluded.size`)
  .run(r.path.toWellFormed(), r.chat || '', r.room || '', r.provider, path.basename(r.path).toWellFormed(), path.dirname(r.path).toWellFormed(), r.kind, r.at, r.there, r.size);
const seen = (id, at, marks) => q('INSERT INTO library_seen (id, at, marks) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, marks = COALESCE(excluded.marks, marks)').run(id, at, marks ? JSON.stringify(marks) : null);
const LISTED = 'Attached files:';
const attachedIn = (rows, of) => rows.flatMap((m) => filesIn(m.text).map((p) => ({ ...of, path: p, kind: 'added', at: m.at || of.at })));

async function lookAtChat(c) {
  const marks = (() => { try { return JSON.parse(c.marks) || {}; } catch { return {}; } })();
  const r = await filesOf(c, marks, rest).catch((e) => { console.error('Files:', e); return null; }), of = { chat: c.id, provider: c.source.startsWith('duet-') ? 'duet' : c.provider, at: c.at };
  const rows = [...(r?.files || []).filter((f) => counts(f.path, c.cwd)).map((f) => ({ ...of, ...f, at: f.at || of.at, guess: !f.at })), ...attachedIn(q("SELECT text, ts AS at FROM messages WHERE chat_id = ? AND role = 'user' AND INSTR(text, ?)").all(c.id, LISTED), of)];
  return save(rows, () => { if (r?.all) q("DELETE FROM library WHERE chat = ? AND kind != 'added'").run(c.id); seen(c.id, c.at, r?.marks); });
}

/** Git puts names with spaces or other letters in quotes, each byte of those as a number. With several places, the name of the place stands before the quotes. */
export function gitName(s) {
  const to = s.includes(' -> ') ? s.split(' -> ').at(-1) : s, [, place = '', name] = /^([^"]*\/)?"(.*)"$/.exec(to) || [];
  if (name === undefined) return to;
  const bytes = [Buffer.from(place)];
  for (const [, n, c, x] of name.matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g)) bytes.push(n ? Buffer.from([parseInt(n, 8)]) : Buffer.from(c ? { n: '\n', t: '\t' }[c] || c : x));
  return Buffer.concat(bytes).toString('utf8');
}
/** Where the places of a group are. With several, each name starts with its place, see changesAcross in access.mjs. */
function rootsOf(places) {
  const mine = (name) => q('SELECT path FROM projects WHERE LOWER(repo) = ? AND path IS NOT NULL AND hidden IS NULL ORDER BY id LIMIT 1').get(name.toLowerCase())?.path;
  const work = places.filter((p) => p.kind !== 'cloudflare').map((p) => (p.kind === 'folder' ? { dir: p.path, names: [path.basename(p.path), path.join(path.basename(path.dirname(p.path)), path.basename(p.path))] } : { dir: mine(p.name) || copyOf(p.name), names: [p.name] }));
  if (work.length === 1) return (file) => ({ dir: work[0].dir, file: path.join(work[0].dir, file) });
  const names = work.flatMap((w) => w.names.map((n) => [`${n}/`, w.dir])).sort((a, b) => b[0].length - a[0].length);
  return (file) => { const hit = names.find(([n]) => file.startsWith(n)); return hit && { dir: hit[1], file: path.join(hit[1], file.slice(hit[0].length)) }; };
}
/** Git names a new folder, but not what's in it. */
async function inFolder(dir, home, out = [], depth = 4) {
  if (depth < 0 || out.length >= 200 || guarded(dir) || !(await mayLook(dir))) return out;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (counts(path.join(p, 'x'), home)) await inFolder(p, home, out, depth - 1); } else if (e.isFile() && out.length < 200) out.push(p);
  }
  return out;
}
/** What wasn't there before the work of a group, but is afterwards. */
async function lookAtRoom({ id, at }) {
  const room = getRoom(id), key = `room:${id}`;
  if (!room) return 0;
  const rows = attachedIn(room.messages.filter((m) => m.author === 'you'), { room: id, provider: room.lead, at }), where = rootsOf(room.places), found = new Map();
  for (const m of room.messages) {
    if (m.author === 'you' || m.status !== 'done' || !Array.isArray(m.detail?.after)) continue;
    const before = new Map((Array.isArray(m.detail.before) ? m.detail.before : []).map((c) => [c.file, c.state]));
    for (const c of m.detail.after) {
      if (typeof c?.file !== 'string' || before.get(c.file) === c.state) continue;
      const name = gitName(c.file), w = where(name), made = c.state === '??' || /^A/.test(c.state), kind = /^D|D$/.test(c.state) ? 'deleted' : made ? 'made' : 'changed';
      if (!w) continue;
      for (const p of name.endsWith('/') ? await inFolder(path.join(w.file), w.dir) : [w.file]) if (counts(p, w.dir)) found.set(p, { room: id, provider: m.author, path: p, kind: kind === 'changed' && found.get(p)?.kind === 'made' ? 'made' : kind, at: m.finishedAt || m.at });
    }
  }
  return save([...rows, ...found.values()], () => { q("DELETE FROM library WHERE room = ? AND kind != 'added'").run(id); seen(key, at); });
}
async function save(rows, first) {
  for (const r of rows) { Object.assign(r, r.kind === 'deleted' ? { there: 0, size: null } : await look(r.path)); await rest(); }
  tx(() => { first(); for (const r of rows) { worked(r); if (r.kind === 'deleted') q('DELETE FROM library WHERE path = ? AND chat = ? AND room = ?').run(r.path, r.chat || '', r.room || ''); else put(r); } });
  return rows.length;
}

let since = 0;
/** Between two pieces of work. After a few milliseconds of it, everyone else comes first for a while. */
async function rest() {
  if (performance.now() - since < 6) return;
  await new Promise((go) => setTimeout(go, 10 * Math.min(1, PACE)));
  since = performance.now();
}
/** Chats that may name files: those with a tool on this computer, and those you write in here. Websites and the cloud don't. */
const CHATS = "message_count > 0 AND source NOT LIKE '%-export' AND source NOT LIKE '%-live' AND source != 'claude-cloud'";
const DUE = `SELECT * FROM (SELECT c.id, 'chat' AS what, c.source, c.provider, c.native_id, c.cwd, COALESCE(c.updated_at, 0) AS at, c.turn IS 'working' AS busy, s.at AS was, s.marks FROM (SELECT * FROM chats WHERE ${CHATS}) c LEFT JOIN library_seen s ON s.id = c.id
  UNION ALL SELECT r.id, 'room', NULL, NULL, NULL, NULL, r.updated_at, r.status = 'running', s.at, NULL FROM rooms r LEFT JOIN library_seen s ON s.id = 'room:' || r.id) WHERE was IS NOT at`;
const CALM = MIN * PACE;
const calm = (c, now) => (c.busy ? c.what === 'chat' && now - c.at > 10 * MIN : now - c.at >= CALM) && !atWork.has(c.id);

let timer = null, dueAt = Infinity, busy = false, told = 0;
const soon = (ms) => { const at = Date.now() + ms; if (busy || (timer && dueAt <= at)) return; clearTimeout(timer); dueAt = at; timer = setTimeout(() => { timer = null; dueAt = Infinity; step().catch((e) => console.error('Files:', e)); }, ms); timer.unref(); };
const tell = (last) => { if (!last && Date.now() - told < SEC) return; told = Date.now(); emit('library'); };
/** Looks through what's due, one after the other. Returns how many that were. */
export async function step(now = Date.now) {
  if (busy) return 0;
  busy = true;
  let n = 0, news = 0, wait = 0;
  try {
    for (;;) {
      const due = q(`${DUE} ORDER BY at DESC LIMIT 100`).all(), ready = due.filter((c) => calm(c, now()));
      if (!ready.length) { wait = due.length; break; }
      for (const c of ready) {
        try { news += await (c.what === 'chat' ? lookAtChat(c) : lookAtRoom(c)); }
        // Whatever went wrong there: the others go on, and this one gets another try when it changes.
        catch (e) { console.error('Files:', e); seen(c.what === 'chat' ? c.id : `room:${c.id}`, c.at); }
        n++;
        if (news) tell(false);
        await new Promise((go) => setTimeout(go, 40 * PACE));
      }
    }
  } finally { busy = false; }
  if (n) tell(true);
  if (wait) soon(CALM);
  return n;
}
export function startLibrary() {
  listen((type) => { if (/^(chats|rooms?)$/.test(type)) soon(5 * SEC * PACE); });
  soon(8 * SEC * PACE);
  q('DELETE FROM library_days WHERE day < ?').run(dayOf(Date.now() - 372 * 24 * 60 * MIN));
}

// ---- The page ----
const like = (s) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const short = (dir) => (within(`${dir}${path.sep}`, HOME) ? `~${dir.slice(HOME.length)}` : dir);
/** Still on its first way through your chats, or null. */
function filling(now = Date.now()) {
  const left = q(`SELECT COUNT(*) n FROM (${DUE}) WHERE was IS NULL AND ? - at >= IIF(busy, ?, ?)`).get(now, 10 * MIN, CALM).n;
  if (!left) return null;
  const of = q(`SELECT (SELECT COUNT(*) FROM chats WHERE ${CHATS}) + (SELECT COUNT(*) FROM rooms) n`).get().n;
  return { done: of - left, of };
}
/** One line for each file, the one used last first. chats: in how many chats and groups it comes up. The rest of a line is about the newest of them that fits the filters. */
const PICKS = { provider: Object.keys(MEMBERS), kind: ['made', 'changed', 'added'], type: [...Object.keys(TYPES), 'other'] };
export async function library({ search, provider, kind, project, course, type, limit = 60, offset = 0 } = {}) {
  const where = ['1'], args = [], only = (ids) => { where.push('(chat IN (SELECT value FROM json_each(?)) OR room IN (SELECT value FROM json_each(?)))'); args.push(JSON.stringify(ids.chats), JSON.stringify(ids.rooms)); };
  for (const [k, v] of Object.entries({ provider, kind, type })) if (v && !PICKS[k].includes(v)) throw new Error('This filter doesn’t exist.');
  if (![limit, offset].every((n) => Number.isInteger(n) && n >= 0)) throw new Error('This filter doesn’t exist.');
  for (const w of String(search || '').split(/\s+/).filter(Boolean).slice(0, 8)) { where.push("path LIKE ? ESCAPE '\\'"); args.push(like(w)); }
  if (provider) { where.push('provider = ?'); args.push(provider); }
  if (kind) { where.push('kind = ?'); args.push(kind); }
  if (type) { where.push('file_type(name) = ?'); args.push(type); }
  if (project) only(inProject(project));
  if (course) only(membersOf(course));
  const from = `FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY path ORDER BY at DESC, chat DESC) AS i FROM library WHERE ${where.join(' AND ')}) WHERE i = 1`;
  const total = db.prepare(`SELECT COUNT(*) n ${from}`).get(...args).n;
  const rows = db.prepare(`SELECT *, (SELECT COUNT(*) FROM library x WHERE x.path = l.path) AS n FROM (SELECT * ${from}) l ORDER BY at DESC, path LIMIT ? OFFSET ?`).all(...args, limit, offset);
  if (!rows.length) return { files: [], total, filling: filling() };
  // Where nobody has to ask, the answer is as of now.
  let news = 0;
  await soonOr(Promise.all(rows.map(async (r) => { if (guarded(r.path)) return; const s = await look(r.path); if (s.there === null) return; news += learn(r.path, s); r.there = s.there; r.size = s.size; })), 1500);
  if (news) tell(false);
  const places = byPlace(), named = q('SELECT id, name, title, first_text, place_of(repo, cwd, project_key) AS place FROM chats WHERE id = ?'), group = q('SELECT id, title, project_id FROM rooms WHERE id = ?'), called = new Map([...places.values()].map((p) => [p.id, p]));
  return { files: rows.map((r) => {
    const c = r.chat ? named.get(r.chat) : null, g = r.room ? group.get(r.room) : null, p = c ? places.get(c.place) : g && called.get(g.project_id);
    return { path: r.path, name: r.name, folder: r.kind === 'added' ? '' : short(r.folder), kind: r.kind, type: typeOf(r.name), image: isPicture(r.path), at: r.at, there: r.there === null ? null : !!r.there, guarded: guarded(r.path), size: r.size, provider: r.provider, chats: r.n, chat: c && { id: c.id, title: titleOf(c) }, room: g && { id: g.id, title: g.title }, project: p ? { id: p.id, name: p.name } : null };
  }), total, filling: filling() };
}
/** Which of these files still exist. You have them in front of you, so this may look anywhere. Only files of the library are looked for. */
export async function check(paths) {
  const list = [...new Set((Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string'))].slice(0, 500).filter((p) => q('SELECT 1 FROM library WHERE path = ? LIMIT 1').get(p));
  let news = 0;
  const out = await Promise.all(list.map(async (file) => { const s = await soonOr(stat(file, fs.promises.stat), 5 * SEC, { there: null, size: null }); if (s.there !== null) news += learn(file, s); return { path: file, there: s.there === null ? null : !!s.there, size: s.size }; }));
  if (news) tell(true);
  return { files: out };
}
