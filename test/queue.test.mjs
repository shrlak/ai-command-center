// The queue: one after the other, at its hours, past limits and through a restart.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { SEATS, app, held, put, until } from './helper.mjs';

process.env.ACC_PACE = '0.02';
process.env.ACC_FAKE_TALK = '1';
const a = await app(), HOUR = 3_600_000, ALL = ['claude', 'chatgpt', 'gemini', 'grok'];
const again = await import('../server/again.mjs'), queue = await import('../server/queue.mjs'), rooms = await import('../server/rooms.mjs'), { startSaved } = await import('../server/saved.mjs'), { checkProvider } = await import('../server/limits.mjs'), { q, kvSet } = await import('../server/db.mjs'), { listen } = await import('../server/events.mjs');
const news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
queue.startQueue(); startSaved();
const now = () => a.get('queue'), item = async (id) => (await now()).items.find((x) => x.id === id), settled = (id, state = 'done') => until(async () => { const x = await item(id); return x?.state === state && x; });
const line = async (text, more = {}) => (await a.post('queue', { text, pick: 'most', ...more })).id, quiet = () => a.post('queue/plan', { paused: true, from: '', to: '' });
const world = async (w = {}) => { put(process.env.ACC_FAKE_WORLD, w); await Promise.all(ALL.map((p) => checkProvider(p, { full: false, now: true }))); };
/** What's still under way from the test before is ended, and the queue starts empty. */
beforeEach(async () => { for (const x of (await now()).items) await a.post('queue/remove', { id: x.id }); for (const w of again.waiting()) again.cancel(w.kind, w.id); await a.post('settings', { autoContinue: true, may: 'edit', keep: { claude: 0, chatgpt: 0, gemini: 0, grok: 0 } }); await a.post('queue/plan', { paused: false, from: '', to: '' }); kvSet('queue:told', { at: Date.now(), ids: [] }); await world(); news.length = 0; });
const hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** Another process on the same data, as after opening the app again. */
const reopened = (code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `await import('${new URL('./helper.mjs', import.meta.url)}'); const queue = await import('${new URL('../server/queue.mjs', import.meta.url)}'), rooms = await import('${new URL('../server/rooms.mjs', import.meta.url)}'), { q } = await import('${new URL('../server/db.mjs', import.meta.url)}'); const wait = async (fn) => { for (let i = 0; i < 1200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('waited'); }; ${code}; process.exit(0);`], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));

test('empty, and what can’t be queued', async () => {
  assert.deepEqual(await now(), { plan: { paused: false, from: '', to: '', now: false }, state: 'empty', at: null, items: [] });
  assert.equal((await a.get('live')).awake, null);
  await assert.rejects(line('  '), /Describe the work/); await assert.rejects(a.post('queue', { text: 'x' }), /Pick at least one AI/); await assert.rejects(a.post('queue', { text: 'x', seats: [{ provider: 'nobody' }] }), /Pick at least one AI/);
  await assert.rejects(line('x', { places: [{ kind: 'folder', path: 'notes' }] }), /Pick a folder/); await assert.rejects(line('x', { files: ['/etc/passwd'] }), /no longer there/);
  await assert.rejects(a.post('queue/plan', { from: '23:00', to: '' }), /start and an end/); await assert.rejects(a.post('queue/plan', { from: '25:00', to: '07:00' }), /start and an end/); await assert.rejects(a.post('queue/plan', { from: '07:00', to: '07:00' }), /another time/);
  for (const what of ['move', 'edit', 'remove', 'retry', 'stop']) await assert.rejects(a.post(`queue/${what}`, { id: 'gone' }), /isn’t in the queue any more/);
  await assert.rejects(a.post('queue/now'), /Nothing is waiting/); await assert.rejects(a.post('queue/restore', { item: null }), /nothing to put back/); await assert.rejects(a.post('queue/restore', {}), /nothing to put back/);
  assert.equal((await now()).state, 'empty');
});

test('one after the other, in its order, with one notice at the end', async () => {
  await quiet(); const n = a.calls().length, ids = [await line('First question about bearings'), await line('Second question about seals', { seats: SEATS, pick: undefined, lead: 'gemini' }), await line('A third one, but first', { first: true })];
  let s = await now(); assert.equal(s.state, 'paused'); assert.deepEqual(s.items.map((x) => x.id), [ids[2], ids[0], ids[1]]);
  assert.deepEqual(Object.keys(s.items[0]).filter((k) => !['at', 'busy', 'files'].includes(k)), ['id', 'title', 'text', 'setup', 'state', 'provider', 'room', 'error', 'startedAt', 'finishedAt']);
  assert.deepEqual([s.items[0].setup.pick, s.items[0].setup.places, s.items[2].setup.lead, s.items[2].setup.seats.length], ['most', [], 'gemini', 3]);
  await held(async () => {
    await a.post('queue/plan', { paused: false }); const first = await settled(ids[2], 'running'); assert.ok(first.room && first.startedAt); assert.ok(ALL.includes(first.provider));
    s = await now(); assert.equal(s.state, 'working'); assert.deepEqual(s.items.map((x) => x.state), ['running', 'waiting', 'waiting']); assert.equal((await a.get('live')).awake, 'now'); assert.ok(queue.busy());
    await assert.rejects(a.post('queue/edit', { id: ids[2], text: 'x' }), /already started/); await assert.rejects(a.post('queue/move', { id: ids[2], to: 1 }), /hasn’t started/); await assert.rejects(a.post('queue/retry', { id: ids[2] }), /hasn’t ended/);
  });
  const all = await Promise.all(ids.map((id) => settled(id))); await until(() => news.some((x) => x.id === 'queue'));
  assert.ok(all[2].finishedAt <= all[0].startedAt && all[0].finishedAt <= all[1].startedAt, 'never two at once');
  assert.deepEqual(a.calls().slice(n).filter((c) => c.prompt?.includes('group chat')).map((c) => /A third one/.test(c.prompt) ? 3 : /First/.test(c.prompt) ? 1 : 2).filter((x, i, l) => x !== l[i - 1]), [3, 1, 2]);
  await new Promise((r) => setTimeout(r, 300)); assert.equal(news.length, 1, JSON.stringify(news)); assert.deepEqual([news[0].title, news[0].body, news[0].to], ['Your queue is done', '3 done', '#/groups/queue']);
  s = await now(); assert.equal(s.state, 'done'); assert.equal(s.items[0].id, ids[1], 'the newest first'); assert.equal((await a.get('live')).awake, null);
  const { queue: t } = await a.get('today'); assert.ok(t.done >= 3); assert.deepEqual(t.items[0], { title: 'Second question about seals', room: all[1].room, state: 'done' });
  assert.equal(rooms.getRoom(all[1].room).messages.at(-1).stage, 'final'); assert.equal(rooms.getRoom(all[1].room).messages.at(-1).author, 'gemini');
  // A message of yours there later is an ordinary one again.
  await a.post('room/say', { id: all[0].room, text: 'And in steel?' }); await a.idle(all[0].room); assert.ok(news.some((x) => x.id === `group:${all[0].room}`)); assert.equal((await item(ids[0])).state, 'done');
  const { items } = await a.post('queue/clear'); assert.equal(items.length, 3); assert.equal((await now()).state, 'empty'); assert.ok(rooms.getRoom(all[0].room), 'the groups stay');
  await a.post('queue/restore', { item: items[0] }); assert.equal((await now()).items[0].state, 'done');
});

test('moving, changing, taking out and putting back', async () => {
  await quiet(); const [one, two, three] = [await line('One'), await line('Two'), await line('Three', { title: 'My third' })], order = async () => (await now()).items.map((x) => x.title);
  await a.post('queue/move', { id: three, to: 0 }); assert.deepEqual(await order(), ['My third', 'One', 'Two']); await a.post('queue/move', { id: three, to: 99 }); assert.deepEqual(await order(), ['One', 'Two', 'My third']); await assert.rejects(a.post('queue/move', { id: one, to: 'x' }), /Say where/);
  await a.post('queue/edit', { id: one, text: 'One and a half' }); await a.post('queue/edit', { id: three, text: 'Another text' }); assert.deepEqual(await order(), ['One and a half', 'Two', 'My third']); await assert.rejects(a.post('queue/edit', { id: one, text: ' ' }), /Describe the work/);
  await a.post('queue/edit', { id: two, seats: [SEATS[1]] }); let x = await item(two); assert.deepEqual([x.setup.pick, x.setup.lead, x.text], [undefined, 'chatgpt', 'Two']); await a.post('queue/edit', { id: two, pick: 'most' }); x = await item(two); assert.deepEqual([x.setup.pick, x.setup.seats], ['most', undefined]);
  await a.post('queue/edit', { id: two, places: [{ kind: 'folder', path: a.dir }] }); assert.equal((await item(two)).setup.places[0].path, a.dir); assert.equal((await item(two)).setup.pick, 'most');
  const out = await a.post('queue/remove', { id: two }); assert.deepEqual(await order(), ['One and a half', 'My third']); assert.equal((await a.post('queue/restore', { item: out })).id, two); assert.deepEqual(await order(), ['One and a half', 'Two', 'My third'], 'back at its place'); await a.post('queue/restore', { item: out }); assert.equal((await now()).items.length, 3, 'only once');
  assert.deepEqual((await item(two)).setup, out.setup);
});

test('its hours: at night, from now on if you say so, and paused', async () => {
  const at = (s) => new Date(s).getTime(), opens = (from, to, t) => new Date(queue.opensAt({ from, to }, at(t))).toString().slice(0, 21), T = (t) => new Date(at(t)).toString().slice(0, 21);
  assert.equal(opens('23:00', '07:30', '2026-12-28T22:59'), T('2026-12-28T23:00')); assert.equal(opens('23:00', '07:30', '2026-12-28T23:00'), T('2026-12-28T23:00')); assert.equal(opens('23:00', '07:30', '2026-12-29T07:29'), T('2026-12-29T07:29')); assert.equal(opens('23:00', '07:30', '2026-12-29T07:30'), T('2026-12-29T23:00'));
  assert.equal(opens('09:00', '12:00', '2026-12-28T12:00'), T('2026-12-29T09:00')); assert.equal(opens('09:00', '12:00', '2026-12-28T08:00'), T('2026-12-28T09:00')); assert.equal(opens('', '', '2026-12-28T08:00'), T('2026-12-28T08:00'));
  const t = Date.now(); await a.post('queue/plan', { from: hm(t + 2 * HOUR), to: hm(t + 5 * HOUR) }); const id = await line('Later tonight'), two = await line('This one, too');
  await new Promise((r) => setTimeout(r, 300)); let s = await now(); assert.equal(s.state, 'early'); assert.ok(Math.abs(s.at - t - 2 * HOUR) < 61_000); assert.equal((await item(id)).state, 'waiting'); assert.equal(queue.busy(), false); assert.equal(queue.busy(s.at - 30_000), true, 'within a minute'); assert.equal((await a.get('live')).awake, 'soon'); assert.equal(queue.awake(s.at - 13 * HOUR), null, 'not a whole day long');
  await a.post('queue/now'); assert.equal((await now()).plan.now, true); await settled(id); await settled(two); await until(async () => !(await now()).plan.now); assert.equal((await now()).plan.from, hm(t + 2 * HOUR), 'the hours stay');
  const three = await line('And one more'); await new Promise((r) => setTimeout(r, 200)); assert.equal((await item(three)).state, 'waiting'); assert.equal((await now()).state, 'early');
  // Its hours end while one is at work: that one finishes, the next one waits, and you're told.
  news.length = 0; await a.post('queue/plan', { from: hm(t - HOUR), to: hm(t + HOUR) }); const four = await line('Number four');
  await held(async () => { await settled(three, 'running'); await a.post('queue/plan', { from: hm(t + 2 * HOUR), to: hm(t + 5 * HOUR) }); }); await settled(three); await until(() => news.length); assert.equal((await item(four)).state, 'waiting'); assert.deepEqual([news[0].title, news[0].body], ['Your queue has stopped for now', '1 done, 1 still waiting']);
  await a.post('queue/plan', { paused: true }); assert.equal((await now()).state, 'paused'); await a.post('queue/now'); assert.equal((await now()).plan.paused, false); await settled(four);
});

test('the AI runs out: the same group goes on with another one, without a word in your name', async () => {
  const back = Date.now() + HOUR, best = (await import('../server/most.mjs')).most(); await quiet(); const id = await line('Compare two bearings');
  // The numbers still say there's something left. Only the answer says no.
  process.env.ACC_FAKE_FAIL = best; await a.post('queue/plan', { paused: false }); let x;
  try { x = await settled(id); } finally { delete process.env.ACC_FAKE_FAIL; }
  assert.notEqual(x.provider, best); const r = rooms.getRoom(x.room); assert.deepEqual(r.messages.map((m) => `${m.author}:${m.status}`), ['you:done', `${x.provider}:done`]); assert.deepEqual([r.seats.map((s) => s.provider), r.lead, r.again], [[x.provider], x.provider, null]);
  // Everybody is out: it waits, and goes on after the first reset.
  await world(Object.fromEntries(ALL.map((p) => [p, { out: p === 'gemini' ? back : back + HOUR }]))); const two = await line('Then the seals'); await new Promise((f) => setTimeout(f, 300));
  let s = await now(); assert.equal(s.state, 'limit'); assert.ok(Math.abs(s.at - back) < 61_000); assert.equal((await item(two)).state, 'waiting'); assert.equal((await a.get('live')).awake, 'soon', 'the reset is only hours away');
  await world(); assert.equal((await settled(two)).error, null);
});

test('a reset that’s far away: you’re told what’s done, and that the rest waits', async () => {
  const back = Date.now() + 30 * HOUR; await world({ claude: { out: back } }); await quiet(); await line('Only for Claude', { pick: '', seats: [SEATS[0]] }); const two = await line('For ChatGPT', { pick: '', seats: [SEATS[1]] }); await a.post('queue/plan', { paused: false });
  await settled(two); await until(() => news.length); assert.deepEqual([news[0].title, news[0].body], ['Your queue has stopped for now', '1 done, 1 still waiting']); await new Promise((r) => setTimeout(r, 300)); assert.equal(news.length, 1);
});

test('the only AI with something left stops in the middle: it waits for the reset, unless another one is back first', async () => {
  const out = Date.now() + 5 * HOUR, others = Object.fromEntries(ALL.filter((p) => p !== 'claude').map((p) => [p, { out }]));
  await world(others); process.env.ACC_FAKE_FAIL = 'claude'; let id, x;
  try { id = await line('Draw the free body diagram'); x = await settled(id, 'limit'); } finally { delete process.env.ACC_FAKE_FAIL; }
  assert.equal(x.provider, 'claude'); assert.ok(x.at > Date.now()); assert.equal((await now()).state, 'limit'); await new Promise((r) => setTimeout(r, 200)); assert.equal((await item(id)).state, 'limit'); assert.equal(news.length, 0);
  await world({ ...others, chatgpt: {} }); x = await settled(id); assert.equal(x.provider, 'chatgpt'); assert.equal(rooms.getRoom(x.room).messages.filter((m) => m.author === 'you').length, 1);
});

test('fixed AIs: the next one goes first, a group waits for the reset, and nobody works in its folder meanwhile', async () => {
  const back = Date.now() + HOUR, dir = path.join(a.dir, 'projects', 'notes'), at = (p) => [{ kind: 'folder', path: p }]; await world({ claude: { out: back } }); await quiet();
  const claude = await line('Only for Claude', { pick: '', seats: [SEATS[0]] }), other = await line('For ChatGPT', { pick: '', seats: [SEATS[1]] }); await a.post('queue/plan', { paused: false });
  await settled(other); let s = await now(); assert.deepEqual([s.items.find((x) => x.id === claude).state, s.state], ['waiting', 'limit']); assert.ok(Math.abs(s.at - back) < 61_000); await world(); await settled(claude);
  // A plan that runs out during the work.
  await quiet(); process.env.ACC_FAKE_FAIL = 'gemini'; let group, same, inside, free;
  try {
    group = await line('Tidy the notes', { pick: '', seats: SEATS, places: at(dir) }); same = await line('Also tidy the notes', { places: at(dir) }); inside = await line('One folder up', { places: at(path.dirname(dir)) }); free = await line('Somewhere else', { pick: '', seats: [SEATS[0]], places: at(path.join(a.dir, 'projects', 'csv-tools')) });
    await a.post('queue/plan', { paused: false }); await settled(group, 'limit'); await settled(free);
  } finally { delete process.env.ACC_FAKE_FAIL; }
  await new Promise((r) => setTimeout(r, 200)); assert.deepEqual([(await item(same)).state, (await item(inside)).state], ['waiting', 'waiting']); assert.equal((await now()).state, 'limit'); assert.ok(rooms.getRoom((await item(group)).room).again);
  await again.look(Date.now() + 26 * HOUR); await settled(group); await settled(same); await settled(inside); assert.equal(rooms.getRoom((await item(group)).room).again, null);
});

test('your share stays with you', async () => {
  await a.post('settings', { keep: { claude: 90, chatgpt: 90, gemini: 90, grok: 90 } }); const id = await line('Not with my share'); await new Promise((r) => setTimeout(r, 200)); assert.deepEqual([(await item(id)).state, (await now()).state], ['waiting', 'limit']);
  await a.post('settings', { keep: { grok: 5 } }); assert.equal((await settled(id)).provider, 'grok');
});

test('with “Continue by itself” off, a group at its limit needs you, and the rest goes on', async () => {
  await a.post('settings', { autoContinue: false }); await quiet(); process.env.ACC_FAKE_FAIL = 'claude'; let id;
  try { id = await line('Only Claude', { pick: '', seats: [SEATS[0]] }); const two = await line('ChatGPT', { pick: '', seats: [SEATS[1]] }); await a.post('queue/plan', { paused: false }); await settled(id, 'limit'); await settled(two); } finally { delete process.env.ACC_FAKE_FAIL; }
  assert.match((await item(id)).error, /waits for you/); const n = await until(() => news.find((x) => x.id === 'queue')); assert.equal(n.body, '1 done, 1 needs you'); await new Promise((r) => setTimeout(r, 300)); assert.equal(news.length, 1, 'told once');
  await a.post('again/now', { kind: 'room', id: (await item(id)).room }); assert.equal((await settled(id)).error, null);
});

const CUT = 'API Error: Connection error.', away = (who) => world(Object.fromEntries(who.map((p) => [p, { says: CUT }])));
test('the network is gone for a while: nothing is used up or lost, and all of it goes on afterwards', async () => {
  await quiet(); const ids = [await line('One about pumps'), await line('Two about valves'), await line('Three about hoses'), await line('Four, for Claude', { pick: undefined, seats: [SEATS[0]] })]; process.env.ACC_FAKE_FAIL = ALL.join();
  await away(ALL); const before = a.calls().length; await a.post('queue/plan', { paused: false });
  await until(async () => { const s = await now(); return s.state === 'limit' && s.busy && s; }); await new Promise((r) => setTimeout(r, 400));
  const s = await now(), states = s.items.map((x) => x.state); assert.ok(!states.includes('failed') && !states.includes('stopped'), states.join()); assert.ok(states.includes('waiting'), 'nobody runs into it once all of them have'); assert.ok(a.calls().length - before <= 8, `${a.calls().length - before} tries`);
  const w = s.items.find((x) => x.state === 'limit'); assert.equal(w.busy, true); assert.equal(w.error, null); assert.ok(w.at > Date.now() + 3 * 60_000 && w.at < Date.now() + 6 * 60_000); assert.equal(news.filter((n) => n.id === 'queue').length, 0, 'no notice about something that goes on by itself');
  // It’s back.
  delete process.env.ACC_FAKE_FAIL; await world(); await again.look(Date.now() + 7 * 60_000); await queue.look(Date.now() + 7 * 60_000); for (const id of ids) await until(async () => { const x = await item(id); if (x.state !== 'done') { await again.look(Date.now() + 7 * 60_000); await queue.look(Date.now() + 7 * 60_000); } return x.state === 'done'; }, 20_000);
});
test('only one AI can’t be reached: the others do the work', async () => {
  await quiet(); process.env.ACC_FAKE_FAIL = 'claude'; await world({ claude: { says: CUT } });
  const mine = await line('For Claude alone', { pick: undefined, seats: [SEATS[0]] }), next = await line('For Claude alone, too', { pick: undefined, seats: [SEATS[0]] }), other = await line('For anyone'); await a.post('queue/plan', { paused: false });
  assert.notEqual((await settled(other)).provider, 'claude'); assert.equal((await item(mine)).state, 'limit'); assert.equal((await item(next)).state, 'waiting', 'it doesn’t try again what has just failed'); delete process.env.ACC_FAKE_FAIL; await world();
});
test('failed, once more, stopped, and a group that’s gone', async () => {
  process.env.ACC_FAKE_FAIL = 'claude'; put(process.env.ACC_FAKE_WORLD, { claude: { says: 'API Error: 500 Internal server error.' } }); let id;
  try { id = await line('This goes wrong', { pick: '', seats: [SEATS[0]] }); const x = await settled(id, 'failed'); assert.match(x.error, /500/); } finally { delete process.env.ACC_FAKE_FAIL; }
  const n = await until(() => news.find((x) => x.id === 'queue')); assert.equal(n.body, '1 needs you'); assert.equal((await a.get('today')).queue.items[0].state, 'failed');
  await world(); const was = (await item(id)).room; await a.post('queue/retry', { id }); assert.notEqual((await settled(id)).room, was); await assert.rejects(a.post('queue/retry', { id }), /already done/); await assert.rejects(a.post('queue/stop', { id }), /isn’t running/);
  await held(async () => {
    const two = await line('Stopped in the queue'), x = await settled(two, 'running'); await a.post('queue/stop', { id: two }); assert.equal((await item(two)).state, 'stopped'); await a.idle(x.room);
    const three = await line('Stopped in its group'); await a.post('room/stop', { id: (await settled(three, 'running')).room }); await settled(three, 'stopped');
    const four = await line('Deleted'); await a.post('room/delete', { id: (await settled(four, 'running')).room }); const gone = await settled(four, 'stopped'); assert.equal(gone.room, null); assert.match(gone.error, /deleted/);
    const five = await line('Taken out'), y = await settled(five, 'running'), out = await a.post('queue/remove', { id: five }); assert.equal(out.state, 'stopped'); assert.equal(await item(five), undefined); assert.equal((await a.idle(y.room)).status, 'idle');
  });
});

test('no AI is ready: it stays in the queue and says so', async () => {
  process.env.ACC_FAKE_SIGNED_OUT = ALL.join(','); await Promise.all(ALL.map((p) => checkProvider(p, { now: true })));
  try { const id = await line('Nobody there'); await until(async () => (await item(id)).error); assert.match((await item(id)).error, /No AI is ready/); assert.equal((await now()).state, 'limit'); await until(() => news.some((x) => /1 needs you/.test(x.body))); } finally { delete process.env.ACC_FAKE_SIGNED_OUT; }
  await Promise.all(ALL.map((p) => checkProvider(p, { now: true }))); const x = (await now()).items[0]; await settled(x.id); assert.equal((await item(x.id)).error, null);
});

test('closed in the middle: started again once, in the same group, and never twice', async () => {
  await quiet(); const id = await line('Closed in the middle', { pick: '', seats: SEATS, lead: 'claude' }), late = await line('And this one after it');
  // As the database looks when the app is closed while they write: one has answered, one hasn't finished.
  const room = 'cut-off-room', t = Date.now(), s = JSON.stringify((await item(id)).setup.seats); q("INSERT INTO rooms (id, title, places, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, 'Closed in the middle', '[]', ?, 0, 'claude', '[]', 'running', ?, ?)").run(room, s, t, t);
  for (const [author, stage, text, status] of [['you', null, 'Closed in the middle', 'done'], ['claude', 'opening', 'My first thought.', 'done'], ['chatgpt', 'opening', '', 'writing']]) q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, created_at, finished_at) VALUES (?, ?, 'message', ?, ?, ?, ?, ?)").run(room, author, stage, text, status, t, status === 'done' ? t : null);
  const cut = (tries) => q("UPDATE queue SET state = 'running', room = ?, started_at = ?, tries = ? WHERE id = ?").run(room, t, tries, id); cut(0);
  const x = reopened(`queue.startQueue(); await wait(() => queue.queueNow().items.find((i) => i.id === '${id}').state === 'done'); queue.setPlan({ paused: false }); await wait(() => queue.queueNow().items.every((i) => i.state === 'done')); console.log(JSON.stringify({ item: queue.queueNow().items.find((i) => i.id === '${id}'), room: rooms.getRoom('${room}'), tries: q('SELECT tries FROM queue WHERE id = ?').get('${id}').tries, state: queue.queueNow().state }))`);
  assert.equal(x.item.room, room); assert.equal(x.tries, 1); assert.equal(x.state, 'done'); const m = x.room.messages.map((y) => `${y.author}:${y.stage}:${y.status}`); assert.equal(m.filter((y) => y.startsWith('you')).length, 1); assert.equal(m[1], 'claude:opening:done'); assert.equal(m.at(-1), 'claude:final:done'); assert.ok(!m.some((y) => /stopped|writing/.test(y))); assert.equal((await item(late)).state, 'done');
  // The second time it's over.
  q("DELETE FROM room_messages WHERE room_id = ? AND stage = 'final'").run(room); q("INSERT INTO room_messages (room_id, author, kind, stage, status, created_at) VALUES (?, 'claude', 'final', 'final', 'writing', ?)").run(room, t); cut(1);
  assert.match(reopened(`queue.startQueue(); await wait(() => queue.queueNow().items.find((i) => i.id === '${id}').state === 'failed'); console.log(JSON.stringify(queue.queueNow().items.find((i) => i.id === '${id}')))`).error, /closed twice/);
  // One that was finished just before the app was closed is simply done.
  q("UPDATE room_messages SET status = 'done', text = 'Ready.', finished_at = ? WHERE room_id = ? AND stage = 'final'").run(t, room); cut(1); assert.equal(reopened(`queue.startQueue(); await wait(() => queue.queueNow().items.find((i) => i.id === '${id}').state !== 'running'); console.log(JSON.stringify(queue.queueNow().items.find((i) => i.id === '${id}')))`).state, 'done');
});

test('answers side by side go on after a restart with only what’s missing', async () => {
  const room = 'side-by-side', t = Date.now(); q("INSERT INTO rooms (id, title, places, seats, rounds, lead, context_chats, status, mode, created_at, updated_at) VALUES (?, 'x', '[]', ?, 0, 'claude', '[]', 'idle', 'compare', ?, ?)").run(room, JSON.stringify(SEATS.map((s) => ({ ...s, instructions: '' }))), t, t);
  for (const [author, stage, text, status] of [['you', null, 'Side by side', 'done'], ['claude', 'compare', 'Mine.', 'done'], ['chatgpt', 'compare', '', 'stopped']]) q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, created_at, finished_at) VALUES (?, ?, 'message', ?, ?, ?, ?, ?)").run(room, author, stage, text, status, t, t);
  assert.equal(rooms.outcome(room).state, 'stopped'); assert.ok(rooms.resume(room)); const r = await a.idle(room); assert.deepEqual(r.messages.map((m) => `${m.author}:${m.status}`).sort(), ['chatgpt:done', 'claude:done', 'gemini:done', 'you:done']); assert.equal(rooms.outcome(room).state, 'done'); assert.match(rooms.outcome(room).answer, /## Claude\n\nMine\./); assert.equal(rooms.outcome('gone'), null);
});
