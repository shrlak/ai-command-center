// The file library: which files the chats and groups made or changed, filled in the background, and what's kept out of it. All chats and files are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, app, tmp, until, watchDisk } from './helper.mjs';

const home = fs.realpathSync(tmp()); Object.assign(process.env, { HOME: home, ACC_GUARD: '1', ACC_PACE: '0.001' });
const a = await app();
const { db, q } = await import('../server/db.mjs');
const library = await import('../server/library.mjs');
const { emit } = await import('../server/events.mjs');
const { atWork, upsertChat } = await import('../server/store.mjs');
const { syncClaudeCode } = await import('../server/sources/claude-code.mjs'), { syncCodex } = await import('../server/sources/codex.mjs');
db.exec('DELETE FROM courses; DELETE FROM rooms; DELETE FROM room_messages; DELETE FROM projects');
const enc = encodeURIComponent, T = Date.parse('2026-12-20T10:00:00Z'), iso = (n) => new Date(T + n * 1000).toISOString();
const files = async (more = '') => (await a.get(`library?${more}`)).files, names = async (more) => (await files(more)).map((f) => f.name).sort(), one = async (name) => (await files('limit=500')).find((f) => f.name === name);
const fails = (job, text) => assert.rejects(job, (e) => { assert.match(e.message, text); return true; });

// Claude Code's record of a chat, as in changes.test.mjs.
const code = path.join(home, 'code', 'sensor'); fs.mkdirSync(path.join(code, 'src'), { recursive: true });
const record = (sid, cwd = code) => path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-z\d]/gi, '-'), `${sid}.jsonl`);
const write = (f, list, cwd = code) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, list.map((o) => `${JSON.stringify({ cwd, uuid: randomUUID(), ...o })}\n`).join('')); return syncClaudeCode([f]); };
const say = (role, text, n) => ({ type: role, timestamp: iso(n), message: { role, content: text } });
let step = 0;
const change = (file, kind, n) => { const id = `s${++step}`, input = kind === 'made' ? { file_path: file, content: 'x\n' } : { file_path: file, old_string: 'x', new_string: 'y' };
  return [{ type: 'assistant', timestamp: iso(n), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: kind === 'made' ? 'Write' : 'Edit', input }] } }, { type: 'user', timestamp: iso(n), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { filePath: file, ...(kind === 'made' && { type: 'create', content: 'x\n' }), structuredPatch: [] } }]; };
const at = (...p) => path.join(code, ...p), put = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };

test('nothing there yet', async () => { assert.deepEqual(await a.get('library'), { files: [], total: 0, filling: null }); assert.equal(await library.step(), 0); });

test('what a chat made and changed, without what tools build', async () => {
  put(at('src', 'main.c'), 'int main;'); put(at('plot.png')); put(at('data.csv'), 'a,b\n1,2\n');
  await write(record('one'), [say('user', 'Go', 0), ...change(at('src', 'main.c'), 'changed', 1), ...change(at('plot.png'), 'made', 2), ...change(at('data.csv'), 'made', 3), ...change(at('data.csv'), 'changed', 4), ...change(at('gone.md'), 'made', 5),
    ...['node_modules/x/i.js', '.git/config', 'build/a.o', 'dist/app.js', 'Lib/DerivedData/x', 'src/__pycache__/m.pyc', 'notes.txt~', '.DS_Store', 'tmp/out.txt'].flatMap((f) => change(at(f), 'made', 6)),
    ...change(path.join(process.env.ACC_HOME, 'scratch', 'x', 'idea.txt'), 'made', 7), ...change(path.join(home, '.claude', 'plans', 'plan.md'), 'made', 8), ...change(path.join(home, 'elsewhere', 'letter.txt'), 'changed', 9), say('assistant', 'Done', 10)]);
  assert.deepEqual((await a.get('library')).filling, { done: 0, of: 1 });
  assert.equal(await library.step(), 1);
  const r = await a.get('library'); assert.equal(r.filling, null); assert.equal(r.total, 5);
  assert.deepEqual(r.files.map((f) => [f.name, f.kind, f.type, f.there, f.size]), [['letter.txt', 'changed', 'doc', false, null], ['gone.md', 'made', 'doc', false, null], ['data.csv', 'made', 'data', true, 8], ['plot.png', 'made', 'image', true, 1], ['main.c', 'changed', 'code', true, 9]]);
  const f = r.files.find((x) => x.name === 'main.c'); assert.deepEqual(f, { path: at('src', 'main.c'), name: 'main.c', folder: '~/code/sensor/src', kind: 'changed', type: 'code', image: false, at: T + 1000, there: true, guarded: false, size: 9, provider: 'claude', chats: 1, chat: { id: 'claude-code:one', title: 'Go' }, room: null, project: f.project });
  assert.equal(await library.step(), 0, 'nothing is looked at twice');
});

test('a folder called “build” that you work in yourself isn’t left out', async () => {
  const mine = path.join(home, 'build', 'robot'); await write(record('b', mine), [say('user', 'Build', 20), ...change(path.join(mine, 'arm.py'), 'made', 21), ...change(path.join(mine, 'build', 'arm.o'), 'made', 21), say('assistant', 'ok', 22)], mine);
  await library.step(); assert.deepEqual(await names('search=robot'), ['arm.py']);
  assert.equal(library.counts('/a/build/x/y.c', '/a/build/x'), true); assert.equal(library.counts('/a/build/x/y.c', '/b'), false); assert.equal(library.counts('relative.c', '/b'), false);
});

test('a chat that goes on: only what’s new is read, and one that works or just spoke waits', async () => {
  const f = record('one'), before = JSON.parse(q("SELECT marks FROM library_seen WHERE id = 'claude-code:one'").get().marks)[f]; assert.equal(before, fs.statSync(f).size);
  // What was read already is made unreadable, so it would be missed if somebody read it again.
  const bytes = fs.readFileSync(f); fs.writeFileSync(f, Buffer.concat([Buffer.alloc(before - 1, 32), Buffer.from('\n')]));
  fs.appendFileSync(f, [say('user', 'More', 30), ...change(at('plot.png'), 'changed', 31), ...change(at('more.py'), 'made', 32), say('assistant', 'ok', 33)].map((o) => `${JSON.stringify({ cwd: code, ...o })}\n`).join(''));
  const set = (o) => q('UPDATE chats SET updated_at = ?, turn = ? WHERE id = ?').run(o.at, o.turn, 'claude-code:one');
  set({ at: Date.now() - 1000, turn: 'working' }); assert.equal(await library.step(), 0, 'at work'); set({ at: Date.now() + 5000, turn: 'done' }); assert.equal(await library.step(), 0, 'just now');
  set({ at: Date.now() - 1000, turn: 'done' }); atWork.add('claude-code:one'); assert.equal(await library.step(), 0, 'a long command'); atWork.clear();
  assert.equal((await a.get('library')).filling, null, 'it was looked through before'); assert.equal(await library.step(), 1);
  const p = await one('plot.png'); assert.deepEqual([p.kind, p.at], ['made', T + 31_000]); assert.ok(await one('more.py')); assert.ok(await one('main.c'), 'what was there stays');
  // The record itself got shorter: then it's read from its start, and what isn't in there any more goes.
  fs.writeFileSync(f, bytes.subarray(0, bytes.indexOf('\n', bytes.indexOf('main.c', bytes.indexOf('toolUseResult'))) + 1)); set({ at: Date.now() - 900, turn: 'done' }); await library.step();
  assert.deepEqual((await files('limit=500')).filter((x) => x.chat?.id === 'claude-code:one').map((x) => x.name), ['main.c']);
  fs.writeFileSync(f, bytes); set({ at: Date.now() - 800, turn: 'done' }); await library.step(); assert.ok(await one('data.csv'));
  // A record that's gone takes nothing with it.
  fs.renameSync(f, `${f}.away`); set({ at: Date.now() - 700, turn: 'done' }); assert.equal(await library.step(), 1); assert.ok(await one('data.csv')); fs.renameSync(`${f}.away`, f);
});

test('a step that waits for its answer is read again with it', async () => {
  const f = record('open'), [ask, ok] = change(at('late.c'), 'made', 40); await write(f, [say('user', 'Late', 39), ask]); q("UPDATE chats SET turn = 'done' WHERE id = 'claude-code:open'").run(); await library.step(); assert.equal(await one('late.c'), undefined);
  await write(f, [ok, say('assistant', 'ok', 41)]); await library.step(); assert.ok(await one('late.c'));
});

test('Codex: a deleted file goes, a moved one has its new name', async () => {
  const sid = randomUUID(), f = path.join(process.env.CODEX_HOME, 'sessions', '2026', '12', '20', `rollout-${sid}.jsonl`), row = (n, type, payload) => ({ timestamp: iso(n), type, payload });
  const patch = (n, id, ...lines) => [row(n, 'response_item', { type: 'custom_tool_call', status: 'completed', call_id: id, name: 'apply_patch', input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }), row(n, 'response_item', { type: 'custom_tool_call_output', call_id: id, output: 'Exit code: 0\nOutput:\nSuccess. Updated the following files:\n' })];
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const add = (...l) => { fs.appendFileSync(f, l.map((o) => `${JSON.stringify(o)}\n`).join('')); return syncCodex([f]); };
  await add(row(50, 'session_meta', { id: sid, cwd: code, source: 'cli' }), row(50, 'event_msg', { type: 'task_started' }), row(50, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Tidy up' }] }), ...patch(51, 'c1', '*** Add File: first.c', '+x', '*** Add File: second.c', '+x'),
    row(52, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done' }] }), row(52, 'event_msg', { type: 'task_complete' }));
  await library.step(); assert.deepEqual(await names('provider=chatgpt'), ['first.c', 'second.c']);
  await add(row(60, 'event_msg', { type: 'task_started' }), ...patch(61, 'c2', '*** Delete File: first.c', '*** Update File: second.c', '*** Move to: third.c', '@@', '-x', '+y'), row(62, 'event_msg', { type: 'task_complete' }), row(62, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Again' }] }));
  await library.step(); assert.ok(!(await names('provider=chatgpt')).includes('first.c')); assert.ok((await names('provider=chatgpt')).includes('third.c'));
});

test('files you added, in a chat and in a group', async () => {
  const added = (n, name) => put(path.join(process.env.ACC_HOME, 'attachments', n, name)), pic = added('0a0a0a0a', 'My sketch.png'), pdf = added('0b0b0b0b', 'Sheet 3.pdf');
  await write(record('att'), [say('user', `Look\n\nAttached files:\n- ${pic}\n- /etc/passwd`, 70), say('assistant', 'ok', 71)]);
  const id = randomUUID(); q("INSERT INTO rooms (id, title, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, 'Group with a sheet', ?, 1, 'claude', '[]', 'idle', ?, ?)").run(id, JSON.stringify(SEATS), T, T + 90_000);
  q("INSERT INTO room_messages (room_id, author, kind, text, status, created_at) VALUES (?, 'you', 'message', ?, 'done', ?)").run(id, `Read this\n\nAttached files:\n- ${pdf}`, T + 90_000);
  await library.step();
  const [x, y] = await files('kind=added'); assert.deepEqual([x.name, x.room, x.chat, x.folder, x.at], ['Sheet 3.pdf', { id, title: 'Group with a sheet' }, null, '', T + 90_000]); assert.deepEqual([y.name, y.chat.id, y.there, y.type, y.image], ['My sketch.png', 'claude-code:att', true, 'image', true]);
  assert.equal((await files('kind=added')).length, 2);
});

/** A group that worked in some places. before, after: what Git said. */
function room(title, places, before, after, n) {
  const id = randomUUID();
  q("INSERT INTO rooms (id, title, places, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 'claude', '[]', 'idle', ?, ?)").run(id, title, JSON.stringify(places), JSON.stringify(SEATS), T, T + n * 1000);
  q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, detail, created_at, finished_at) VALUES (?, 'chatgpt', 'work', 'work', 'Done', 'done', ?, ?, ?)").run(id, JSON.stringify({ before, after }), T, T + n * 1000);
  return id;
}
test('a group: what wasn’t there before its work, in its own places', async () => {
  const f = path.join(home, 'code', 'group one'); put(path.join(f, 'new folder', 'a.txt')); put(path.join(f, 'new folder', 'deep', 'b.txt')); put(path.join(f, 'new folder', 'node_modules', 'c.js')); put(path.join(f, 'für.md'));
  const c = (state, file) => ({ state, file }), id = room('One place', [{ kind: 'folder', path: f, name: 'group one' }], [c('M', 'mine.txt')], [c('M', 'mine.txt'), c('M', 'src/x.c'), c('??', 'new folder/'), c('D', 'old.txt'), c('R', 'was.py -> is.py'), c('??', '"f\\303\\274r.md"'), c('??', 'build/')], 100);
  await library.step();
  const mine = async (r) => (await files('limit=500')).filter((x) => x.room?.id === r).map((x) => [path.relative(home, x.path), x.kind]).sort();
  assert.deepEqual(await mine(id), [['code/group one/für.md', 'made'], ['code/group one/is.py', 'changed'], ['code/group one/new folder/a.txt', 'made'], ['code/group one/new folder/deep/b.txt', 'made'], ['code/group one/src/x.c', 'changed']]);
  // The words of Git itself: a name with a space or other letters stands in quotes, also that of a folder.
  const real = path.join(home, 'code', 'real'), run = (...x) => execFileSync('git', ['-C', real, ...x]); put(path.join(real, 'was here.txt'), 'some words that stay the same, so that Git sees where it went'); run('init', '-q'); run('config', 'user.email', 'a@b.c'); run('config', 'user.name', 'a'); run('add', '.'); run('commit', '-qm', 'x');
  const { changesAcross, prepare } = await import('../server/access.mjs'), at_ = { kind: 'folder', path: real, name: 'real' }; for (const d of ['lab report', '보고서']) put(path.join(real, d, 'main one.md')); put(path.join(real, 'two words.md')); run('mv', 'was here.txt', 'is here.txt');
  const spaces = room('Names with spaces', [at_], [], await changesAcross((await prepare([at_])).ready), 104), all4 = ['code/real/is here.txt', 'code/real/lab report/main one.md', 'code/real/two words.md', 'code/real/보고서/main one.md']; await library.step(); assert.deepEqual((await mine(spaces)).map(([p]) => p), all4); assert.ok((await files('limit=500')).filter((x) => x.room?.id === spaces).every((x) => x.there));
  fs.mkdirSync(path.join(home, 'code', 'empty one')); const both = [at_, { kind: 'folder', path: path.join(home, 'code', 'empty one'), name: 'empty one' }], also = room('Also in two places', both, [], await changesAcross((await prepare(both)).ready), 105); await library.step(); assert.deepEqual((await mine(also)).map(([p]) => p), all4);
  // Several places: each name starts with its place.
  const g = path.join(home, 'code', 'two'), h = path.join(home, 'other', 'two'); fs.mkdirSync(g, { recursive: true }); fs.mkdirSync(h, { recursive: true });
  const two = room('Two places', [{ kind: 'folder', path: g, name: 'two' }, { kind: 'folder', path: h, name: 'two' }, { kind: 'repo', name: 'sample/csv' }], [], [c('A', 'code/two/a.c'), c('M', 'other/two/b.c'), c('M', 'sample/csv/r.py'), c('M', 'nobody/x.c')], 101);
  await library.step(); assert.deepEqual(await mine(two), [['code/two/a.c', 'made'], ['other/two/b.c', 'changed'], [path.relative(home, path.join(process.env.ACC_HOME, 'repos', 'sample', 'csv', 'r.py')), 'changed']].sort());
  // Broken notes and a deleted group are no reason to stop.
  const bad = room('Broken', [], [], [], 102); q('UPDATE room_messages SET detail = ? WHERE room_id = ?').run('{"after": [', bad); const gone = room('Gone', [], [], [], 103); q('DELETE FROM room_messages WHERE room_id = ?').run(gone); assert.equal(await library.step(), 2);
});

test('one line for each file, however many chats it’s in, and all the filters', async () => {
  await write(record('two'), [say('user', 'Same file', 200), ...change(at('src', 'main.c'), 'changed', 201), say('assistant', 'ok', 202)]); q("UPDATE chats SET provider = 'claude', title = 'Second chat' WHERE id = 'claude-code:two'").run(); await library.step();
  const f = await one('main.c'); assert.deepEqual([f.chats, f.chat.title, f.at], [2, 'Second chat', T + 201_000]); assert.equal((await files('limit=500')).filter((x) => x.path === f.path).length, 1);
  assert.deepEqual(await names('type=image'), ['My sketch.png', 'plot.png']); assert.deepEqual(await names('search=SENSOR%20main'), ['main.c']); assert.deepEqual(await names('search=100%25'), []); assert.deepEqual(await names('search=main_c'), []);
  assert.ok((await files('type=code&kind=made')).every((x) => x.type === 'code' && x.kind === 'made')); const all = await a.get('library?limit=500'); assert.equal(all.total, all.files.length);
  const p1 = await a.get('library?limit=2'), p2 = await a.get('library?limit=2&offset=2'); assert.equal(p1.total, all.total); assert.deepEqual([...p1.files, ...p2.files].map((x) => x.path), all.files.slice(0, 4).map((x) => x.path));
  // A page and a project show only theirs.
  const { id } = await a.post('courses', { name: 'Robots', places: [{ kind: 'folder', path: path.join(home, 'build', 'robot'), name: 'robot' }] }).catch(async () => { fs.mkdirSync(path.join(home, 'build', 'robot'), { recursive: true }); return a.post('courses', { name: 'Robots', places: [{ kind: 'folder', path: path.join(home, 'build', 'robot'), name: 'robot' }] }); });
  assert.deepEqual(await names(`course=${id}`), ['arm.py']); assert.equal((await a.get(`course?id=${id}`)).files, 1); await a.post('courses/delete', { id });
  const { id: pid } = await a.post('projects', { name: 'Sensor', path: code }); const inP = await files(`project=${pid}&limit=500`); assert.ok(inP.length > 3 && inP.every((x) => x.project?.name === 'Sensor')); assert.ok(!inP.some((x) => x.name === 'arm.py'));
});

test('nobody looks into protected folders by itself, only when you ask', async () => {
  const doc = put(path.join(home, 'Documents', 'thesis', 'chapter.tex'), 'abc'), work = path.join(home, 'Documents', 'thesis'); fs.symlinkSync(work, path.join(home, 'code', 'link')); const linked = path.join(home, 'code', 'link', 'chapter.tex');
  await write(record('doc', work), [say('user', 'Thesis', 300), ...change(doc, 'changed', 301), ...change(linked, 'changed', 302), ...change('/Volumes/Stick/x.txt', 'made', 303), say('assistant', 'ok', 304)], work);
  const r = room('In Documents', [{ kind: 'folder', path: work, name: 'thesis' }], [], [{ state: '??', file: 'figures/' }], 305);
  const asked = watchDisk(); await library.step(); const l = await files('search=chapter'), inside = asked.filter((p) => /\/Documents|\/Volumes/.test(p)); assert.deepEqual(inside, []);
  assert.deepEqual(l.map((f) => [f.there, f.guarded, f.size]), [[null, false, null], [null, true, null]]); assert.equal((await files('limit=500')).some((f) => f.room?.id === r), false);
  const c = await a.post('library/check', { paths: [doc, linked, doc, '/Volumes/Stick/x.txt', '/etc/passwd', 5] }); assert.deepEqual(c.files, [{ path: doc, there: true, size: 3 }, { path: linked, there: true, size: 3 }, { path: '/Volumes/Stick/x.txt', there: false, size: null }]);
  assert.deepEqual((await files('search=chapter')).map((f) => f.there), [true, true], 'what you saw stays known');
});

test('it’s noticed when a file goes or comes', async () => { fs.rmSync(at('plot.png')); put(at('gone.md'), 'back'); const l = await files('limit=500'), of = (n) => l.find((f) => f.name === n); assert.deepEqual([of('plot.png').there, of('gone.md').there, of('gone.md').size], [false, true, 4]); });

test('what can’t be right isn’t taken', async () => {
  for (const s of ['kind=deleted', 'type=x', 'provider=nobody', 'offset=-1', 'limit=1.5']) await fails(a.get(`library?${s}`), /filter/);
  await fails(a.get('library?course=nope'), /no longer exists/); assert.equal((await a.get('library?project=nope')).total, 0); assert.deepEqual(await a.post('library/check', {}), { files: [] }); assert.deepEqual(await a.post('library/check', { paths: 'x' }), { files: [] });
});

test('every day a file was worked on is kept, for the weeks', async () => {
  const { q: ask } = await import('../server/db.mjs'), days = (name) => ask('SELECT day FROM library_days WHERE path LIKE ? ORDER BY day').all(`%/${name}`).map((d) => d.day), DAY_ = 24 * 3600, dir = path.join(home, 'code', 'days'); put(path.join(dir, 'on.c')); const n = -20 * DAY_;
  const f = record('days'); await write(f, [say('user', 'go', n), ...change(path.join(dir, 'on.c'), 'made', n + 1), say('assistant', 'ok', n + 2)], dir); await library.step(); const first = days('on.c'); assert.equal(first.length, 1);
  await write(f, [say('user', 'again', n + 9 * DAY_), ...change(path.join(dir, 'on.c'), 'changed', n + 9 * DAY_ + 1), say('assistant', 'ok', n + 9 * DAY_ + 2)], dir); await library.step(); const both = days('on.c'); assert.equal(both.length, 2); assert.equal(both[0], first[0], 'the first one stays');
});
test('websites and the cloud name no files, and an export isn’t looked at', async () => {
  for (const source of ['claude-export', 'chatgpt-live', 'claude-cloud']) { upsertChat({ id: `${source}:w`, provider: 'claude', source, nativeId: 'w', title: 'Web', createdAt: T, updatedAt: T, turn: null }); q('UPDATE chats SET message_count = 2 WHERE id = ?').run(`${source}:w`); }
  assert.equal(await library.step(), 0);
});

test('after the app was closed and opened again, and by itself', async () => {
  const total = (await a.get('library')).total;
  const child = (code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const l = await import(${JSON.stringify(new URL('../server/library.mjs', import.meta.url).href)}); ${code}`], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
  assert.deepEqual(child("console.log(JSON.stringify([await l.step(), (await l.library()).total]));"), [0, total]);
  await write(record('self'), [say('user', 'New one', 400), ...change(at('by itself.py'), 'made', 401), say('assistant', 'ok', 402)]);
  library.startLibrary(); await until(() => one('by itself.py'));
  // A change is noticed without asking.
  await write(record('self'), [say('user', 'And', 410), ...change(at('later.py'), 'made', 411), say('assistant', 'ok', 412)]); emit('chats'); await until(() => one('later.py'));
});

test('many chats: nothing else waits for it', async () => {
  for (let i = 0; i < 60; i++) { const f = record(`m${i}`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, [say('user', 'Many', 500 + i), ...Array.from({ length: 30 }, (_, k) => change(at('many', `${i}-${k}.c`), 'made', 500 + i)).flat(), { type: 'user', timestamp: iso(500), message: { role: 'user', content: 'y'.repeat(200_000) } }, say('assistant', 'ok', 500 + i)].map((o) => `${JSON.stringify({ cwd: code, ...o })}\n`).join('')); }
  let longest = 0, last = performance.now(); const timer = setInterval(() => { const n = performance.now(); longest = Math.max(longest, n - last); last = n; }, 1); timer.unref();
  const list = Array.from({ length: 60 }, (_, i) => record(`m${i}`)); await syncClaudeCode(list); longest = 0; last = performance.now(); emit('chats');
  await until(async () => (await a.get('library?search=many')).total === 1800); clearInterval(timer);
  assert.ok(longest < 250, `${longest} ms`);
});
