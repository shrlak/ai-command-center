// A backup and how it comes back: on an empty Mac, on one with chats of its own, twice, and from a file that isn't whole. No token may be in it. All chats and names are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { SEATS, app, tmp, until, zip } from './helper.mjs';

process.env.ACC_PACE = '0.02'; process.env.ACC_BACKUP_MOST = '100000';
const a = await app(), { startBackground, applySettings } = await import('../server/index.mjs');
const { DATA_DIR, VERSION, saveSettings, settings } = await import('../server/config.mjs'), { db, kvGet, kvSet, q } = await import('../server/db.mjs'), backup = await import('../server/backup.mjs'), { upsertChat } = await import('../server/store.mjs');
startBackground(); await until(async () => (await a.get('chats')).counts.all >= 9 && !(await a.get('library')).filling);
const TMP = path.join(DATA_DIR, 'backups', 'tmp'), T = Date.parse('2026-12-01T10:00:00Z'), here = new URL('../server/', import.meta.url).href, SECRETS = ['ghp_SECRETsecret1', 'cf_SECRETsecret2', 'box-SECRETsecret3', 'site-SECRETsecret4', 'phone-SECRETsecret5', 'price-SECRETsecret6'];
const fails = (job, text) => assert.rejects(job, (e) => { assert.match(e.message, text); return true; });
const upload = async (bytes) => { const r = await a.raw('POST', '/api/backup/read', { body: bytes, headers: { 'x-command-center': '1' } }); if (r.status !== 200) throw new Error(r.json.error); return r.json; };

/** Another Mac: a data folder of its own, and a new process for each thing that happens there. code: gets everything it needs and returns what it found. */
function mac(dir = tmp()) {
  const env = { ...process.env, HOME: dir, ACC_HOME: path.join(dir, 'data'), ACC_GUARD: '1', CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), CODEX_HOME: path.join(dir, 'codex'), ACC_AGY_DIR: path.join(dir, 'agy'), GROK_HOME: path.join(dir, 'grok'), ACC_CLAUDE_APP_DIR: path.join(dir, 'app') };
  return { dir, home: env.ACC_HOME, run: (code, ...args) => {
    const all = `import fs from 'node:fs'; const [backup, { db, q, kvGet, kvSet }, store, config, { applySettings }] = await Promise.all(['backup', 'db', 'store', 'config', 'index'].map((m) => import(${JSON.stringify(here)} + m + '.mjs')));
      const args = ${JSON.stringify(args)}, restore = async (file) => { const r = await backup.read(fs.createReadStream(file)); return { ...r, got: backup.restore(r.token, applySettings) }; }, rows = (sql, ...x) => db.prepare(sql).all(...x);
      const out = await (async () => { ${code} })(); fs.writeSync(1, '\\n' + JSON.stringify(out ?? null) + '\\n'); process.exit();`;
    return JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', all], { encoding: 'utf8', env, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').at(-1));
  } };
}
/** Everything in a database, table by table, without what's only noted for the moment. */
const all = "const t = {}; for (const { name } of rows(\"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'\")) t[name] = rows(`SELECT * FROM \"${name}\"`).map((r) => JSON.stringify(r)).sort(); return t;";

// ---- Taking a file apart and putting it together, written anew here from the description in backup.mjs ----
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, MAGIC = 'AI Command Center backup\n';
function parts(bytes) {
  let at = MAGIC.length; assert.equal(bytes.subarray(0, at).toString(), MAGIC); const next = (n) => bytes.subarray(at, (at += n)), int = () => next(4).readUInt32BE(), layout = int(), out = [];
  while (at < bytes.length) { const head = next(int()), chunks = []; for (let l; (l = int());) chunks.push(next(l)); const data = zlib.inflateRawSync(Buffer.concat(chunks)); assert.equal(createHash('sha256').update(head).update(data).digest('hex'), next(32).toString('hex')); out.push({ ...JSON.parse(head), data }); }
  return { layout, out };
}
const join = (list, { layout = 1, size, first = MAGIC } = {}) => Buffer.concat([Buffer.from(first), u32(layout), ...list.flatMap(({ name, data }) => { const head = Buffer.from(JSON.stringify({ name, size: size ?? data.length })), z = zlib.deflateRawSync(data); return [u32(head.length), head, u32(z.length), z, u32(0), createHash('sha256').update(head).update(data).digest()]; })]);
const text = (name, v) => ({ name, data: Buffer.from(JSON.stringify(v)) });

let file, bytes, sample;
test('every table is either in a backup or left out on purpose', () => {
  const known = new Set([...backup.tables(), ...backup.LEFT]), there = q("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  assert.deepEqual(there.filter((t) => !known.has(t)), [], 'add new tables to TABLES or LEFT in backup.mjs');
});

test('making one: a single file, with what counts and without a single key', async () => {
  // What a careless place could keep.
  saveSettings({ name: 'Sam', githubToken: SECRETS[0], cloudflareToken: SECRETS[1], mailbox: { url: 'https://box.example', keys: { app: SECRETS[2] } }, chatgptSite: { url: 'https://x', key: SECRETS[3], token: SECRETS[3] }, notify: { daily: '08:10' }, plans: { claude: { name: 'Claude Pro', price: 20, renewsOn: 3, apiKey: SECRETS[5] } } });
  kvSet('phone', { key: SECRETS[4] }); kvSet('may:x', 'all'); kvSet('reader:claude', { token: SECRETS[4] });
  db.prepare('INSERT INTO phones (id, name, hash, created_at) VALUES (?, ?, ?, 1)').run('p', 'Phone', SECRETS[4]);
  // Things that only this app knows.
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Explain the ring buffer'); await a.post('chat/mark', { id: c.id, note: 'For the exam', pinned: true });
  q("INSERT INTO schedule (id, title, text, setup, days, time, next_at, created_at) VALUES ('s1', 'Weekly check', 'Check it', ?, '[1]', '09:00', ?, ?)").run(JSON.stringify({ projectId: q("SELECT id FROM projects WHERE name = 'Sensor logger'").get().id, seats: SEATS }), Date.now() + 9e6, T);
  q("INSERT INTO readings (provider, key, at, used, resets_at) VALUES ('grok', 'grok', ?, 5, ?)").run(T, T + 1000);
  const [m] = q("SELECT id, room_id FROM room_messages WHERE author = 'claude' ORDER BY id LIMIT 1").all(); q("INSERT INTO usage (id, provider, source, ts, input, cached, output) VALUES (?, 'claude', 'group-chat', ?, 700, 0, 7)").run(`room:${m.id}`, T);
  q("INSERT INTO turns (chat_id, state, text, after_seq, error, created_at) VALUES (?, 'failed', 'Again', 2, 'No answer', ?)").run(c.id, T); q("INSERT INTO turns (chat_id, state, text, after_seq, created_at) VALUES (?, 'working', 'More', 2, ?)").run(c.id, T); await a.post('chat/read', { id: c.id, on: false });
  sample = c;
  const r = await a.post('backup/make'); file = r.path; bytes = fs.readFileSync(file);
  assert.match(r.name, /^AI Command Center \d{4}-\d\d-\d\d\.accbackup$/); assert.equal(path.basename(file), r.name); assert.ok(file.startsWith(TMP)); assert.equal(r.size, bytes.length); assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(path.dirname(file)), [r.name], 'nothing else is left there');
  assert.equal(r.counts.chats, q('SELECT COUNT(*) n FROM chats').get().n); assert.deepEqual([r.counts.groups, r.counts.courses, r.counts.scheduled, r.counts.files, r.counts.left], [2, 3, 1, 1, { files: 0, bytes: 0 }]);
  const { layout, out } = parts(bytes); assert.equal(layout, 1); assert.deepEqual(out.map((p) => p.name), ['about.json', 'settings.json', 'data.db', 'attachments/5a3e00c1/Logger schematic.pdf', 'end']);
  for (const p of out) for (const s of [...SECRETS, settings().githubToken]) assert.ok(!p.data.includes(s), `${p.name}: ${s}`);
  const s = JSON.parse(out[1].data); assert.equal(s.name, 'Sam'); assert.deepEqual(s.plans.claude, { name: 'Claude Pro', price: 20, renewsOn: 3 }); assert.deepEqual(['githubToken', 'cloudflareToken', 'mailbox', 'chatgptSite', 'may', 'binPaths', 'backup'].filter((k) => k in s), []);
  const at = path.join(tmp(), 'x.db'); fs.writeFileSync(at, out[2].data); const copy = new DatabaseSync(at, { readOnly: true }), names = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((x) => x.name);
  assert.deepEqual(names.filter((n) => backup.LEFT.includes(n)), ['kv']); assert.deepEqual(copy.prepare('SELECT key FROM kv').all().map((x) => x.key).filter((k) => /phone|may:|reader|cloud|notices|limits|extras/.test(k)), []); copy.close();
  // Without the files you attached.
  const slim = await a.post('backup/make', { files: false }); assert.equal(slim.counts.files, 0); assert.ok(!parts(fs.readFileSync(slim.path)).out.some((p) => /^attachments/.test(p.name)));
});

const EMPTY = tmp(); let empty; // a folder made inside a test goes with that test
test('on a Mac without anything: all of it comes back, in one go', () => {
  empty = mac(EMPTY); const r = empty.run(`const r = await restore(args[0]); const [t] = [await (async () => { ${all} })()]; return { r, t, s: config.settings(), files: fs.readdirSync(config.DATA_DIR + '/attachments', { recursive: true }), tmp: fs.readdirSync(config.DATA_DIR + '/backups/tmp') };`, file);
  assert.equal(r.r.version, VERSION); assert.equal(r.r.newer, false); assert.ok(Math.abs(r.r.date - Date.now()) < 60_000); assert.equal(r.r.counts.chats, r.r.got.chats); assert.deepEqual(r.tmp, []);
  const mine = (sql) => db.prepare(sql).all().map((x) => ({ ...x })), theirs = (name) => r.t[name].map((x) => JSON.parse(x)), by = (k) => (x, y) => (x[k] < y[k] ? -1 : 1), moved = (x) => JSON.parse(JSON.stringify(x).replaceAll(DATA_DIR, empty.home));
  for (const [name, key] of [['chats', 'id'], ['rooms', 'id'], ['courses', 'id'], ['course_dates', 'id'], ['projects', 'id']]) if (name !== 'chats') assert.deepEqual(theirs(name).sort(by(key)).map((x) => ({ ...x, stage: null })), mine(`SELECT * FROM ${name}`).sort(by(key)).map((x) => ({ ...x, stage: null })), name);
  const chats = new Map(mine('SELECT * FROM chats').map((c) => [c.id, c])); assert.equal(r.t.chats.length, r.r.counts.chats); for (const c of theirs('chats')) for (const k of ['title', 'provider', 'cwd', 'repo', 'created_at', 'note', 'pinned', 'done_at', 'project_key']) assert.deepEqual(c[k], chats.get(c.id)[k], `${c.title}: ${k}`);
  for (const name of ['messages', 'readings', 'peaks', 'replaced']) assert.ok(r.t[name].length >= (name === 'replaced' ? 0 : 1), name);
  const told = (l) => l.filter((m) => chats.get(m.chat_id)?.title !== 'Fix the menu that closes too early').map((m) => [m.chat_id, m.mid, m.seq, m.text, m.ts].join('|')).sort(); assert.deepEqual(told(theirs('messages')), told(moved(mine('SELECT * FROM messages'))));
  // The file you attached is there, under this Mac's own address.
  assert.deepEqual(r.files, ['5a3e00c1', '5a3e00c1/Logger schematic.pdf']); assert.ok(theirs('messages').some((m) => m.text.includes(`- ${empty.home}/attachments/5a3e00c1/Logger schematic.pdf`))); assert.ok(theirs('library').some((l) => l.kind === 'added' && l.path.startsWith(empty.home) && l.there === null)); assert.equal(r.r.got.files, 1);
  assert.deepEqual(theirs('schedule').map((s) => [s.id, s.paused]), [['s1', 1]]); assert.deepEqual(theirs('turns').filter((t) => t.chat_id === sample.id).map((t) => t.state).sort(), ['failed', 'stopped']);
  assert.deepEqual([r.s.name, r.s.notify.daily, r.s.plans.claude.price, r.s.githubToken, r.s.mailbox], ['Sam', '08:10', 20, '', null]);
  // Folders that aren't on this Mac are kept, and named.
  assert.deepEqual(r.r.got.missing.filter((f) => !fs.existsSync(f)), r.r.got.missing); assert.equal(r.r.got.projects, theirs('projects').length);
});

test('what you had read is read there, too, and the app itself starts on it', () => {
  const r = empty.run("const { chats } = store.listChats({ limit: 500 }), c = chats.find((x) => x.id === args[0]), { today } = await import(args[1] + 'today.mjs'), { courses } = await import(args[1] + 'courses.mjs'); return { c, open: store.getChat(args[0]).messages.length, t: today().from, courses: courses().map((x) => [x.name, x.counts.chats]) };", sample.id, here);
  assert.equal(r.c.unread, false); assert.equal(r.c.note, 'For the exam'); assert.ok(r.open >= 2); assert.ok(r.courses.find(([n]) => n === 'Wearable sensor lab')[1] >= 6);
});

test('a second time nothing is added and nothing changes', () => {
  const r = empty.run(`const dump = async () => { ${all} }, t0 = await dump(), r = await restore(args[0]), t1 = await dump(); return { got: r.got, changed: Object.keys(t1).filter((k) => JSON.stringify(t0[k]) !== JSON.stringify(t1[k])) };`, file);
  assert.deepEqual(r.changed, []); assert.deepEqual(Object.values(r.got).filter((v) => typeof v === 'number' && v), []);
});

test('Antigravity’s own list doesn’t take restored chats away', () => {
  fs.mkdirSync(path.join(empty.dir, 'agy'), { recursive: true }); const list = new DatabaseSync(path.join(empty.dir, 'agy', 'conversation_summaries.db')); list.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, last_modified_time TEXT, last_user_input_time TEXT, workspace_uris TEXT, not_fully_idle INTEGER, parent_conversation_id TEXT DEFAULT '')"); list.close();
  const n = q("SELECT COUNT(*) n FROM chats WHERE source = 'antigravity'").get().n; assert.ok(n); assert.equal(empty.run("const { syncAntigravity } = await import(args[0] + 'sources/antigravity.mjs'); await syncAntigravity(); return rows(\"SELECT id FROM chats WHERE source = 'antigravity'\").length;", here), n);
});

test('on a Mac with chats of its own: it only adds, and your marks here win', () => {
  const m = mac(), [r1, g1] = q('SELECT id FROM rooms ORDER BY created_at').all().map((x) => x.id), logger = q("SELECT * FROM projects WHERE name = 'Sensor logger'").get(), [k1, k2] = q("SELECT id FROM chats WHERE source = 'codex' ORDER BY id").all().map((x) => x.id); void g1;
  q("UPDATE chats SET note = 'from the backup', pinned = 1 WHERE id IN (?, ?)").run(k1, k2); q('UPDATE chats SET title = ? WHERE id = ?').run('Old title', k1);
  return a.post('backup/make').then(({ path: f }) => {
    const r = m.run(`
      const [k1, k2, room, logger, file] = args, now = Date.now();
      // This Mac has: one of the chats with a note of its own and newer messages, a chat and a group of its own, the same project under another id, and one of the groups.
      for (const id of [k1, 'claude-code:own']) { store.upsertChat({ id, provider: id === k1 ? 'chatgpt' : 'claude', source: id.split(':')[0], nativeId: id.split(':')[1], title: 'Here', createdAt: 5, updatedAt: now, turn: 'done' }); store.addMessages(id, [{ mid: 'mine', role: 'user', text: 'Only here', ts: now }]); store.summarize(id); }
      q('UPDATE chats SET note = ? WHERE id = ?').run('my own note', k1);
      q("INSERT INTO projects (id, name, path, created_at) VALUES ('other', 'My logger', ?, 1)").run(logger.path);
      const seats = JSON.stringify([{ provider: 'claude', role: 'planner' }]), add = (id) => q("INSERT INTO rooms (id, title, seats, rounds, lead, status, created_at, updated_at) VALUES (?, ?, ?, 1, 'claude', 'running', 1, ?)").run(id, 'Room here', seats, now);
      add('own-room'); add(room.id); q("INSERT INTO room_messages (room_id, author, kind, text, status, created_at) VALUES ('own-room', 'claude', 'message', 'Mine', 'done', 3)").run(); q("INSERT INTO usage (id, provider, source, ts, input, cached, output) VALUES ('room:1', 'claude', 'group-chat', 3, 1, 0, 1)").run();
      for (const x of room.messages.slice(0, 3)) q("INSERT INTO room_messages (room_id, author, kind, text, status, created_at) VALUES (?, ?, 'message', ?, 'done', ?)").run(room.id, x.author, x.text, x.created_at);
      config.saveSettings({ name: 'Alex', ui: { appearance: 'dark' } });
      const before = await (async () => { ${all} })(), { got } = await restore(file), after = await (async () => { ${all} })();
      return { got, lost: Object.fromEntries(Object.keys(before).map((t) => [t, before[t].filter((x) => !after[t].includes(x))]).filter(([, l]) => l.length)), after, s: config.settings() };`, k1, k2, { id: r1, messages: q('SELECT * FROM room_messages WHERE room_id = ? ORDER BY id').all(r1) }, logger, f);
    const of = (t) => r.after[t].map((x) => JSON.parse(x)), chat = (id) => of('chats').find((c) => c.id === id);
    // Everything that was here is here as it was. Only empty marks were filled in.
    assert.deepEqual(Object.keys(r.lost).filter((t) => t !== 'kv'), ['chats']); assert.deepEqual(r.lost.chats.map((c) => JSON.parse(c).id), [k1]); assert.ok(r.lost.kv === undefined || r.lost.kv.length <= 2);
    assert.deepEqual([chat(k1).title, chat(k1).note, chat(k1).pinned, chat(k1).message_count], ['Here', 'my own note', 1, 1]); assert.deepEqual(of('messages').filter((x) => x.chat_id === k1).map((x) => x.text), ['Only here']); assert.equal(chat(k2).note, 'from the backup'); assert.equal(r.got.marks, 1);
    // The same project is one project, and what pointed to the old one points here.
    assert.equal(of('projects').filter((p) => p.path === logger.path).length, 1); assert.equal(JSON.parse(of('courses').find((c) => c.name === 'Wearable sensor lab').projects)[0], 'other'); assert.equal(JSON.parse(of('schedule')[0].setup).projectId, 'other'); assert.equal(of('rooms').find((x) => x.project_id)?.project_id, 'other');
    // A number of a message means another one here, and the usage of a group follows it.
    const own = of('usage').find((u) => u.id === 'room:1'); assert.equal(own.input, 1); const u = of('usage').filter((x) => x.source === 'group-chat' && x.input === 700); assert.equal(u.length, 1); const said = of('room_messages').find((x) => `room:${x.id}` === u[0].id); assert.equal(said.author, 'claude'); assert.notEqual(said.room_id, 'own-room');
    assert.equal(of('room_messages').filter((x) => x.room_id === r1).length, 3, 'a group that’s here stays as it is'); assert.deepEqual([r.s.name, r.s.ui.appearance, r.s.notify.daily], ['Alex', 'dark', '08:10']);
  });
});

test('through the app: read, look at it, restore', async () => {
  const n = q('SELECT COUNT(*) n FROM chats').get().n, r = await upload(bytes); assert.deepEqual(Object.keys(r).sort(), ['counts', 'date', 'newer', 'token', 'version']); assert.equal(r.counts.groups, 2);
  db.exec("DELETE FROM rooms WHERE id = (SELECT id FROM rooms ORDER BY created_at LIMIT 1)"); q('DELETE FROM courses').run(); q('DELETE FROM course_dates').run();
  const got = await a.post('backup/restore', { token: r.token }); assert.deepEqual([got.groups, got.courses, got.chats], [1, 3, 0]); assert.equal(q('SELECT COUNT(*) n FROM chats').get().n, n); assert.equal((await a.get('courses')).length, 3); assert.equal(settings().githubToken, SECRETS[0]);
  await fails(a.post('backup/restore', { token: r.token }), /isn’t open any more/); await fails(a.post('backup/restore', {}), /isn’t open any more/); await fails(a.post('backup/restore', { token: '../../..' }), /isn’t open any more/);
});

test('a file that’s damaged, foreign or newer is refused, and changes nothing', async () => {
  const before = fs.readdirSync(TMP).sort(), n = q('SELECT COUNT(*) n FROM messages').get().n, damaged = /^This backup is damaged, so nothing was restored\. Try another one\.$/, foreign = /^This isn’t a backup of AI Command Center\.$/;
  for (const b of [Buffer.alloc(0), Buffer.from('AI Command'), Buffer.from('{"chats":[]}'.repeat(50)), fs.readFileSync(zip(path.join(tmp(), 'x.zip'), { 'conversations.json': '[]' })), Buffer.alloc(100_000)]) await fails(upload(b), foreign);
  // One bit anywhere, and a cut anywhere.
  const spots = Array.from({ length: 24 }, (_, i) => Math.floor(MAGIC.length + 4 + ((bytes.length - MAGIC.length - 5) * i) / 23));
  // A few bits at the end of a squeezed part mean nothing. Then all of it has to be there as it was.
  for (const at of spots) { const b = Buffer.from(bytes); b[at] ^= 16; const r = await upload(b).catch((e) => assert.match(e.message, damaged)); if (r) { assert.deepEqual(parts(b).out, parts(bytes).out); fs.rmSync(path.join(TMP, r.token), { recursive: true }); } await fails(upload(bytes.subarray(0, at)), damaged); }
  await fails(upload(bytes.subarray(0, -1)), damaged);
  const { out } = parts(bytes), but = (name, data) => out.map((p) => (p.name === name ? { name, data } : p)), about = JSON.parse(out[0].data);
  await fails(upload(join(out, { layout: 2 })), /newer version\. Update AI Command Center first/); await fails(upload(join(out.filter((p) => p.name !== 'data.db'))), damaged); await fails(upload(join(out.filter((p) => !p.name.startsWith('att')))), damaged); await fails(upload(join(out.slice(1))), damaged); await fails(upload(join(out.slice(0, -1))), damaged); await fails(upload(join(out, { size: 10 })), damaged);
  // Made by a newer version: you can see what it is, but it waits for the update.
  const next = await upload(join(but('about.json', Buffer.from(JSON.stringify({ ...about, version: '99.0.0' }))))); assert.equal(next.newer, true); await fails(a.post('backup/restore', { token: next.token }), /from version 99\.0\.0\. Update/);
  // Whole as a file, but the database in it isn't one.
  const files = fs.readdirSync(path.join(DATA_DIR, 'attachments')).length, more = { name: 'attachments/0f0f0f0f/new.txt', data: Buffer.from('new') }, end = text('end', { parts: 2 });
  for (const data of [Buffer.from('nothing'), Buffer.concat([out[2].data.subarray(0, 8192), Buffer.alloc(out[2].data.length - 8192, 7)])]) { const r = await upload(join([...but('data.db', data).slice(0, -1), more, end])); await fails(a.post('backup/restore', { token: r.token }), /can’t be read, so nothing was changed/); }
  assert.equal(fs.readdirSync(path.join(DATA_DIR, 'attachments')).length, files, 'its files went again'); assert.equal(q('SELECT COUNT(*) n FROM messages').get().n, n);
  assert.equal(fs.readdirSync(TMP).length, before.length + 3, 'only what can still be restored is left');
});

test('names in a backup lead nowhere else', async () => {
  const { out } = parts(bytes), evil = ['attachments/../../evil.txt', '../evil.txt', 'attachments/0a0a0a0a/../../../evil.txt', 'attachments/0a0a0a0a/..', '/tmp/evil.txt', 'settings.json/../x', 'attachments/ZZ/evil.txt'];
  const r = await upload(join([...out.slice(0, -1), ...evil.map((name) => ({ name, data: Buffer.from('evil') })), out.at(-1)])); assert.equal(r.counts.groups, 2); assert.deepEqual(fs.readdirSync(path.join(TMP, r.token)).sort(), ['about.json', 'attachments', 'data.db']); assert.deepEqual(fs.readdirSync(path.join(TMP, r.token, 'attachments')), ['5a3e00c1']);
  assert.ok(!fs.readdirSync(a.dir, { recursive: true }).some((f) => /evil/.test(f)));
});

test('a backup of a database with more in it than this version knows, and with rows it can’t use', () => {
  const m = mac(), { out } = parts(bytes), at = path.join(tmp(), 'x.db'); fs.writeFileSync(at, out[2].data); const d = new DatabaseSync(at);
  d.exec("ALTER TABLE chats ADD COLUMN mood TEXT DEFAULT 'fine'; CREATE TABLE dreams (id TEXT); INSERT INTO dreams VALUES ('x'); ALTER TABLE courses DROP COLUMN note; DROP TABLE readings; UPDATE rooms SET seats = '[{\"provider\":\"hal\"}]' WHERE id = (SELECT id FROM rooms LIMIT 1); INSERT INTO kv VALUES ('may:claude-code:1', '\"all\"'), ('mailbox', '{}'), ('from:x', '\"y\"'); INSERT INTO chats (id, provider, source, native_id, message_count) VALUES ('hal:1', 'hal', 'hal', '1', 1); INSERT INTO messages (chat_id, mid, seq, role, text) VALUES ('hal:1', '1', 1, 'user', 'Hi')"); d.close();
  const f = path.join(tmp(), 'x.accbackup'); fs.writeFileSync(f, join(out.map((p) => (p.name === 'data.db' ? { name: p.name, data: fs.readFileSync(at) } : p))));
  const r = m.run("const { got } = await restore(args[0]); return { got, hal: rows(\"SELECT * FROM messages WHERE chat_id = 'hal:1'\"), kv: rows('SELECT key FROM kv').map((k) => k.key), tables: rows(\"SELECT name FROM sqlite_master WHERE name = 'dreams'\"), notes: rows('SELECT note FROM courses') };", f);
  assert.deepEqual([r.got.groups, r.got.courses, r.hal, r.tables], [1, 3, [], []]); assert.ok(r.kv.includes('from:x')); assert.ok(!r.kv.includes('mailbox') && !r.kv.includes('may:claude-code:1')); assert.ok(r.notes.length === 3);
});

test('labels, reminders, stars, cards, the queue and saved tasks come along, and nothing starts by itself', async () => {
  const mine = ['labels', 'chat_labels', 'reminders', 'stars', 'snippets', 'decks', 'cards', 'queue', 'saved', 'watches'], run = (sql, ...x) => db.prepare(sql).run(...x); for (const t of mine) run(`DELETE FROM ${t}`);
  const group = q('SELECT room_id, id FROM room_messages ORDER BY id LIMIT 1').get(), text_ = q('SELECT text FROM room_messages WHERE id = ?').get(group.id).text;
  run("INSERT INTO labels VALUES ('l1', 'Exam', 'red', 1), ('l2', 'Lab', 'blue', 2)"); run("INSERT INTO chat_labels VALUES (?, 'l1'), ('claude-code:own', 'l2'), (?, 'l2')", sample.id, `room:${group.room_id}`); run("INSERT INTO reminders (id, chat, at, created_at) VALUES ('r1', ?, 5, 1), ('r2', 'claude-code:own', ?, 1), ('r3', 'claude-code:both', ?, 1)", sample.id, Date.now() + 9e9, Date.now() + 9e9);
  run("INSERT INTO stars (id, chat, message, author, text, title, created_at) VALUES ('s1', ?, ?, 'claude', 'x', 't', 1), ('s2', ?, 'u1', 'claude', 'x', 't', 1)", `room:${group.room_id}`, String(group.id), sample.id); run("INSERT INTO snippets VALUES ('p1', 'Short', 'Keep it short', 3, 1), ('p2', 'Units', 'Use SI', 0, 1)");
  run("INSERT INTO decks (id, title, source, message, state, created_at) VALUES ('d1', 'Entropy', ?, 'u1', 'ready', 1), ('d2', 'Cut off', ?, 'u1', 'making', 1)", sample.id, sample.id); run("INSERT INTO cards (id, deck, n, front, back) VALUES ('c1', 'd1', 1, 'Q', 'A')");
  for (const s of ['waiting', 'running', 'limit', 'done', 'failed']) run("INSERT INTO queue (id, n, title, text, setup, state, created_at) VALUES (?, 1, 'x', 'x', '{}', ?, 1)", `q-${s}`, s);
  run("INSERT INTO saved (id, title, text, setup, created_at, updated_at) VALUES ('v1', 'x', 'x', '{}', 1, 1), ('v2', 'y', 'y', '{}', 1, 1)"); run("INSERT INTO watches (id, folder, pattern, active) VALUES ('v1', '/x', '*.csv', 1)");
  run("INSERT INTO rooms (id, title, seats, rounds, lead, status, about, created_at, updated_at) VALUES ('second', 'Second opinion', '[{\"provider\":\"gemini\"}]', 1, 'gemini', 'idle', ?, 1, 1)", JSON.stringify({ id: `room:${group.room_id}`, message: String(group.id), author: 'claude', question: 'q', answer: 'a' }));
  const f = (await a.post('backup/make')).path, m = mac(), more = m.run(`db.exec("INSERT INTO labels VALUES ('mine', 'exam', 'green', 1); INSERT INTO chat_labels VALUES ('claude-code:own', 'mine'); INSERT INTO snippets VALUES ('m', 'short', 'My own', 0, 0); INSERT INTO reminders (id, chat, at, created_at) VALUES ('mine', 'claude-code:both', 9e15, 1)");
    q("INSERT INTO rooms (id, title, seats, rounds, lead, status, created_at, updated_at) VALUES ('z', 'z', '[]', 1, 'claude', 'idle', 1, 1)").run(); for (let i = 0; i < 50; i++) q("INSERT INTO room_messages (room_id, author, kind, text, status, created_at) VALUES ('z', 'you', 'message', 'x', 'done', 1)").run();
    const { got } = await restore(args[0]), t = await (async () => { ${all} })(), said = (id) => q('SELECT text FROM room_messages WHERE id = ?').get(+id)?.text, star = JSON.parse(t.stars.find((s) => s.includes('"s1"'))); return { got, t, starred: said(star.message), checked: said(JSON.parse(q("SELECT about FROM rooms WHERE id = 'second'").get().about).message) };`, f), of = (t) => more.t[t].map((x) => JSON.parse(x));
  q("DELETE FROM rooms WHERE id = 'second'").run();
  assert.deepEqual(of('labels').map((l) => l.id), ['l2', 'mine']); assert.deepEqual(of('chat_labels').map((l) => [l.chat_id, l.label]).sort(), [['claude-code:own', 'mine'], [sample.id, 'mine'], [`room:${group.room_id}`, 'l2']].sort()); assert.equal(more.starred, text_); assert.equal(more.checked, text_, 'the second opinion is about the same answer'); assert.equal(of('stars').find((s) => s.id === 's2').message, 'u1');
  assert.deepEqual(of('reminders').map((r) => r.id).sort(), ['mine', 'r1', 'r2'], 'a chat keeps the one it has here');
  assert.ok(of('reminders').find((r) => r.id === 'r1').told_at); assert.equal(of('reminders').find((r) => r.id === 'r2').told_at, null); assert.deepEqual(of('snippets').map((s) => s.text).sort(), ['My own', 'Use SI']); assert.equal(of('cards').length, 1); assert.deepEqual(of('decks').map((d) => [d.id, d.state]).sort(), [['d1', 'ready'], ['d2', 'failed']]);
  assert.deepEqual(Object.fromEntries(of('queue').map((x) => [x.id, x.state])), { 'q-waiting': 'stopped', 'q-running': 'stopped', 'q-limit': 'stopped', 'q-done': 'done', 'q-failed': 'failed' }); assert.deepEqual(of('watches').map((w) => [w.id, w.folder, w.pattern, w.active]), [['v1', '/x', '*.csv', 0]]); assert.equal(of('saved').length, 2);
  assert.deepEqual([more.got.labels, more.got.stars, more.got.cards, more.got.queue, more.got.saved, more.got.snippets], [1, 2, 1, 5, 2, 1]);
});

test('files you attached: the newest first, as many as fit, and the rest is counted', async () => {
  const add = (n, size, days) => { const f = path.join(DATA_DIR, 'attachments', n, `${n}.bin`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size, 1)); fs.utimesSync(f, new Date(T - days * 864e5), new Date(T - days * 864e5)); };
  add('00000001', 60_000, 3); add('00000002', 60_000, 1); add('00000003', 30_000, 2); add('00000004', 5, 9); fs.symlinkSync('/etc/passwd', path.join(DATA_DIR, 'attachments', '00000004', 'link'));
  const r = await a.post('backup/make'); assert.deepEqual([r.counts.files, r.counts.left], [4, { files: 1, bytes: 60_000 }]); assert.deepEqual(parts(fs.readFileSync(r.path)).out.map((p) => p.name).filter((n) => /^att/.test(n)).map((n) => n.split('/')[1]).sort(), ['00000002', '00000003', '00000004', '5a3e00c1']);
  for (const n of [1, 2, 3, 4]) fs.rmSync(path.join(DATA_DIR, 'attachments', `0000000${n}`), { recursive: true });
});

test('one at a time, and chats go on meanwhile', async () => {
  const job = a.post('backup/make'); await until(() => backup.running()); await fails(a.post('backup/make'), /being made already/); assert.equal((await a.get('backup')).running, true); await fails(a.post('backup/restore', { token: 'x' }), /Wait until/);
  for (let i = 0; i < 20; i++) upsertChat({ id: `claude-code:w${i}`, provider: 'claude', source: 'claude-code', nativeId: `w${i}`, title: `w${i}`, createdAt: T, updatedAt: T });
  await job; assert.equal(backup.running(), false); q("DELETE FROM chats WHERE native_id LIKE 'w%' AND message_count = 0").run();
});

test('leftovers go after a day', async () => {
  const old = path.join(TMP, 'old'), young = path.join(TMP, 'young'); for (const d of [old, young]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'x'), 'x'); } fs.utimesSync(old, new Date(Date.now() - 90e6), new Date(Date.now() - 90e6)); await backup.tidy(); assert.deepEqual([fs.existsSync(old), fs.existsSync(young)], [false, true]);
  await backup.tidy(Date.now() + 90e6); assert.deepEqual(fs.readdirSync(TMP), []); fs.rmSync(TMP, { recursive: true }); await backup.tidy(); assert.ok(fs.existsSync((await a.post('backup/make')).path));
});

test('by itself: into the folder you picked, and only five of its own are kept', async () => {
  const to = tmp(), HOUR = 3_600_000, DAY = 24 * HOUR, own = () => fs.readdirSync(to).filter((n) => n.endsWith('.accbackup')).sort(), now = Date.now();
  assert.deepEqual(await a.get('backup'), { folder: '', every: 0, running: false, last: null, error: null, next: null }); assert.equal(await backup.lookAtBackup(), false);
  for (const [b, why] of [[{ every: 2 }, /never, daily or weekly/], [{ every: '1' }, /never, daily or weekly/], [{ folder: 'here' }, /can’t be found/], [{ folder: path.join(to, 'nope') }, /can’t be found/], [{ folder: 5 }, /can’t be found/]]) await fails(a.post('settings', { backup: b }), why);
  fs.writeFileSync(path.join(to, 'AI Command Center 2020-01-01.accbackup'), 'yours'); await a.post('settings', { backup: { every: 1 } }); assert.equal(await backup.lookAtBackup(), false, 'no folder yet'); await a.post('settings', { backup: { folder: to } });
  assert.deepEqual((await a.get('state')).settings.backup, { folder: to, every: 1 }); await until(async () => (await a.get('backup')).last, 5000).catch(() => backup.lookAtBackup()); const first = await a.get('backup'); assert.equal(own().length, 2); assert.equal(first.error, null); assert.ok(first.next > now); assert.equal(first.last.size, fs.statSync(first.last.path).size); parts(fs.readFileSync(first.last.path));
  const t = first.last.at; assert.equal(await backup.lookAtBackup(t + 20 * HOUR), false); for (let i = 1; i <= 6; i++) assert.equal(await backup.lookAtBackup(t + i * DAY), true); assert.equal(own().length, 6); assert.ok(own().includes('AI Command Center 2020-01-01.accbackup')); assert.deepEqual(kvGet('backup:auto').made.map((x) => (x.at - t) / DAY), [6, 5, 4, 3, 2], 'the oldest of its own went'); assert.deepEqual(fs.readdirSync(to).filter((n) => n.startsWith('.')), []); assert.deepEqual(fs.readdirSync(TMP).length, 1);
  // A slow disk: it's still under way while the file goes over, and what an earlier try left is cleared away.
  const { copyFile } = fs.promises; let copies = 0; fs.promises.copyFile = async (...x) => { copies++; await new Promise((r) => setTimeout(r, 300)); return copyFile(...x); }; fs.writeFileSync(path.join(to, '.AI Command Center 2026-01-01.accbackup.part'), 'half'); fs.writeFileSync(path.join(to, '.notes.part'), 'yours');
  const slow = backup.lookAtBackup(t + 6.99 * DAY); await until(() => copies); assert.equal(backup.running(), true); assert.equal((await a.get('backup')).running, true); assert.equal(await backup.lookAtBackup(t + 8 * DAY), false, 'no second one next to it'); assert.equal(await slow, true); fs.promises.copyFile = copyFile; assert.deepEqual([copies, backup.running()], [1, false]); assert.deepEqual(fs.readdirSync(to).filter((n) => n.startsWith('.')), ['.notes.part']); fs.rmSync(path.join(to, '.notes.part'));
  // One that you changed or replaced is yours, even if it has the name.
  const list = kvGet('backup:auto').made; fs.writeFileSync(list.at(-1).path, 'mine now'); await backup.lookAtBackup(t + 8 * DAY); assert.ok(fs.existsSync(list.at(-1).path));
  // Weekly, and after a restart nothing is forgotten.
  await a.post('settings', { backup: { every: 7 } }); assert.equal(await backup.lookAtBackup(t + 9 * DAY), false); assert.equal(await backup.lookAtBackup(t + 15 * DAY), true); assert.equal(kvGet('backup:auto').at, t + 15 * DAY);
  // The folder is gone, or nobody may write there: it says so and tries again later.
  await a.post('settings', { backup: { folder: tmp() } }); const gone = settings().backup.folder; fs.rmdirSync(gone); assert.equal(await backup.lookAtBackup(t + 30 * DAY), true); assert.match((await a.get('backup')).error, /^The folder for your backups can’t be found/); assert.equal(await backup.lookAtBackup(t + 30 * DAY + 60_000), false); fs.mkdirSync(gone); assert.equal(await backup.lookAtBackup(t + 30 * DAY + 2 * HOUR), true); assert.equal((await a.get('backup')).error, null);
  await a.post('settings', { backup: { folder: '', every: 0 } }); assert.equal(applySettings instanceof Function, true);
});
