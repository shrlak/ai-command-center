// Own names, labels, reminders, starred answers, snippets, second opinions, chats as text, tidying up and jumping anywhere.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, SLOW, app, held, until } from './helper.mjs';

const a = await app(), DAY = 86_400_000;
const { q, kvSet } = await import('../server/db.mjs'), { emit, listen } = await import('../server/events.mjs');
const { startBackground } = await import('../server/index.mjs');
startBackground();
await until(async () => (await a.get('chats?limit=200')).counts.all >= 20 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));
const enc = encodeURIComponent, all = async (more = '') => (await a.get(`chats?limit=500${more}`)).chats, find = async (title) => (await all()).find((c) => c.title === title), one = async (id) => (await all()).find((c) => c.id === id), open = (id) => a.get(`chat?id=${enc(id)}`);
const done = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
/** The same data in a new process, as after a restart. */
const anew = (code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const at = (p) => import(${JSON.stringify(path.join(import.meta.dirname, '..', 'server'))} + '/' + p); const say = (x) => { process.stdout.write(JSON.stringify(x)); process.exit(0); };\n${code}`], { encoding: 'utf8', env: process.env }).split('\n').at(-1));

test('sample: every page has something to show', async () => {
  const labels = await a.get('labels'); assert.deepEqual(labels.map((l) => [l.name, l.color, l.count]), [['Exams', 'blue', 2], ['Thesis', 'purple', 3], ['Robotics club', 'orange', 2], ['Lab work', 'green', 3]]);
  assert.equal((await a.get('reminders')).length, 2); assert.ok((await a.get('reminders')).every((r) => r.title && r.hash && !r.due && !r.gone));
  const stars = await a.get('stars'); assert.equal(stars.length, 3);
  // The star stands on the very message it was made from, also in a chat that came in through a file.
  for (const s of stars) { const d = s.id.startsWith('room:') ? await a.get(`room?id=${s.id.slice(5)}`) : await open(s.id), m = d.messages.find((x) => x.star === s.sid); assert.ok(m, s.title); assert.equal(m.text, s.text); assert.ok(!s.gone); }
  assert.equal((await a.get('snippets')).length, 3); const { decks, due } = await a.get('cards'); assert.equal(decks.length, 1); assert.deepEqual([decks[0].count, decks[0].state, decks[0].sourceTitle], [8, 'ready', 'Practice questions for statistics']); assert.ok(due >= 6 && due < 8, `${due}`);
});

test('own names: shown everywhere, found under both, and back to the original', async () => {
  const c = await find('Compare beam cross-sections'), hash = `chats?limit=50&search=`;
  await a.post('chat/mark', { id: c.id, name: `  Square   tubes ${'x'.repeat(200)}` }); assert.equal((await one(c.id)).title.length, 120);
  await a.post('chat/mark', { id: c.id, name: 'Square tubes' }); const n = await one(c.id); assert.deepEqual([n.title, n.ownName, n.original], ['Square tubes', true, 'Compare beam cross-sections']);
  assert.equal((await open(c.id)).chat.title, 'Square tubes'); for (const s of ['square%20tubes', 'beam%20cross']) assert.deepEqual((await a.get(hash + s)).chats.map((x) => x.id), [c.id], s);
  // What arrives later doesn't touch your name.
  const { upsertChat } = await import('../server/store.mjs'); upsertChat({ id: c.id, provider: c.provider, source: c.source, nativeId: 'x', title: 'Another title' }); assert.equal((await one(c.id)).title, 'Square tubes'); assert.equal((await one(c.id)).original, 'Another title'); upsertChat({ id: c.id, provider: c.provider, source: c.source, nativeId: 'x', title: 'Compare beam cross-sections' });
  // Going on in the app keeps the name and the labels.
  const { id } = await a.post('chat/say', { id: c.id, text: 'And a round one?' }); await done(id); assert.notEqual(id, c.id); assert.equal((await one(id)).title, 'Square tubes'); assert.deepEqual((await one(id)).labels, c.labels);
  const room = (await a.post('rooms', { seats: [SEATS[0]], places: [], text: 'Hello', contextChats: [c.id] })).id; await a.idle(room); assert.equal((await a.get(`room?id=${room}`)).context[0].title, 'Square tubes');
  for (const name of [{}, 7, ['x']]) await assert.rejects(a.post('chat/mark', { id: c.id, name }), /name as text/); assert.equal((await one(c.id)).title, 'Square tubes');
  await a.post('chat/mark', { id: c.id, name: '' }); const back = await one(c.id); assert.equal(back.title, 'Compare beam cross-sections'); assert.equal(back.ownName, undefined);
  await a.post('chat/mark', { id: c.id, pinned: true }); await a.post('chat/mark', { id: c.id, name: null }); assert.equal((await one(c.id)).pinned, true); await a.post('chat/mark', { id: c.id, pinned: false });
});

test('labels: make, rename, put on chats and groups, filter, delete and bring back', async () => {
  for (const [body, why] of [[{ name: ' ', color: 'blue' }, /Give the label a name/], [{ name: 'x', color: 'beige' }, /one of the colors/], [{ name: 'exams', color: 'red' }, /already a label called “exams”/], [{ id: 'nope', name: 'x' }, /no longer exists/], [{}, /Give the label a name/]]) await assert.rejects(a.post('labels', body), why);
  const { id } = await a.post('labels', { name: '  Measuring  week ', color: 'pink' }), c = await find('Explain the ring buffer'), was = c.labels, room = (await a.get('rooms'))[0];
  assert.deepEqual((await a.get('labels')).at(-1), { id, name: 'Measuring week', color: 'pink', count: 0 });
  await a.post('labels/set', { id: c.id, labels: [id, ...was, id] }); assert.deepEqual((await one(c.id)).labels, [...was, id], 'in your order, each once');
  await a.post('labels/set', { id: `room:${room.id}`, labels: [id] }); assert.deepEqual((await a.get(`room?id=${room.id}`)).labels, [id]); assert.equal((await a.get('labels')).at(-1).count, 2);
  assert.deepEqual((await all(`&label=${id}`)).map((x) => x.id), [c.id]); assert.equal((await a.get(`chats?label=${id}`)).counts.all, 1); assert.deepEqual((await a.get(`chats?label=${id}&by=repo`)).groups.map((g) => g.count), [1]); assert.deepEqual((await a.get(`rooms?label=${id}`)).map((r) => r.id), [room.id]);
  for (const [body, why] of [[{ id: 'nope', labels: [] }, /chat no longer exists/], [{ id: 'room:nope', labels: [] }, /group chat no longer exists/], [{ id: c.id }, /Pick the labels/], [{ id: c.id, labels: ['nope'] }, /label no longer exists/]]) await assert.rejects(a.post('labels/set', body), why);
  await a.post('labels', { id, name: 'Lab week' }); await a.post('labels', { id, color: 'gray' }); assert.deepEqual((await a.get('labels')).at(-1), { id, name: 'Lab week', color: 'gray', count: 2 });
  const undo = await a.post('labels/delete', { id }); assert.equal(undo.chats.length, 2); assert.deepEqual((await one(c.id)).labels, was); assert.equal((await a.get(`chats?label=${id}`)).counts.all, 0); await assert.rejects(a.post('labels/delete', { id }), /no longer exists/);
  await a.post('labels/restore', undo); await a.post('labels/restore', undo); assert.deepEqual((await one(c.id)).labels, [...was, id]); assert.equal((await a.get('labels')).at(-1).count, 2); await assert.rejects(a.post('labels/restore', {}), /can’t be brought back/);
  assert.deepEqual(anew(`const { getChat } = await at('store.mjs'); say(getChat(${JSON.stringify(c.id)}).chat.labels);`), [...was, id]);
  await a.post('labels/delete', { id }); await a.post('labels/set', { id: `room:${room.id}`, labels: room.labels });
});

test('reminders: one for each chat, told once, and your turn until you’ve answered', async () => {
  const { lookAtReminders } = await import('../server/reminders.mjs'), news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  const c = await find('Unit tests for the filter'), row = async () => one(c.id), soon = Date.now() + 60_000, told = () => news.filter((n) => n.title.endsWith(c.title) && n.id.startsWith('remind:'));
  assert.equal(c.status, 'quiet'); assert.equal(c.remind, null); q('UPDATE reminders SET at = at + ?').run(100 * DAY); // those of the sample stay out of this
  for (const [body, why] of [[{ id: c.id }, /Pick a time/], [{ id: c.id, at: 'x' }, /Pick a time/], [{ id: c.id, at: Date.now() - 1 }, /already passed/], [{ id: c.id, at: Date.now() + 9e12 }, /too far away/], [{ id: 'nope', at: soon }, /no longer exists/]]) await assert.rejects(a.post('remind', body), why);
  const { rid } = await a.post('remind', { id: c.id, at: soon, note: ' Add the edge cases ' }); assert.deepEqual((await row()).remind, { rid, at: soon, note: 'Add the edge cases' });
  assert.equal((await a.post('remind', { id: c.id, at: soon + 5 })).rid, rid, 'another time for the same one'); assert.equal((await row()).remind.note, 'Add the edge cases'); assert.equal((await a.get('reminders'))[0].rid, rid, 'the next one first');
  lookAtReminders(soon - 1); assert.equal(told().length, 0); assert.equal((await row()).status, 'quiet');
  const count = (await a.get('chats')).counts.waiting;
  // The Mac slept through it: it comes late, and once.
  lookAtReminders(soon + 5 * DAY); lookAtReminders(soon + 6 * DAY); assert.equal(told().length, 1); assert.deepEqual([told()[0].title, told()[0].body, told()[0].to], ['Reminder: Unit tests for the filter', 'Add the edge cases', `#/chats/${enc(c.id)}`]);
  assert.deepEqual([(await row()).status, (await row()).unread], ['waiting', true]); assert.equal((await a.get('chats')).counts.waiting, count + 1); assert.ok((await all('&status=waiting')).some((x) => x.id === c.id));
  await a.post('chat/read', { id: c.id, on: true }); assert.equal((await row()).status, 'waiting', 'reading it isn’t enough'); await a.post('chat/read', { id: c.id, on: false });
  assert.deepEqual(anew(`const { getChat } = await at('store.mjs'); await at('reminders.mjs'); say(getChat(${JSON.stringify(c.id)}).chat.status);`), 'waiting', 'also after a restart');
  // Done, undone, deleted, undone.
  q('UPDATE reminders SET told_at = ? WHERE id = ?').run(Date.now() - 1, rid);
  const r = await a.post('remind/done', { rid }); assert.equal((await row()).status, 'quiet'); assert.ok(!(await a.get('reminders')).some((x) => x.rid === rid)); await a.post('remind/restore', { row: r }); assert.equal((await row()).status, 'waiting');
  const d = await a.post('remind/delete', { rid }); assert.equal((await row()).remind, null); await assert.rejects(a.post('remind/done', { rid }), /no longer exists/); await a.post('remind/restore', d); assert.equal((await row()).status, 'waiting'); await assert.rejects(a.post('remind/restore', {}), /can’t be brought back/);
  // Marked done, or answered: that settles it.
  await a.post('chat/mark', { id: c.id, done: true }); assert.deepEqual([(await row()).status, (await row()).remind], ['done', null]);
  await a.post('chat/mark', { id: c.id, done: false }); const two = await a.post('remind', { id: c.id, at: Date.now() + 40 }); await until(async () => (await row()).status === 'waiting');
  await a.post('chat/say', { id: c.id, text: 'Add the edge cases, please.' }); assert.ok(!(await a.get('reminders')).some((x) => x.rid === two.rid)); assert.equal((await row()).remind, null); await done(c.id); assert.equal(told().length, 2);
  // One that hasn't come up yet outlives “done”.
  const three = await a.post('remind', { id: c.id, at: soon + DAY }); await a.post('chat/mark', { id: c.id, done: true }); assert.equal((await row()).status, 'done'); assert.equal((await row()).remind.rid, three.rid); lookAtReminders(soon + DAY + 1); assert.equal((await row()).status, 'waiting'); await a.post('remind/delete', { rid: three.rid });
});

test('reminders: answering a chat from elsewhere, or handing it over, settles it, too', async () => {
  const { upsertChat, addMessages, summarize } = await import('../server/store.mjs'), { lookAtReminders } = await import('../server/reminders.mjs'), at = Date.now() - 9 * DAY;
  for (const [n, act] of [['r1', (id) => a.post('chat/say', { id, text: 'I answer now' })], ['r2', (id) => a.post('chat/hand', { id, to: 'gemini', text: 'Your turn' })]]) {
    const id = `claude-export:${n}`; upsertChat({ id, provider: 'claude', source: 'claude-export', nativeId: n, title: `From elsewhere ${n}`, createdAt: at, updatedAt: at }); addMessages(id, [{ mid: 'a', role: 'user', text: 'hi', ts: at }, { mid: 'b', role: 'assistant', text: 'hello', ts: at }]); summarize(id);
    const { rid } = await a.post('remind', { id, at: Date.now() + 50 }), waits = async () => (await one(id)).status === 'waiting'; await new Promise((r) => setTimeout(r, 70)); lookAtReminders(); assert.ok(await waits());
    const to = await act(id); assert.notEqual(to.id, id); await done(to.id); lookAtReminders(); assert.ok(!(await a.get('reminders')).some((x) => x.rid === rid), n); assert.equal(await waits(), false);
  }
});
test('reminders: groups, today, and notices without your words', async () => {
  const { lookAtReminders, dueToday } = await import('../server/reminders.mjs'), news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  const room = (await a.get('rooms')).find((r) => r.title === 'Name ideas for the club newsletter'), at = Date.now() + 5000, { rid } = await a.post('remind', { id: `room:${room.id}`, at, note: 'Ask the advisor' });
  assert.equal((await a.get('rooms')).find((r) => r.id === room.id).remind.rid, rid); const r = (await a.get('reminders')).find((x) => x.rid === rid); assert.deepEqual([r.id, r.kind, r.title, r.hash], [`room:${room.id}`, 'room', room.title, `#/groups/${room.id}`]);
  assert.deepEqual(dueToday(at).filter((x) => x.rid === rid).length, 1); assert.equal(dueToday(at + 5 * DAY).filter((x) => x.rid === rid).length, 1, 'what was left over counts as well'); assert.equal(dueToday(at - 3 * DAY).length, 0); assert.ok(Array.isArray((await a.get('today')).reminders));
  await a.post('settings', { notify: { text: false } }); lookAtReminders(at + 1); await a.post('settings', { notify: { text: true } });
  const n = news.find((x) => x.id === `remind:${rid}`); assert.deepEqual([n.title, n.body, n.to], ['Reminder for a chat', '', `#/groups/${room.id}`]);
  q('UPDATE reminders SET told_at = ? WHERE id = ?').run(Date.now() - 1, rid); await a.post('room/say', { id: room.id, text: '@Claude And a subtitle?' }); assert.ok(!(await a.get('reminders')).some((x) => x.rid === rid), 'writing there settles it'); await a.idle(room.id);
});

test('stars: on, off, back, notes, search, and a copy that outlives the chat', async () => {
  const c = await find('Outline for the methods chapter'), m = (await open(c.id)).messages.at(-1); assert.deepEqual([m.star, m.opinions], [null, []]);
  const { sid } = await a.post('star', { id: c.id, message: m.mid, note: 'For chapter three' }); assert.equal((await a.post('star', { id: c.id, message: m.mid })).sid, sid, 'twice is once');
  const list = await a.get('stars'), s = list[0]; assert.deepEqual([s.sid, s.id, s.message, s.author, s.provider, s.title, s.note, s.text, s.hash], [sid, c.id, m.mid, 'claude', 'claude', c.title, 'For chapter three', m.text, `#/chats/${enc(c.id)}?message=${enc(m.mid)}`]); assert.equal((await open(c.id)).messages.at(-1).star, sid);
  assert.deepEqual((await a.get('stars?search=CHAPTER%20calibration')).map((x) => x.sid), [sid]); assert.deepEqual(await a.get('stars?search=zebra'), []); const thesis = (await a.get('labels')).find((l) => l.name === 'Thesis').id; assert.ok((await a.get(`stars?label=${thesis}`)).some((x) => x.sid === sid)); assert.deepEqual(await a.get('stars?label=nope'), []);
  await a.post('star/note', { sid, note: 'Another note' }); assert.equal((await a.get('stars'))[0].note, 'Another note');
  const row = await a.post('star/off', { sid }); assert.equal((await open(c.id)).messages.at(-1).star, null); await assert.rejects(a.post('star/off', { sid }), /no longer starred/); await a.post('star/restore', { row }); await a.post('star/restore', { row }); assert.equal((await open(c.id)).messages.at(-1).star, sid); assert.equal((await a.get('stars'))[0].note, 'Another note');
  for (const [body, why] of [[{ id: c.id, message: 'nope' }, /message no longer exists/], [{ id: c.id }, /message no longer exists/], [{ id: 'nope', message: 'x' }, /chat no longer exists/], [{}, /chat no longer exists/]]) await assert.rejects(a.post('star', body), why); await assert.rejects(a.post('star/restore', { row: { id: 'x' } }), /can’t be brought back/);
  const { id } = await a.post('rooms', { seats: [SEATS[0]], places: [], text: 'What is a strain gauge?' }), room = await a.idle(id), r = await a.post('star', { id: `room:${id}`, message: room.messages.at(-1).id }); assert.equal((await a.get(`room?id=${id}`)).messages.at(-1).star, r.sid);
  await a.post('room/delete', { id }); const left = (await a.get('stars')).find((x) => x.sid === r.sid); assert.deepEqual([left.gone, left.hash, left.title, left.text], [true, null, room.title, room.messages.at(-1).text]); await a.post('star/off', { sid: r.sid });
});

test('snippets: names you can type, blanks, use, and undo', async () => {
  const { blanksOf } = await import('../server/snippets.mjs');
  assert.deepEqual(blanksOf('Explain {topic} to {who}, and {topic} again.'), ['topic', 'who']); assert.deepEqual(blanksOf('$\\frac{a}{b}$, x_{n} and x^{2}, {}, { a: 1 }, {"a"}, if (x) { return }'), []); assert.deepEqual(blanksOf('Für {die Prüfung}, {주제}'), ['die Prüfung', '주제']);
  const { id, name } = await a.post('snippets', { name: ' /My  lab report! ', text: ' Write about {topic}. ' }); assert.equal(name, 'My-lab-report'); const mine = async () => (await a.get('snippets')).find((s) => s.id === id); assert.deepEqual([(await mine()).text, (await mine()).blanks, (await mine()).uses], ['Write about {topic}.', ['topic'], 0]);
  for (const [body, why] of [[{ name: 'my lab REPORT', text: 'x' }, /already a snippet called/], [{ name: ' ! ', text: 'x' }, /Give the snippet a name/], [{ name: 'y', text: ' ' }, /Write the text/], [{ name: 'y', text: 'x'.repeat(50_001) }, /too long/], [{ id: 'nope', name: 'x', text: 'x' }, /no longer exists/]]) await assert.rejects(a.post('snippets', body), why);
  for (let i = 0; i < 20; i++) await a.post('snippets/used', { id }); assert.equal((await a.get('snippets'))[0].id, id, 'the most used one first'); await a.post('snippets', { id, name: 'report', text: 'New text' }); assert.deepEqual([(await mine()).name, (await mine()).uses, (await mine()).blanks], ['report', 20, []]);
  const row = await a.post('snippets/delete', { id }); assert.equal(await mine(), undefined); const other = await a.post('snippets', { name: 'Report', text: 'Another one' }); await a.post('snippets/restore', { row }); assert.deepEqual([(await mine()).name, (await mine()).uses], ['report-2', 20]); await a.post('snippets/delete', { id }); await a.post('snippets/delete', { id: other.id }); await assert.rejects(a.post('snippets/used', { id }), /no longer exists/); await assert.rejects(a.post('snippets/restore', {}), /can’t be brought back/);
});

test('second opinion: it reads the question and the answer, changes nothing, and shows on the message', async () => {
  await a.post('settings', { may: 'all' });
  const c = await find('Explain the ring buffer'), m = (await open(c.id)).messages.at(-1), n = a.calls().length, setup = (await a.get('state')).setup, news = []; listen((t, d) => { if (t === 'chats' && d.id === c.id) news.push(d); });
  const { room, twice } = await held(async () => {
    const { id } = await a.post('second', { id: c.id, message: m.mid, provider: 'chatgpt' }), again = await a.post('second', { id: c.id, message: m.mid, provider: 'chatgpt' });
    assert.deepEqual((await open(c.id)).messages.at(-1).opinions, [{ room: id, provider: 'chatgpt', state: 'working' }]); return { room: id, twice: again.id };
  });
  assert.equal(twice, room, 'pressed twice'); news.length = 0; const r = await a.idle(room); await until(() => news.length); assert.deepEqual((await open(c.id)).messages.at(-1).opinions, [{ room, provider: 'chatgpt', state: 'ready' }]);
  assert.equal(r.title, 'Second opinion: Explain the ring buffer'); assert.deepEqual(r.about, { id: c.id, message: m.mid, author: 'claude', title: c.title, hash: `#/chats/${enc(c.id)}?message=${enc(m.mid)}` }); assert.deepEqual(r.seats.map((s) => [s.provider, s.role]), [['chatgpt', 'critic']]); assert.match(r.messages.at(-1).text, /Mostly right/);
  const call = a.calls().slice(n).find((x) => x.id === 'chatgpt' && x.prompt.includes('<answer_to_check')); assert.ok(call.prompt.includes('How does the ring buffer work?') && call.prompt.includes(m.text)); assert.match(call.prompt, /Your role: Critic/); assert.match(call.prompt, /what’s wrong or missing, and how sure you are/);
  assert.equal(call.args[call.args.indexOf('-s') + 1], 'read-only', 'it only reads, whatever the AIs may do otherwise'); assert.equal(call.cwd, fs.realpathSync(c.cwd), 'and it can look into the folder of the chat');
  await assert.rejects(a.post('room/apply', { id: room, provider: 'chatgpt' }), /only reads/); assert.deepEqual((await a.get('state')).setup, setup, 'your next group starts with everyone, as before');
  // On an answer in a group, and one that fails.
  const g = (await a.get('rooms')).find((x) => x.title === 'Name ideas for the club newsletter'), last = (await a.get(`room?id=${g.id}`)).messages.findLast((x) => x.author !== 'you'); process.env.ACC_FAKE_FAIL = 'gemini';
  try { const { id } = await a.post('second', { id: `room:${g.id}`, message: last.id, provider: 'gemini' }); await until(async () => (await a.get(`room?id=${id}`)).status === 'idle'); const o = (await a.get(`room?id=${g.id}`)).messages.find((x) => x.id === last.id).opinions; assert.equal(o[0].room, id); assert.ok(['waiting', 'failed'].includes(o[0].state), o[0].state); await a.post('room/delete', { id }); assert.deepEqual((await a.get(`room?id=${g.id}`)).messages.find((x) => x.id === last.id).opinions, []); } finally { delete process.env.ACC_FAKE_FAIL; }
  const you = (await open(c.id)).messages[0].mid; for (const [body, why] of [[{ id: c.id, message: you, provider: 'chatgpt' }, /Pick an answer/], [{ id: c.id, message: 'nope', provider: 'chatgpt' }, /message no longer exists/], [{ id: c.id, message: m.mid, provider: 'nobody' }, /Pick an AI/], [{ id: c.id, message: m.mid }, /Pick an AI/]]) await assert.rejects(a.post('second', body), why);
  assert.deepEqual(anew(`const { opinionsOn } = await at('second.mjs'); say([...opinionsOn(${JSON.stringify(c.id)})]);`), [[m.mid, [{ room, provider: 'chatgpt', state: 'ready' }]]]); await a.post('settings', { may: 'edit' });
});

test('a whole chat as text: names, dates and answers, without steps or addresses of attachments', async () => {
  const c = await find('Rename the calibration constants'), t = await a.get(`chat/text?id=${enc(c.id)}`); assert.equal(t.title, c.title); assert.match(t.text, /^# Rename the calibration constants\n\nClaude · \w+ \d+, \d{4}\n\n\*\*You\*\*, \d+:\d\d [AP]M\n\nRename the calibration/); assert.match(t.text, /\*\*Claude\*\*, \d+:\d\d [AP]M\n\nRenamed 9 constants/); assert.ok(!/Editing|calibration\.h/.test(t.text)); assert.ok(t.words > 20 && t.words < 60, `${t.words}`);
  const g = (await a.get('rooms')).find((r) => r.title.startsWith('The pressure logger')), r = await a.get(`room/text?id=${g.id}`); assert.match(r.text, /Claude, ChatGPT and Gemini · /); assert.match(r.text, /\*\*Claude, final answer\*\*/); assert.ok(!r.text.includes('PASS')); assert.deepEqual(await a.get(`room/text?id=room:${g.id}`), r);
  await assert.rejects(a.get('chat/text?id=nope'), /no longer exists/); await assert.rejects(a.get('chat/text'), /no longer exists/); await assert.rejects(a.get(`room/text?id=${enc(c.id)}`), /group chat no longer exists/);
  // After it was handed over, each answer keeps its writer, and a file is only named.
  const up = await a.raw('POST', '/api/attach', { body: 'a,b\n', headers: { 'x-command-center': '1', 'x-file-name': 'values.csv' } }), { id } = await a.post('chat/hand', { id: c.id, to: 'chatgpt', text: 'Go on, please.' }); await done(id); await a.post('chat/say', { id, text: 'And this?', files: [up.json.path] }); await done(id);
  const h = (await a.get(`chat/text?id=${enc(id)}`)).text; assert.match(h, /Claude and ChatGPT · /); assert.match(h, /\*\*Claude\*\*[^\n]*\n\nRenamed 9/); assert.match(h, /\*\*ChatGPT\*\*/); assert.match(h, /And this\?\n\nAttached: values\.csv\n/); assert.ok(!h.includes('attachments/'));
});

test('tidy up: only quiet chats without any mark, each round can be taken back, and what you bring back stays', async () => {
  const { tidyUp, quietFor } = await import('../server/tidy.mjs'), now = Date.now(); assert.deepEqual(await a.get('tidy'), { days: 0, next: null, last: null }); assert.equal(tidyUp(), 0, 'off until you want it');
  for (const v of [7, '30', null]) await assert.rejects(a.post('settings', { tidy: v }), /Pick one of the times/); await assert.rejects(a.get('tidy?days=5'), /Pick one of the times/);
  const { upsertChat, addMessages, summarize } = await import('../server/store.mjs'), put = (n, days) => { const id = `chatgpt-export:tidy-${n}`, at = now - days * DAY; upsertChat({ id, provider: 'chatgpt', source: 'chatgpt-export', nativeId: `tidy-${n}`, title: `Tidy ${n}`, createdAt: at, updatedAt: at }); addMessages(id, [{ mid: 'a', role: 'user', text: 'x', ts: at }, { mid: 'b', role: 'assistant', text: 'y', ts: at }]); summarize(id); return id; };
  const quiet = put('quiet', 40), two = put('two', 35), fresh = put('fresh', 20), pinned = put('pinned', 40), labelled = put('labelled', 40), starred = put('starred', 40), reminded = put('reminded', 40), limited = put('limited', 40);
  await a.post('chat/mark', { id: pinned, pinned: true }); await a.post('labels/set', { id: labelled, labels: [(await a.get('labels'))[0].id] }); await a.post('star', { id: starred, message: 'b' }); await a.post('remind', { id: reminded, at: now + DAY }); kvSet('again', { [`chat:${limited}`]: { kind: 'chat', id: limited, out: { chatgpt: { at: now + DAY } }, tries: 0, held: false, asked: false, data: {} } });
  const go = quietFor(30, now); assert.ok(go.includes(quiet) && go.includes(two)); for (const id of [fresh, pinned, labelled, starred, reminded, limited]) assert.ok(!go.includes(id), id); assert.equal((await a.get('tidy?days=30')).next.count, go.length, 'you can see it before');
  await a.post('settings', { tidy: 30 }); const t = await a.get('tidy'); assert.deepEqual([t.days, t.next.count, t.last], [30, go.length, null]); assert.ok(t.next.at >= now);
  assert.equal(tidyUp(now), go.length); assert.equal(tidyUp(now + 1), 0); const row = await one(quiet); assert.deepEqual([row.status, row.tidied], ['done', now]); assert.deepEqual((await a.get('tidy')).last, { at: now, count: go.length }); assert.equal((await one(fresh)).status, 'quiet'); assert.equal((await one(fresh)).tidied, null);
  // One of them you brought back yourself, and one has something new.
  await a.post('chat/mark', { id: two, done: false }); assert.ok(!quietFor(30, now).includes(two), 'left alone for another 30 days'); assert.ok(quietFor(30, now + 31 * DAY).includes(two));
  await assert.rejects(a.post('tidy/undo', {}), /which round/); assert.equal((await a.post('tidy/undo', { at: 1 })).count, 0); assert.equal((await a.post('tidy/undo', { at: now })).count, go.length - 1); assert.equal((await one(quiet)).status, 'quiet'); assert.equal((await a.get('tidy')).last, null); assert.equal(tidyUp(now + 2), 0, 'the next round doesn’t take them right away again');
  assert.equal(anew("const { settings } = await at('config.mjs'); say(settings().tidy);"), 30); await a.post('settings', { tidy: 0 }); kvSet('again', {});
});

test('two copies of a chat become one: what you put on the short one moves along', async () => {
  const { upsertChat, addMessages, summarize } = await import('../server/store.mjs'), { join } = await import('../server/twins.mjs'), at = Date.now() - DAY, put = (id, source, mid = '') => { upsertChat({ id, provider: 'claude', source, nativeId: 'n', title: 'Twin', createdAt: at, updatedAt: at }); addMessages(id, [{ mid: `${mid}a`, role: 'user', text: 'x', ts: at }, { mid: `${mid}b`, role: 'assistant', text: 'y', ts: at }]); summarize(id); return id; };
  const live = put('claude-live:twin12', 'claude-live'), full = put('claude-export:twin12', 'claude-export', 'other-'), label = (await a.get('labels'))[0].id;
  await a.post('chat/mark', { id: live, name: 'My name' }); await a.post('labels/set', { id: live, labels: [label] }); await a.post('star', { id: live, message: 'b' }); const { rid } = await a.post('remind', { id: live, at: Date.now() + DAY });
  const { id: page } = await a.post('courses', { name: 'Twins', kind: 'class' }), no = await a.post('courses', { name: 'Not here', kind: 'class', words: ['Twin'] }); await a.post('courses/chat', { id: page, chat: live, how: 'added' }); await a.post('courses/chat', { id: no.id, chat: live, how: 'no' });
  join(live, full); emit('chats'); const here = await a.get(`course?id=${page}`), not = await a.get(`course?id=${no.id}`); assert.deepEqual(here.chats.map((x) => x.id), [full], 'it stays on its page'); assert.deepEqual(not.suggested, [], 'and what doesn’t belong somewhere still doesn’t'); assert.deepEqual(q('SELECT message FROM stars WHERE chat = ?').all(full).map((s) => s.message), ['other-b'], 'the star is on the same answer'); const c = await one(full); assert.deepEqual([c.title, c.labels, c.remind.rid, !!(await open(full)).messages.at(-1).star], ['My name', [label], rid, true]); assert.equal(await one(live), undefined); assert.equal(q('SELECT COUNT(*) n FROM chat_labels WHERE chat_id = ?').get(live).n, 0);
});

test('jump anywhere: the right thing first, and quick with thousands of chats', async () => {
  const kinds = (l) => l.map((x) => x.kind), first = async (s) => (await a.get(`jump?q=${enc(s)}`))[0];
  const { id: fluids } = await a.post('courses', { kind: 'class', name: 'Fluid mechanics', code: 'ME 260', words: 'bernoulli' }), { id: again } = await a.post('saved', { title: 'Weekly plan', text: 'Plan my week', setup: { pick: 'most' } }); assert.deepEqual([await first('fluid'), await first('bernoulli'), await first('weekly')].map((x) => [x?.kind, x?.id]), [['course', fluids], ['course', fluids], ['saved', again]]);
  const start = await a.get('jump?q='); assert.equal(start.length, 8); assert.ok(kinds(start).every((k) => k === 'chat' || k === 'group')); assert.deepEqual(await a.get('jump'), start);
  for (const [s, kind, title] of [['sett', 'page', 'Settings'], ['photo cl', 'chat', 'Photo page for the club'], ['sensor lo', 'project', 'Sensor logger'], ['exam', 'label', 'Exams'], ['check-u', 'snippet', 'check-units'], ['confidence int', 'deck', 'Confidence intervals'], ['newsletter ideas', 'group', 'Name ideas for the club newsletter'], ['ring buffer', 'chat', 'Explain the ring buffer']]) { const x = await first(s); assert.deepEqual([x?.kind, x?.title], [kind, title], s); assert.match(x.hash, /^#\//); }
  const star = (await a.get('jump?q=good%20explanation')).find((x) => x.kind === 'star'); assert.match(star.hash, /^#\/(chats|groups)\/[^?]+\?message=|^#\/chats\/starred$/, 'it opens at the answer'); assert.deepEqual(await a.get('jump?q=qqqzzz'), []); assert.deepEqual(await a.get('jump?q=%25'), []);
  const { tx } = await import('../server/db.mjs'), t0 = Date.now() - 100 * DAY, ins = q("INSERT INTO chats (id, provider, source, native_id, title, first_text, updated_at, created_at, message_count, turn) VALUES (?, 'chatgpt', 'chatgpt-export', ?, ?, ?, ?, ?, 4, 'waiting')");
  tx(() => { for (let i = 0; i < 5000; i++) { const t = `${['Pump', 'Überdruck in valve', '센서 보정', 'A repump', 'Strain gauge', 'Heat exchanger'][i % 6]} question ${i}`; ins.run(`chatgpt-export:jump-${i}`, `jump-${i}`, t, `${t}: how does it work?`, t0 - i * 60_000, t0 - i * 60_000); } });
  const pump = await a.get('jump?q=pump'); assert.equal(pump.length, 30); assert.deepEqual(pump.slice(0, 3).map((x) => x.title), ['Pump question 0', 'Pump question 6', 'Pump question 12'], 'recent before old, and the start of a word before its middle'); assert.equal(await first('uberdruck 4998'), undefined); assert.equal((await first('uberdruck 4993')).title, 'Überdruck in valve question 4993'); assert.match((await first('센서')).title, /^센서/);
  await a.post('chat/mark', { id: 'chatgpt-export:jump-4000', name: 'Kolibri' }); assert.equal((await first('kolib')).id, 'chatgpt-export:jump-4000'); assert.equal((await first('gauge question 4000')).title, 'Kolibri', 'also by its original name');
  const { jump } = await import('../server/jump.mjs'), time = (s) => { const n = Array.from({ length: 9 }, () => { const t = performance.now(); jump(s); return performance.now() - t; }).sort((x, y) => x - y); return n[4]; };
  for (const s of ['', 'p', 'pump', 'heat exchanger 4', 'uberdruck', 'qqqzzz', 'question']) { const ms = time(s); assert.ok(ms < 30 * SLOW, `“${s}” took ${ms.toFixed(1)} ms`); }
  tx(() => q("DELETE FROM chats WHERE id LIKE 'chatgpt-export:jump-%'").run());
});
