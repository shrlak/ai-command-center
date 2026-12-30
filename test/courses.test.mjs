// Pages for classes and labs: which chats and groups belong to them, what may belong there, dates, and taking a deletion back. All names and chats are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, app, until } from './helper.mjs';

const a = await app();
const { db, q } = await import('../server/db.mjs');
const { addMessages, summarize, upsertChat } = await import('../server/store.mjs');
const { listen } = await import('../server/events.mjs');
const enc = encodeURIComponent, MIN = 60_000, DAY = 1440 * MIN, T = Date.now() - 100 * MIN;
const news = []; listen((type) => news.push(type));
const fails = (job, text) => assert.rejects(job, (e) => { assert.match(e.message, text); return true; });

const sample = await a.get('courses'), projects = (await a.get('state')).projects;
db.exec('DELETE FROM courses; DELETE FROM course_dates; DELETE FROM rooms; DELETE FROM room_messages');
const folder = (...p) => { const f = path.join(a.dir, 'work', ...p); fs.mkdirSync(f, { recursive: true }); return f; };
function chat(id, minute, more = {}) {
  const source = more.source || 'claude-code', full = `${source}:${id}`;
  upsertChat({ id: full, provider: 'claude', source, nativeId: id, title: id, createdAt: T, updatedAt: T + minute * MIN, turn: 'done', ...more });
  addMessages(full, [{ mid: '1', role: 'user', text: `Hello ${id}`, ts: T }, { mid: '2', role: 'assistant', text: `Yes, ${id}`, ts: T + minute * MIN }]); summarize(full);
  return full;
}
function room(title, { project = null, places = [] } = {}) {
  const id = randomUUID();
  q("INSERT INTO rooms (id, title, project_id, places, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 'claude', '[]', 'idle', ?, ?)").run(id, title, project, JSON.stringify(places), JSON.stringify(SEATS), T, T);
  return id;
}
const place = (f) => ({ kind: 'folder', path: f, name: path.basename(f) });
const page = (id, more = '') => a.get(`course?id=${enc(id)}${more}`), titles = (l) => l.map((x) => x.title).sort();

test('the sample has two classes and a lab, each with dates', () => {
  assert.deepEqual(sample.map((c) => c.kind), ['class', 'class', 'lab']);
  for (const c of sample) assert.ok(c.counts.dates >= 1 && c.next, c.name);
});

test('nothing there yet', async () => assert.deepEqual(await a.get('courses'), []));

let me, lab, inLab, below, elsewhere, repoChat;
test('a page has the chats of its folders and projects', async () => {
  const f = folder('sweat'), site = projects.find((p) => p.path?.endsWith('robotics-site'));
  inLab = chat('In the folder', 1, { cwd: f }); below = chat('Below it', 2, { cwd: folder('sweat', 'data') }); elsewhere = chat('Neighbour', 3, { cwd: folder('sweat-old') }); repoChat = chat('On the site', 4, { cwd: site.path });
  news.length = 0;
  lab = (await a.post('courses', { kind: 'lab', name: '  Sensor   lab ', places: [place(f)] })).id;
  assert.ok(news.includes('courses'));
  let p = await page(lab);
  assert.equal(p.name, 'Sensor lab'); assert.equal(p.kind, 'lab'); assert.deepEqual([p.code, p.term, p.note, p.color, p.archived], ['', '', '', '', false]);
  assert.deepEqual(titles(p.chats), ['Below it', 'In the folder']); assert.equal(p.chats[0].added, false); news.length = 0; await until(async () => (await page(lab)).places[0].there === true); await until(() => news.includes('courses')); // the page heard of it
  assert.deepEqual([p.counts.chats, p.counts.groups, p.counts.unread], [2, 0, 2]); assert.equal(p.at, T + 2 * MIN);
  // A project brings its chats and its groups along.
  room('About the site', { project: site.id }); room('Something else');
  await a.post('courses', { id: lab, projects: [site.id] });
  p = await page(lab);
  assert.deepEqual(titles(p.chats), ['Below it', 'In the folder', 'On the site']); assert.deepEqual(titles(p.groups), ['About the site']); assert.deepEqual(p.projects, [{ id: site.id, name: site.name }]);
  assert.equal(p.name, 'Sensor lab'); assert.equal(p.places.length, 1); // what wasn't mentioned stayed
  // The same chats as in the list of all chats, with the same fields.
  const all = (await a.get('chats')).chats.find((c) => c.id === inLab), one = p.chats.find((c) => c.id === inLab);
  assert.deepEqual({ ...one, added: undefined }, { ...all, added: undefined });
  assert.deepEqual((await page(lab, '&limit=1')).chats.length, 1); assert.equal((await page(lab, '&limit=1')).chatCounts.all, 3); assert.deepEqual(titles((await page(lab, '&search=neighbour')).chats), []);
});

test('a group that works in the folder of a page is on it', async () => {
  const id = room('In the lab folder', { places: [place(folder('sweat', 'data'))] });
  assert.ok((await page(lab)).groups.some((g) => g.id === id));
  assert.equal((await a.get('courses'))[0].counts.groups, 2);
});

test('what may belong there: the code or a word in the title, as a whole word', async () => {
  const hit = ['ME 321 homework 4', 'Problem set for ME321', 'me-321: Reynolds number', 'Lab on Heat  transfer', 'heat transfer in fins'], miss = ['Some 321 numbers', 'ME 3210 is another class', 'Preheat transfer pipes', 'Name 321', 'Überheat transfer'];
  for (const [i, t] of [...hit, ...miss].entries()) chat(`t${i}`, 10 + i, { title: t });
  const g = room('Group for ME 321'), id = (await a.post('courses', { name: 'Fluids', code: 'ME 321', words: 'heat transfer, , x' })).id;
  me = id;
  const p = await page(id);
  assert.deepEqual(p.words, ['heat transfer', 'x']); assert.deepEqual(p.chats, []);
  assert.deepEqual(titles(p.suggested), ['Group for ME 321', ...hit].sort()); assert.equal(p.counts.suggested, 6);
  assert.equal(p.suggested.find((s) => s.id === g).kind, 'group'); assert.equal(p.suggested.find((s) => s.title === 'heat transfer in fins').why, 'heat transfer'); assert.equal(p.suggested.find((s) => s.title === hit[1]).why, 'ME 321');
  // One yes and one no.
  const [yes, no] = [hit[0], hit[1]].map((t) => p.suggested.find((s) => s.title === t).id);
  await a.post('courses/chat', { id, chat: yes, how: 'added' }); await a.post('courses/chat', { id, chat: no, how: 'no' }); await a.post('courses/chat', { id, chat: g, how: 'added' });
  const now = await page(id);
  assert.deepEqual(titles(now.chats), [hit[0]]); assert.equal(now.chats[0].added, true); assert.deepEqual(titles(now.groups), ['Group for ME 321']); assert.equal(now.counts.suggested, 3); assert.ok(!now.suggested.some((s) => s.id === no));
  // Undone: it's only a suggestion again.
  await a.post('courses/chat', { id, chat: no, how: null }); assert.ok((await page(id)).suggested.some((s) => s.id === no));
  // Words with signs in them, and letters of other alphabets.
  chat('signs', 60, { title: 'C++ (basics) for class' }); chat('greek', 61, { title: 'Η ροή σε σωλήνα' });
  await a.post('courses', { id, words: ['C++ (basics)', 'ροή'] }); assert.deepEqual(titles((await page(id)).suggested).filter((t) => !/321/.test(t)), ['C++ (basics) for class', 'Η ροή σε σωλήνα'].sort());
});

test('a chat of a linked folder can be refused, and comes back', async () => {
  await a.post('courses/chat', { id: lab, chat: below, how: 'no' }); assert.ok(!(await page(lab)).chats.some((c) => c.id === below));
  await a.post('courses/chat', { id: lab, chat: below, how: null }); assert.ok((await page(lab)).chats.some((c) => c.id === below));
});

test('dates: the next open one, late ones, and a deleted one comes back', async () => {
  const now = Date.now(), add = (title, at, more) => a.post('courses/date', { course: me, title, at, ...more });
  const late = (await add('Homework 3', now - DAY * 2)).id, exam = (await add(' Final  exam ', now + 20 * DAY)).id, next = (await add('Homework 4', now + 2 * DAY)).id;
  let p = await page(me);
  assert.deepEqual(p.dates.map((d) => d.title), ['Homework 3', 'Homework 4', 'Final exam']); assert.equal(p.next.id, next); assert.deepEqual([p.counts.dates, p.counts.late], [3, 1]);
  await a.post('courses/date', { id: late, done: true }); await a.post('courses/date', { id: next, done: true });
  p = await page(me); assert.equal(p.next.id, exam); assert.deepEqual([p.counts.dates, p.counts.late], [1, 0]); assert.equal(p.dates[0].title, 'Homework 3');
  const gone = await a.post('courses/date/delete', { id: exam }); assert.deepEqual(gone, { id: exam, course: me, title: 'Final exam', at: gone.at, done: false }); assert.equal((await page(me)).next, null);
  await a.post('courses/date', gone); assert.equal((await page(me)).next.id, exam);
  assert.equal((await a.get('courses')).find((c) => c.id === me).next.title, 'Final exam');
});

test('archived pages stand at the end', async () => {
  assert.deepEqual((await a.get('courses')).map((c) => c.name), ['Fluids', 'Sensor lab']);
  await a.post('courses/archive', { id: me, on: true }); assert.deepEqual((await a.get('courses')).map((c) => [c.name, c.archived]), [['Sensor lab', false], ['Fluids', true]]);
  await a.post('courses', { id: me, note: 'Open book' }); assert.equal((await page(me)).archived, true); await a.post('courses/archive', { id: me, on: false }); assert.equal((await page(me)).archived, false); assert.equal((await page(me)).note, 'Open book');
});

test('deleting a page leaves the chats alone, and it comes back whole', async () => {
  const before = await page(me), n = q('SELECT COUNT(*) n FROM chats').get().n, gone = await a.post('courses/delete', { id: me });
  assert.equal((await a.get('courses')).length, 1); assert.equal(q('SELECT COUNT(*) n FROM chats').get().n, n); assert.equal(q('SELECT COUNT(*) n FROM course_dates WHERE course = ?').get(me).n + q('SELECT COUNT(*) n FROM course_chats WHERE course = ?').get(me).n, 0);
  await fails(page(me), /no longer exists/); await fails(a.post('courses/delete', { id: me }), /no longer exists/);
  await a.post('courses/restore', gone);
  assert.deepEqual({ ...(await page(me)), updatedAt: 0 }, { ...before, updatedAt: 0 });
  await fails(a.post('courses/restore', gone), /there already/);
});

test('a chat that’s gone, a folder that’s gone, and a project that’s gone', async () => {
  const f = folder('soon gone'), c = chat('Short life', 70, { cwd: f }), id = (await a.post('courses', { name: 'Old', kind: 'other', places: [place(f)] })).id;
  await a.post('courses/chat', { id, chat: c, how: 'added' }); db.exec("DELETE FROM chats WHERE native_id = 'Short life'"); fs.rmdirSync(f);
  const p = await page(id); assert.deepEqual(p.chats, []); await until(async () => (await page(id)).places[0].there === false);
  await a.post('courses', { id, name: 'Older', places: [place(f)] }); // the folder it has already may be missing
  q('UPDATE courses SET projects = ? WHERE id = ?').run('["nobody"]', id); assert.deepEqual((await page(id)).projects, []); await a.post('courses', { id, projects: ['nobody'] });
  assert.equal((await a.get('courses')).at(-1).name, 'Older');
  await a.post('courses/delete', { id });
});

test('what can’t be right isn’t taken', async () => {
  const n = (await a.get('courses')).length;
  await fails(a.post('courses', {}), /Give the page a name/); await fails(a.post('courses', { name: '   ' }), /name/); await fails(a.post('courses', { name: 7 }), /name/); await fails(a.post('courses', { id: me, name: '' }), /name/);
  await fails(a.post('courses', { name: 'A', kind: 'club' }), /class, lab or other/); await fails(a.post('courses', { name: 'A', color: 'red;}' }), /colors/); await fails(a.post('courses', { name: 'A', projects: ['nope'] }), /project/);
  await fails(a.post('courses', { name: 'A', places: [place(path.join(a.dir, 'not there'))] }), /can’t be found/); await fails(a.post('courses', { name: 'A', places: Array.from({ length: 31 }, (_, i) => ({ kind: 'repo', name: `a/b${i}` })) }), /up to 30/); await fails(a.post('courses', { name: 'A', places: [{ kind: 'repo', name: 'x' }] }), /GitHub/); await fails(a.post('courses', { id: 'nope', name: 'A' }), /no longer exists/);
  await fails(a.get('course?id=nope'), /no longer exists/); await fails(a.get('course'), /no longer exists/);
  await fails(a.post('courses/chat', { id: me, chat: 'nope', how: 'added' }), /no longer exists/); await fails(a.post('courses/chat', { id: me, chat: inLab, how: 'maybe' }), /belongs/); await fails(a.post('courses/chat', { id: me, chat: inLab }), /belongs/);
  await fails(a.post('courses/date', { course: me, title: 'X' }), /Enter a day/); await fails(a.post('courses/date', { course: me, title: 'X', at: 'soon' }), /Enter a day/); await fails(a.post('courses/date', { course: me, at: 5 }), /Say what it is/); await fails(a.post('courses/date', { id: 'nope', done: true }), /no longer exists/); await fails(a.post('courses/date', { course: 'nope', title: 'X', at: 5 }), /no longer exists/); await fails(a.post('courses/date/delete', { id: 'nope' }), /no longer exists/);
  await fails(a.post('courses/restore', {}), /nothing to bring back/); await fails(a.post('courses/restore', { course: { id: 'x', name: 'X', kind: 'nope' } }), /nothing to bring back/); await fails(a.post('courses/archive', { id: 'nope', on: true }), /no longer exists/);
  assert.equal((await a.get('courses')).length, n);
  const long = (await a.post('courses', { name: 'N'.repeat(200), note: 'x'.repeat(9000), calendars: ['Uni', 'Uni', 5, ''], words: Array.from({ length: 90 }, (_, i) => `word${i}`) })).id, p = await page(long);
  assert.deepEqual([p.name.length, p.note.length, p.calendars, p.words.length], [80, 5000, ['Uni'], 40]); await a.post('courses/delete', { id: long });
});

test('a project that becomes part of another takes its pages along', async () => {
  const f = folder('found by itself'); fs.mkdirSync(path.join(f, '.git')); fs.writeFileSync(path.join(f, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/sample/found.git\n');
  chat('In a repository', 80, { cwd: f, repo: 'sample/found' }); const auto = (await a.get('state')).projects.find((p) => p.repo === 'sample/found'); assert.ok(auto, 'found by itself');
  const id = (await a.post('courses', { name: 'Follows', projects: [auto.id] })).id; assert.deepEqual(titles((await page(id)).chats), ['In a repository']);
  const { id: own } = await a.post('projects', { name: 'Mine', path: f, repo: 'sample/found' }); await a.get('state');
  const p = await page(id); assert.deepEqual(p.projects.map((x) => x.name), ['Mine'], own); assert.deepEqual(titles(p.chats), ['In a repository']);
  // A project nobody needs any more stays as long as a page links to it.
  await a.post('courses/delete', { id });
});

test('after the app was closed and opened again', async () => {
  const child = `const { courses, course } = await import(${JSON.stringify(new URL('../server/courses.mjs', import.meta.url).href)}); console.log(JSON.stringify([courses().map((c) => [c.name, c.counts.chats, c.next?.title]), course(${JSON.stringify(me)}).chats.map((c) => c.title)]));`;
  const got = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', child], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
  assert.deepEqual(got, [[['Fluids', 1, 'Final exam'], ['Sensor lab', 3, null]].map(([n, k, d]) => [n, k, d ?? null]), ['ME 321 homework 4']]);
});
