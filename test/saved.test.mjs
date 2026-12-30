// Saved tasks: blanks, follow-ups, and tasks that start when a file lands in a folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { SEATS, app, held, put, until } from './helper.mjs';

process.env.ACC_PACE = '0.02'; // a file is complete after 60 ms, a batch waits 0.6 s, and a task rests 1.2 s
process.env.ACC_FAKE_TALK = '1';
const a = await app(), HOUR = 3_600_000, ALL = ['claude', 'chatgpt', 'gemini', 'grok'];
const again = await import('../server/again.mjs'), queue = await import('../server/queue.mjs'), saved = await import('../server/saved.mjs'), folders = await import('../server/folder-tasks.mjs'), { checkProvider } = await import('../server/limits.mjs'), { q } = await import('../server/db.mjs'), { listen } = await import('../server/events.mjs');
const news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
queue.startQueue(); saved.startSaved(); folders.startFolders();
/** What the sample shows, before the first test clears it away. */
const sample = { queue: await a.get('queue'), saved: await a.get('saved') };
const list = () => a.get('saved'), one = async (id) => (await list()).find((x) => x.id === id), rooms = () => a.get('rooms'), last = (id) => until(async () => { const x = await one(id); return x.lastRoom && a.idle(x.lastRoom); });
const add = async (title, text, more = {}) => (await a.post('saved', { title, text, setup: { seats: [SEATS[1]], places: [] }, ...more })).id, pause = (ms) => new Promise((r) => setTimeout(r, ms));
const keep = (n) => a.post('settings', { keep: Object.fromEntries(ALL.map((p) => [p, n])) }), firstOf = (r) => r.messages.find((m) => m.author === 'you').text, attached = (r) => [...firstOf(r).matchAll(/^- (.+)$/gm)].map((m) => m[1]);
beforeEach(async () => { await until(async () => (await rooms()).every((r) => r.status === 'idle')); for (const x of await list()) await a.post('saved/delete', { id: x.id }); for (const x of (await a.get('queue')).items) await a.post('queue/remove', { id: x.id }); for (const w of again.waiting()) again.cancel(w.kind, w.id); await a.post('queue/plan', { paused: false, from: '', to: '' }); await a.post('settings', { may: 'edit' }); await keep(0); put(process.env.ACC_FAKE_WORLD, {}); await Promise.all(ALL.map((p) => checkProvider(p, { full: false, now: true }))); news.length = 0; });

test('the sample has something on every page', () => {
  assert.equal(sample.queue.state, 'early'); assert.deepEqual(sample.queue.items.map((x) => x.state), ['waiting', 'waiting', 'waiting', 'done']); assert.ok(sample.queue.items.at(-1).room);
  assert.equal(sample.saved.length, 3); assert.ok(sample.saved.some((x) => x.blanks.length && sample.saved.some((y) => y.id === x.next))); const w = sample.saved.find((x) => x.watch).watch; assert.ok(w.on && !w.error && w.folder.startsWith(a.dir));
});

test('saving, changing, starting and putting back', async () => {
  assert.deepEqual(await list(), []);
  for (const [body, why] of [[{ text: ' ', setup: {} }, /Describe the work/], [{ text: 'x' }, /Pick at least one AI/], [{ text: 'x', setup: { seats: [{ provider: 'x' }] } }, /Pick at least one AI/], [{ id: 'gone', text: 'x' }, /no longer exists/], [{ text: 'x', setup: { pick: 'most' }, next: 'gone' }, /should follow no longer exists/]]) await assert.rejects(a.post('saved', body), why);
  const id = await add('Weekly check', 'Check the sensor log.'); let x = await one(id);
  assert.deepEqual(Object.keys(x), ['id', 'title', 'text', 'setup', 'uses', 'lastAt', 'lastRoom', 'next', 'blanks', 'watch']); assert.deepEqual([x.title, x.uses, x.lastAt, x.lastRoom, x.next, x.blanks, x.watch, x.setup.lead], ['Weekly check', 0, null, null, null, [], null, 'chatgpt']);
  const { id: room } = await a.post('saved/run', { id }), r = await a.idle(room); assert.deepEqual([r.title, firstOf(r), r.seats.length], ['Weekly check', 'Check the sensor log.', 1]); x = await one(id); assert.deepEqual([x.uses, x.lastRoom], [1, room]); assert.ok(x.lastAt > Date.now() - 60_000);
  await a.post('saved', { id, title: 'Every Monday' }); await a.post('saved', { id, setup: { pick: 'most', places: [] } }); x = await one(id); assert.deepEqual([x.title, x.text, x.setup.pick, x.setup.seats, x.uses], ['Every Monday', 'Check the sensor log.', 'most', undefined, 1]);
  const most = await a.post('saved/run', { id }); assert.equal((await a.idle(most.id)).seats.length, 1);
  const row = await a.post('saved/delete', { id }); assert.deepEqual(await list(), []); await assert.rejects(a.post('saved/run', { id }), /no longer exists/); assert.equal((await a.post('saved/restore', { row })).id, id); assert.deepEqual(await one(id), Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'createdAt'))); await assert.rejects(a.post('saved/restore', { row: {} }), /nothing to put back/);
  // An existing group becomes a task, without the files it had.
  const file = (await a.raw('POST', '/api/attach', { body: 'a,b', headers: { 'x-command-center': '1', 'x-file-name': 'loads.csv' } })).json.path, group = await a.post('rooms', { seats: SEATS, lead: 'gemini', places: [], text: 'Compare the two bearings.', files: [file] }); await a.idle(group.id); const from = await one((await a.post('saved/from', { room: group.id })).id); assert.deepEqual([from.text, from.setup.lead, from.setup.seats.length, from.title], ['Compare the two bearings.', 'gemini', 3, 'Compare the two bearings.']); await assert.rejects(a.post('saved/from', { room: 'gone' }), /no longer exists/);
});

test('blanks: only what’s meant as one, and all of them filled in', async () => {
  const { blanksIn } = saved;
  assert.deepEqual(blanksIn('Explain {topic} to {who reads it}, then {topic} again. (Level: {Stufe 2})'), ['topic', 'who reads it', 'Stufe 2']);
  assert.deepEqual(blanksIn('$\\frac{a}{b}$, x_{max}, e^{t}, ${home}, `{code}`, {}, { x }, {"a": 1}, {1}\n```c\nint main() {return}\n{x}\n```'), []);
  const id = await add('Practice', 'Ten questions about {topic}, {level}. Use $\\frac{a}{b}$.'); assert.deepEqual((await one(id)).blanks, ['topic', 'level']);
  await assert.rejects(a.post('saved/run', { id }), /^Error: Fill in “topic” and “level”\.$/); await assert.rejects(a.post('saved/run', { id, blanks: { topic: 'entropy', level: ' ' } }), /^Error: Fill in “level”\.$/); await assert.rejects(a.post('saved/queue', { id, blanks: { level: 'easy' } }), /Fill in “topic”/); assert.equal((await one(id)).uses, 0);
  const r = await a.idle((await a.post('saved/run', { id, blanks: { topic: 'entropy $& {level}', level: 'easy' } })).id); assert.equal(firstOf(r), 'Ten questions about entropy $& {level}, easy. Use $\\frac{a}{b}$.'); assert.equal(r.title, 'Practice: entropy $& {level}, easy');
  await a.post('queue/plan', { paused: true }); const { id: item } = await a.post('saved/queue', { id, blanks: { topic: 'statics', level: 'hard' } }), x = (await a.get('queue')).items.find((i) => i.id === item); assert.deepEqual([x.title, x.state], ['Practice: statics, hard', 'waiting']); assert.match(x.text, /about statics, hard/); assert.equal((await one(id)).uses, 1, 'counted when it starts');
  await a.post('queue/plan', { paused: false }); await until(async () => (await a.get('queue')).items.find((i) => i.id === item).state === 'done'); assert.equal((await one(id)).uses, 2);
});

test('a follow-up gets the result, and each task has one turn in a chain', async () => {
  const b = await add('Write it up', 'Write a summary of the result.'), first = await add('Research', 'Collect the numbers.', { next: b }); await assert.rejects(a.post('saved', { id: b, next: b }), /can’t follow itself/);
  await a.post('saved', { id: b, next: first }); assert.equal((await one(b)).next, first, 'a circle is fine'); const n = (await rooms()).length;
  const { id } = await a.post('saved/run', { id: first }); const done = await a.idle(id), r = await last(b); assert.equal(r.title, 'Write it up'); assert.match(firstOf(r), /^Write a summary of the result\.\n\nAttached files:\n- /);
  const [file] = attached(r); assert.ok(file.startsWith(path.join(process.env.ACC_HOME, 'attachments'))); assert.equal(path.basename(file), 'Result, Research.md'); assert.ok(fs.readFileSync(file, 'utf8').includes(done.messages.at(-1).text));
  await pause(400); assert.equal((await rooms()).length, n + 2, 'the first one doesn’t start again'); assert.equal((await one(first)).uses, 1); assert.equal(q('SELECT COUNT(*) n FROM saved_runs').get().n, 0);
  // It can't follow with a blank in it, and one that's gone doesn't either.
  const blank = await add('With a blank', 'About {topic}'); await assert.rejects(a.post('saved', { id: first, next: blank }), /can’t follow by itself.*“topic”/); await a.post('saved', { id: b, text: 'Now with {topic}' }); await a.post('saved/run', { id: first }); await until(() => news.find((x) => x.id === 'saved')); assert.match(news.find((x) => x.id === 'saved').body, /Fill in “topic”/);
  await a.post('saved/delete', { id: b }); assert.equal((await one(first)).next, null); await a.idle((await a.post('saved/run', { id: first })).id); await until(() => !q('SELECT 1 FROM saved_runs').get());
});

test('a failure, a stop or your share holds a follow-up back', async () => {
  const b = await add('Second', 'Go on.', { setup: { seats: [SEATS[0]], places: [] } }), first = await add('First', 'Begin.', { next: b });
  process.env.ACC_FAKE_FAIL = 'chatgpt'; put(process.env.ACC_FAKE_WORLD, { chatgpt: { says: 'Something broke.' } });
  try { await a.idle((await a.post('saved/run', { id: first })).id); await until(() => !q('SELECT 1 FROM saved_runs').get()); } finally { delete process.env.ACC_FAKE_FAIL; put(process.env.ACC_FAKE_WORLD, {}); } assert.equal((await one(b)).uses, 0);
  await held(async () => { const { id } = await a.post('saved/run', { id: first }); await a.post('room/stop', { id }); await a.idle(id); }); await until(() => !q('SELECT 1 FROM saved_runs').get()); assert.equal((await one(b)).uses, 0);
  await keep(90); await a.idle((await a.post('saved/run', { id: first })).id); await pause(400); assert.equal((await one(b)).uses, 0, 'not with your share'); assert.equal(q('SELECT COUNT(*) n FROM saved_runs').get().n, 1);
  await keep(0); await until(async () => { saved.follow(); return (await one(b)).uses === 1; });
  await a.idle((await one(b)).lastRoom); await until(() => !q('SELECT 1 FROM saved_runs').get()); await keep(90); await a.idle((await a.post('saved/run', { id: first })).id); await pause(300); news.length = 0; await until(async () => { await saved.follow(Date.now() + 13 * HOUR); return news.length; }); assert.match(news[0].body, /waited 12 hours/); assert.equal((await one(b)).uses, 1);
});

test('from the queue, the follow-up goes next in the queue, and you’re told once', async () => {
  const b = await add('Second', 'Go on.'), first = await add('First', 'Begin.', { next: b }); await a.post('queue/plan', { paused: true });
  await a.post('saved/queue', { id: first }); await a.post('queue', { pick: 'most', text: 'Something else' }); await a.post('queue/plan', { paused: false }); await until(() => news.some((x) => x.id === 'queue'));
  const { items } = await a.get('queue'); assert.deepEqual(items.map((x) => [x.title, x.state]).reverse().map(String), ['First,done', 'Second,done', 'Something else,done']); assert.equal(news.filter((x) => x.id === 'queue').map((x) => x.body).join(), '3 done'); assert.ok(!news.some((x) => String(x.id).startsWith('group:')));
  assert.match(items.find((x) => x.title === 'Second').text, /Go on\./); assert.equal(items.find((x) => x.title === 'Second').files[0].name, 'Result, First.md');
});

test('a chain goes on after the app was closed', async () => {
  const b = await add('Second', 'Go on.'), first = await add('First', 'Begin.', { next: b }); await keep(90); await a.idle((await a.post('saved/run', { id: first })).id); await pause(200); assert.equal((await one(b)).uses, 0);
  const code = `await import('${new URL('./helper.mjs', import.meta.url)}'); const { saveSettings } = await import('${new URL('../server/config.mjs', import.meta.url)}'), saved = await import('${new URL('../server/saved.mjs', import.meta.url)}'), rooms = await import('${new URL('../server/rooms.mjs', import.meta.url)}'); saveSettings({ keep: { claude: 0, chatgpt: 0, gemini: 0, grok: 0 } }); await saved.follow(); const s = saved.listSaved().find((x) => x.id === '${b}'); while (rooms.getRoom(s.lastRoom).status !== 'idle') await new Promise((r) => setTimeout(r, 25)); console.log(JSON.stringify(s)); process.exit(0);`;
  const s = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1)); assert.equal(s.uses, 1);
});

const dirFor = (name) => { const d = path.join(a.dir, 'landing', name); fs.mkdirSync(d, { recursive: true }); return d; };
test('folder tasks: a new file starts the work with a copy, old and unfinished ones don’t', async () => {
  const dir = dirFor('one'), id = await add('New readings', 'Check these readings.'); fs.writeFileSync(path.join(dir, 'old.csv'), 'a\n1\n');
  for (const [body, why] of [[{ id }, /Pick a folder/], [{ id, folder: 'x', on: true }, /Pick a folder/], [{ id, folder: path.join(dir, 'gone'), on: true }, /can’t be found/], [{ id, folder: dir, pattern: '../*', on: true }, /\*\.csv/], [{ id: 'gone', folder: dir, on: true }, /no longer exists/]]) await assert.rejects(a.post('saved/watch', body), why);
  assert.equal((await one(id)).watch, null); await a.post('saved/watch', { id, folder: dir, pattern: '*.csv, *.tsv', on: true }); assert.deepEqual((await one(id)).watch, { folder: dir, on: true, pattern: '*.csv, *.tsv', lastAt: null, error: null });
  for (const n of ['.hidden.csv', 'b.csv.part', 'c.csv.crdownload', 'd.csv.download', 'notes.txt', '~$e.csv']) fs.writeFileSync(path.join(dir, n), 'x'); fs.writeFileSync(path.join(dir, 'empty.csv'), ''); fs.mkdirSync(path.join(dir, 'folder.csv')); fs.symlinkSync('/etc/hostname', path.join(dir, 'link.csv')); await pause(1000); assert.equal((await one(id)).uses, 0);
  // Two that arrive together go together, and one that's still growing only once it's complete.
  const n = (await rooms()).length; fs.writeFileSync(path.join(dir, 'Run 1.CSV'), 'a,b\n1,2\n'); fs.writeFileSync(path.join(dir, 'run2.tsv'), 'x\ty\n'); const slow = path.join(dir, 'slow.csv'); fs.writeFileSync(slow, '0'); const grow = setInterval(() => fs.appendFileSync(slow, '0'), 20);
  let r; try { r = await last(id); await pause(500); } finally { clearInterval(grow); } assert.equal(r.title, 'New readings'); assert.deepEqual(attached(r).map((p) => path.basename(p)).sort(), ['Run 1.CSV', 'run2.tsv']); assert.ok(attached(r).every((p) => p.startsWith(path.join(process.env.ACC_HOME, 'attachments')))); assert.equal(fs.readFileSync(attached(r).find((p) => p.endsWith('.CSV')), 'utf8'), 'a,b\n1,2\n'); assert.ok(fs.existsSync(path.join(dir, 'Run 1.CSV')), 'yours stay where they are');
  const w = (await one(id)).watch; assert.ok(w.lastAt); await until(async () => (await one(id)).uses === 2); const second = await one(id); assert.ok(second.watch.lastAt - w.lastAt >= 1200, 'a minute between two starts'); assert.deepEqual(attached(await a.idle(second.lastRoom)).map((p) => path.basename(p)), ['slow.csv']); assert.equal(fs.statSync(attached(await a.idle(second.lastRoom))[0]).size, fs.statSync(slow).size); assert.equal((await rooms()).length, n + 2);
  // Off is off, and on again only counts what comes from then on.
  await a.post('saved/watch', { id, on: false }); fs.writeFileSync(path.join(dir, 'meanwhile.csv'), '1'); await pause(900); await a.post('saved/watch', { id, on: true }); assert.equal((await one(id)).watch.pattern, '*.csv, *.tsv'); await pause(1500); assert.equal((await one(id)).uses, 2);
  await a.post('saved/watch', { id, folder: null }); assert.equal((await one(id)).watch, null);
});

test('folder tasks: too much at once, a folder that’s gone, and what would go in circles', async () => {
  const dir = dirFor('two'), id = await add('Readings', 'Check them.'), error = (re) => until(async () => re.test((await one(id)).watch.error || '')); await a.post('saved/watch', { id, folder: dir, on: true });
  for (let i = 0; i < 21; i++) fs.writeFileSync(path.join(dir, `${i}.txt`), 'x'); await error(/^21 files arrived at once.*20 at most/); fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(26 * 2 ** 20)); await error(/^“big\.bin” has 26 MB.*25 MB at most/); assert.equal((await one(id)).uses, 0);
  fs.renameSync(dir, `${dir} away`); await error(/can’t be found.*Once it’s back/); assert.equal((await one(id)).watch.on, true); fs.renameSync(`${dir} away`, dir); await until(async () => !(await one(id)).watch.error); await pause(300); assert.equal((await one(id)).uses, 0, 'nothing old counts as new'); fs.writeFileSync(path.join(dir, 'new.txt'), 'x'); assert.deepEqual(attached(await last(id)).map((p) => path.basename(p)), ['new.txt']);
  // The work itself writes there.
  const places = [{ kind: 'folder', path: dir }], self = await add('In the folder', 'Sort it.', { setup: { pick: 'most', places } }); await assert.rejects(a.post('saved/watch', { id: self, folder: dir, on: true }), /every file it makes/); await assert.rejects(a.post('saved', { id, setup: { pick: 'most', places } }), /every file it makes/); await assert.rejects(a.post('saved', { id, next: self }), /“In the folder” works in that folder itself/); await assert.rejects(a.post('saved', { id, text: 'With {blank}' }), /Nobody can fill in “blank”/);
  const blank = await add('Blank', 'About {topic}'); await assert.rejects(a.post('saved/watch', { id: blank, folder: dir, on: true }), /Nobody can fill in “topic”/);
});

test('folder tasks: your share holds them back, and nothing is lost while the app is closed', async () => {
  const dir = dirFor('three'), id = await add('Readings', 'Check them.'); await keep(90); await a.post('saved/watch', { id, folder: dir, on: true }); fs.writeFileSync(path.join(dir, 'a.csv'), '1'); await until(async () => /New files are waiting/.test((await one(id)).watch.error || '')); assert.equal((await one(id)).uses, 0);
  fs.rmSync(path.join(dir, 'a.csv')); await until(async () => (await one(id)).watch.error === null, 20_000); fs.writeFileSync(path.join(dir, 'a.csv'), '1'); await until(async () => /New files are waiting/.test((await one(id)).watch.error || ''));
  await keep(0); const r = await last(id); assert.deepEqual(attached(r).map((p) => path.basename(p)), ['a.csv']); assert.equal((await one(id)).watch.error, null);
  // Deleted and put back, or the same name again later, is a new file.
  const row = await a.post('saved/delete', { id }); fs.writeFileSync(path.join(dir, 'b.csv'), '1'); await pause(900); assert.equal((await rooms()).filter((x) => x.title === 'Readings' && x.createdAt > r.createdAt).length, 0); await a.post('saved/restore', { row }); assert.equal((await one(id)).watch.on, true); fs.rmSync(path.join(dir, 'a.csv')); await pause(400); fs.writeFileSync(path.join(dir, 'a.csv'), '2'); await until(async () => (await one(id)).uses === 2); assert.deepEqual(attached(await a.idle((await one(id)).lastRoom)).map((p) => path.basename(p)), ['a.csv']);
  // Closed: another process finds what arrived in the meantime.
  q("UPDATE watches SET seen = '[\"a.csv\"]', last_at = NULL WHERE id = ?").run(id); q('UPDATE watches SET active = 1 WHERE id = ?').run(id); fs.renameSync(dir, `${dir} hidden`); await until(async () => (await one(id)).watch.error); fs.mkdirSync(`${dir} x`);
  const code = `await import('${new URL('./helper.mjs', import.meta.url)}'); const fs = await import('node:fs'); fs.renameSync(${JSON.stringify(`${dir} hidden`)}, ${JSON.stringify(dir)}); const saved = await import('${new URL('../server/saved.mjs', import.meta.url)}'), rooms = await import('${new URL('../server/rooms.mjs', import.meta.url)}'), { startFolders } = await import('${new URL('../server/folder-tasks.mjs', import.meta.url)}'); startFolders(); const s = () => saved.listSaved().find((x) => x.id === '${id}'); while (s().uses < 3 || rooms.getRoom(s().lastRoom).status !== 'idle') await new Promise((r) => setTimeout(r, 25)); fs.renameSync(${JSON.stringify(dir)}, ${JSON.stringify(`${dir} hidden`)}); console.log(JSON.stringify(rooms.getRoom(s().lastRoom).messages[0].text)); process.exit(0);`;
  assert.match(JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1)), /b\.csv$/);
});

test('copies of repositories stay while work that starts later needs them', async () => {
  const { tidyCopies } = await import('../server/access.mjs'), at = (n) => path.join(process.env.ACC_HOME, 'repos', 'sample', n), cf = path.join(process.env.ACC_HOME, 'cloudflare', 'acc1'), repo = (name) => [{ kind: 'repo', name: `sample/${name}` }];
  for (const n of ['in-queue', 'in-saved', 'in-schedule', 'nowhere']) { fs.mkdirSync(at(n), { recursive: true }); execFileSync('git', ['init', '-q', at(n)]); } for (const n of ['worker-kept', 'worker-gone']) fs.mkdirSync(path.join(cf, n), { recursive: true });
  await a.post('queue/plan', { paused: true }); await a.post('queue', { pick: 'most', text: 'x', places: [...repo('in-queue'), { kind: 'cloudflare', account: 'acc1', type: 'worker', name: 'kept' }] }); await add('x', 'x', { setup: { pick: 'most', places: repo('in-saved') } }); const { id } = await a.post('schedule', { pick: 'most', text: 'x', places: repo('in-schedule'), when: { time: '08:00', days: [1] } });
  await tidyCopies(); assert.deepEqual(['in-queue', 'in-saved', 'in-schedule', 'nowhere'].map((n) => fs.existsSync(at(n))), [true, true, true, false]); assert.deepEqual([fs.existsSync(path.join(cf, 'worker-kept')), fs.existsSync(path.join(cf, 'worker-gone'))], [true, false]); await a.post('schedule/delete', { id });
});
