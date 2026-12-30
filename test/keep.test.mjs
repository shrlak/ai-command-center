// The AI with the most left, and the share of each limit that work starting by itself leaves for you.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { SEATS, app, put } from './helper.mjs';

const a = await app(), HOUR = 3_600_000, ALL = ['claude', 'chatgpt', 'gemini', 'grok'];
const { most, seated, waitFor } = await import('../server/most.mjs'), { checkProvider } = await import('../server/limits.mjs'), { recordLimits } = await import('../server/limit-store.mjs'), { q } = await import('../server/db.mjs');
const { listSchedule, lookAtSchedule } = await import('../server/schedule.mjs'), { listen } = await import('../server/events.mjs');
/** How much of each plan is used: { claude: [5 hours, week] }. Grok only has a week. */
const used = async (list, more = {}) => { put(process.env.ACC_FAKE_WORLD, Object.fromEntries(ALL.map((id) => { const [short, week] = list[id] || [90, 50]; return [id, { short, week: id === 'grok' && !list[id] ? 90 : week, ...more[id] }]; }))); await Promise.all(ALL.map((p) => checkProvider(p, { full: false, now: true }))); };
const keep = (k) => a.post('settings', { keep: { claude: 0, chatgpt: 0, gemini: 0, grok: 0, ...k } });
beforeEach(() => keep({}));

test('the AI with the most left: the short limit counts, unless the week is nearly used up', async () => {
  assert.equal(most(), null, 'nobody has been asked yet');
  assert.ok(waitFor({ pick: 'most' }).unsure);
  await used({ claude: [20, 40], chatgpt: [10, 95], gemini: [30, 10] }); assert.equal(most(), 'claude');
  await used({ claude: [80, 40], chatgpt: [60, 20], gemini: [70, 10] }); assert.equal(most(), 'chatgpt');
  assert.equal(most({ not: ['chatgpt'] }), 'gemini');
  await used({ claude: [100, 40], chatgpt: [100, 20], gemini: [100, 10], grok: [0, 100] }); assert.equal(most(), null); assert.throws(() => seated({ pick: 'most' }), /None of your AIs has anything left/);
  const at = waitFor({ pick: 'most' }).at; assert.ok(at > Date.now() && at < Date.now() + 60 * HOUR, 'the next reset');
  // A limit whose reset has passed, or that nobody knows, says nothing about now.
  recordLimits('gemini', [{ key: '5h', label: '5-hour', used: 100, resetsAt: Date.now() - 1000 }], 'test', Date.now() + 5, { replace: true }); assert.equal(most(), 'gemini');
  q("DELETE FROM limits WHERE provider = 'chatgpt'").run(); assert.equal(most({ not: ['gemini'] }), 'chatgpt'); await used({}); q("DELETE FROM limits WHERE provider = 'chatgpt'").run(); assert.equal(most(), 'claude', 'one that doesn’t tell comes last');
  // The limits of single models, and what you pay on top, don't hold anything back.
  await used({ claude: [10, 10] }); recordLimits('claude', [{ key: 'seven_day_opus', label: 'Weekly, Opus', used: 100, resetsAt: Date.now() + HOUR }, { key: 'overage', label: 'Extra usage', used: 100, resetsAt: Date.now() + HOUR }, { key: 'other:x', label: 'Extra', used: 100, resetsAt: Date.now() + HOUR }], 'test'); assert.equal(most(), 'claude');
});

test('whoever isn’t signed in with a plan is never picked', async () => {
  await used({ claude: [1, 1], chatgpt: [20, 20] }); process.env.ACC_FAKE_SIGNED_OUT = 'claude';
  try {
    await checkProvider('claude', { now: true }); assert.equal((await a.get('state')).providers.claude.status.state, 'signed-out');
    assert.equal(most(), 'chatgpt');
  } finally { delete process.env.ACC_FAKE_SIGNED_OUT; await checkProvider('claude', { now: true }); }
});

test('your share: on every limit, in the settings, and only for what starts by itself', async () => {
  await used({ claude: [50, 70], chatgpt: [40, 40] }); await keep({ claude: 40, chatgpt: 10 });
  assert.deepEqual((await a.get('state')).settings.keep, { claude: 40, chatgpt: 10, gemini: 0, grok: 0 });
  const claude = { seats: [SEATS[0]] }, both = { seats: [SEATS[0], SEATS[1]] };
  assert.ok(waitFor(claude).at > Date.now() + 24 * HOUR, 'the week is below it, the 5 hours aren’t'); assert.ok(waitFor(both)); assert.equal(waitFor({ seats: [SEATS[1]] }), null);
  assert.ok(waitFor({ seats: [{ provider: 'duet' }] }), 'Duet uses the plan of Claude');
  await keep({ claude: 29 }); assert.equal(waitFor(claude), null); await keep({ claude: 30 }); assert.ok(waitFor(claude), 'exactly at the share is not more than it');
  await a.post('settings', { keep: { gemini: 90 } }); assert.deepEqual((await a.get('state')).settings.keep, { claude: 30, chatgpt: 0, gemini: 90, grok: 0 }, 'the others stay');
  for (const bad of [{ claude: 91 }, { claude: -1 }, { claude: 1.5 }, { claude: '20' }]) await assert.rejects(a.post('settings', { keep: bad }), /between 0 and 90 percent/); await assert.rejects(a.post('settings', { keep: null }), /how much to keep/);
  // What you start yourself may use it.
  await keep({ claude: 90, chatgpt: 90, gemini: 90, grok: 90 }); assert.equal(most(), null); assert.equal(most({ keep: false }), 'chatgpt');
  const { id } = await a.post('rooms', { pick: 'most', places: [], text: 'Which bearing fits a 20 mm shaft?' }), r = await a.idle(id); assert.deepEqual([r.seats.length, r.lead, r.seats[0].roleName, r.messages.at(-1).author], [1, 'chatgpt', 'Assistant', 'chatgpt']); assert.equal((await a.get('state')).setup.seats.length, 3, 'the next group is laid out as before');
});

test('scheduled work waits until there’s enough, up to 12 hours, and then counts as missed', async () => {
  const news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  await used({ claude: [50, 20], chatgpt: [30, 20] }); await keep({ claude: 60 });
  const { id } = await a.post('schedule', { seats: [SEATS[0]], places: [], text: 'Check the sensor log.', when: { time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] } }), task = () => listSchedule().find((t) => t.id === id), due = task().nextAt;
  assert.equal(task().waits, null);
  lookAtSchedule(due + 1000); assert.equal(task().last, null); assert.equal(task().waits.since, due); assert.equal(task().waits.until, due + 12 * HOUR); assert.ok(task().waits.at > Date.now()); assert.ok(task().nextAt > due, 'the next time stays');
  assert.ok((await a.get('today')).tasks.some((t) => t.id === id && t.waits));
  lookAtSchedule(due + 11 * HOUR); assert.ok(task().waits); q('UPDATE schedule SET paused = 1 WHERE id = ?').run(id); await keep({}); lookAtSchedule(due + 11 * HOUR); assert.equal(task().last, null, 'paused is paused'); q('UPDATE schedule SET paused = 0 WHERE id = ?').run(id);
  lookAtSchedule(due + 11 * HOUR); assert.equal(task().waits, null); assert.ok(task().last); await a.idle(task().last.id);
  // Not enough for the whole time.
  await keep({ claude: 90 }); const next = task().nextAt, first = task().last.id; lookAtSchedule(next + 1000); lookAtSchedule(next + 12 * HOUR + 1000); assert.deepEqual([task().waits, task().missedAt, task().last.id], [null, next, first]);
  const n = news.find((x) => x.id === `task:${id}`); assert.match(n.title, /didn’t start/); assert.match(n.body, /waited 12 hours/);
  const { id: room } = await a.post('schedule/run', { id }); assert.equal(task().missedAt, null, 'you may start it anyway'); await a.idle(room);
  // Another time for it ends the wait.
  lookAtSchedule(task().nextAt + 1000); assert.ok(task().waits); await a.post('schedule/pause', { id, on: true }); assert.equal(task().waits, null, 'paused, it waits for nothing'); await a.post('schedule/pause', { id, on: false }); assert.equal(task().waits, null); assert.equal(task().missedAt, null); lookAtSchedule(task().nextAt + 1000); assert.ok(task().waits); await a.post('schedule/when', { id, when: { time: '09:00', days: [1] } }); assert.equal(task().waits, null); await a.post('schedule/delete', { id });
});

test('scheduled work with the AI that has the most left is decided at the start', async () => {
  await used({ claude: [90, 20], chatgpt: [95, 20], gemini: [5, 20] });
  const { id } = await a.post('schedule', { pick: 'most', places: [], text: 'Check the sensor log.', when: { time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] } }), task = () => listSchedule().find((t) => t.id === id);
  assert.equal(task().setup.pick, 'most'); assert.equal(task().setup.seats, undefined); await keep({ gemini: 90, claude: 10, chatgpt: 10, grok: 90 });
  lookAtSchedule(task().nextAt + 1000); assert.ok(task().waits, 'nobody has enough'); await used({ claude: [80, 20], chatgpt: [95, 20], gemini: [5, 20] }); lookAtSchedule(task().waits.since + HOUR);
  assert.equal((await a.idle(task().last.id)).lead, 'claude'); await a.post('schedule/delete', { id });
  await assert.rejects(a.post('schedule', { places: [], text: 'x', when: { time: '08:00', days: [1] } }), /Pick at least one AI/);
});
