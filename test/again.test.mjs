// What stops because a plan is used up goes on by itself after the reset.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { SEATS, WORK, app, put, until } from './helper.mjs';

process.env.TZ = 'America/New_York';
process.env.ACC_FAKE_TALK = '1'; // one reply each after the first thoughts, then nothing to add
const a = await app();
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
const again = await import('../server/again.mjs'), { kvSet } = await import('../server/db.mjs'), { checkProvider } = await import('../server/limits.mjs');
const HOUR = 3600_000;
const world = (w = {}) => put(process.env.ACC_FAKE_WORLD, w);
const room = (id) => a.get(`room?id=${id}`), order = (r, from = 0) => r.messages.slice(from).map((m) => `${m.author}:${m.stage || ''}:${m.status}`);
const group = async (o = {}) => { const { id } = await a.post('rooms', { seats: SEATS, lead: 'claude', text: WORK, ...o }); return a.idle(id); };
/** The clock of the waiting list moves ahead; the stand-ins look at the world file. */
const later = async (h) => { await Promise.all(['claude', 'chatgpt', 'gemini'].map((p) => checkProvider(p, { full: false }))); await again.look(Date.now() + h * HOUR); }; // a check that is still on its way may have seen the plan as it was
beforeEach(async () => { world(); await a.post('settings', { autoContinue: true, may: 'edit' }); for (const w of again.waiting()) again.cancel(w.kind, w.id); });
after(() => { delete process.env.ACC_FAKE_WORLD; });

test('the words of the three tools: a used-up plan, and when it is back', () => {
  const now = Date.parse('2026-12-24T05:00:00Z'), at = (p, t) => { const s = again.limitStop(p, t, now); return s && (s.guess ? 'guess' : new Date(s.at).toISOString().slice(0, 16)); };
  // Claude Code 2.1.337
  assert.equal(at('claude', "You've hit your 5-hour limit · resets 2:51am (America/New_York)"), '2026-12-24T07:51');
  assert.equal(at('claude', "You've hit your 5-hour limit · resets 5:40am (UTC) · out of usage credits"), '2026-12-24T05:40');
  assert.equal(at('claude', "You've hit your weekly limit · resets Dec 27, 11pm (Europe/Kyiv) · progress saved"), '2026-12-27T21:00');
  assert.equal(at('claude', "You've hit your weekly limit · resets Jan 2, 2027, 3pm (America/New_York)"), '2027-01-02T20:00');
  assert.equal(at('claude', "You're out of usage credits · resets 3am (UTC)"), '2026-12-25T03:00');
  assert.equal(at('claude', `Claude AI usage limit reached|${Date.parse('2026-12-24T09:00:00Z') / 1000}`), '2026-12-24T09:00');
  // Codex 0.177.3
  assert.equal(at('chatgpt', 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 2:51 AM.'), '2026-12-24T07:51');
  assert.equal(at('chatgpt', 'You’ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Dec 27th, 2026 12:42 AM.'), '2026-12-27T05:42');
  assert.equal(at('chatgpt', 'You’ve hit your usage limit. Try again later.'), 'guess');
  // Antigravity 1.6.4
  assert.equal(at('gemini', "You've reached your quota limit. Resets in 2h15m."), '2026-12-24T07:15');
  assert.equal(at('gemini', 'You have exhausted your capacity on this model. Your quota will reset after 1h30m20s.'), '2026-12-24T06:30');
  assert.equal(at('gemini', "You've reached your weekly limit. Resets 2026-12-26T10:00:00Z."), '2026-12-26T10:00');
  assert.equal(at('gemini', '5-hour usage limit reached'), 'guess');
  for (const [p, t] of [['claude', 'API Error: Server is temporarily limiting requests (not your usage limit) · Too many requests'], ['claude', 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.'], ['claude', "You've hit your monthly spend limit · raise it at claude.ai"], ['claude', "You're out of usage credits. /model to switch models."], ['claude', 'Claude Code isn’t signed in. Sign in once with your Claude Pro account.'], ['claude', 'Context limit reached · /compact or /clear to continue'],
    ['chatgpt', 'Selected model is at capacity. Please try a different model.'], ['chatgpt', 'exceeded retry limit, last status: 429 Too Many Requests'], ['chatgpt', 'ChatGPT can’t be reached right now. Check your internet connection, then try again.'], ['chatgpt', 'Your workspace is out of credits. Add credits to continue.'], ['gemini', "Your organization's prepaid balance is insufficient. Contact your administrator to add funds."], ['gemini', 'image generation quota exceeded, try again later'], ['gemini', '']]) assert.equal(again.limitStop(p, t, now), null, t);
});

test('the lead runs out: the others carry on, and after the reset the group finishes', async () => {
  const back = Date.now() + 2 * HOUR;
  world({ claude: { out: back } });
  const r = await group();
  assert.deepEqual(order(r), ['you::done', 'claude:opening:failed', 'chatgpt:opening:done', 'gemini:opening:done', 'chatgpt:discussion:done', 'gemini:discussion:done', 'chatgpt:pass:done'], 'without the lead there’s no final answer yet');
  assert.deepEqual({ ...r.again, at: Math.abs(r.again.at - back) < 1000 }, { providers: ['claude'], at: true, busy: false, held: false, auto: true, step: 'discuss', turn: null, from: r.messages[0].id });
  assert.equal((await a.get('rooms')).find((x) => x.id === r.id).again.providers[0], 'claude', 'the list knows it too');
  await later(1);
  assert.equal((await room(r.id)).messages.length, 7, 'nothing happens before the reset');
  world({ claude: { out: back + 2 * HOUR } });
  await later(2.1);
  assert.equal((await room(r.id)).messages.length, 7, 'the plan is asked first, and it still has nothing left');
  assert.equal(again.waiting()[0].tries, 0); { const off = again.waiting()[0].out.claude.at - back - 2 * HOUR; assert.ok(Math.abs(off) <= 60_000, `the new time counts, which Claude Code tells to the minute (${off})`); }
  world();
  await later(5);
  const done = await room(r.id);
  assert.deepEqual(order(done), ['you::done', 'chatgpt:opening:done', 'gemini:opening:done', 'chatgpt:discussion:done', 'gemini:discussion:done', 'chatgpt:pass:done', 'claude:discussion:done', 'chatgpt:pass:done', 'gemini:pass:done', 'claude:final:done']);
  assert.equal(done.again, null); assert.equal(done.status, 'idle');
});

test('all three run out: it starts with whoever is back first and waits for the rest', async () => {
  const now = Date.now();
  world({ claude: { out: now + 3 * HOUR }, chatgpt: { out: now + HOUR }, gemini: { out: now + HOUR } });
  const r = await group();
  assert.deepEqual(order(r), ['you::done', 'claude:opening:failed', 'chatgpt:opening:failed', 'gemini:opening:failed']);
  assert.deepEqual(r.again.providers, ['claude', 'chatgpt', 'gemini']);
  world({ claude: { out: now + 3 * HOUR } });
  await later(1.2);
  const half = await room(r.id);
  assert.deepEqual(order(half).slice(2), ['chatgpt:opening:done', 'gemini:opening:done', 'chatgpt:discussion:done', 'gemini:discussion:done', 'chatgpt:pass:done']);
  assert.deepEqual(half.again.providers, ['claude']);
  assert.ok(Math.abs(half.again.at - now - 3 * HOUR) < 1000);
  world();
  await later(3.2);
  assert.deepEqual(order(await room(r.id)).slice(-4), ['claude:discussion:done', 'chatgpt:pass:done', 'gemini:pass:done', 'claude:final:done']);
});

test('only a missing reply is asked again when the final answer is there', async () => {
  world({ gemini: { out: Date.now() + HOUR } });
  const r = await group(), n = a.calls().length;
  assert.equal(r.messages.at(-1).stage, 'final');
  world();
  await later(1.2);
  assert.deepEqual(a.calls().slice(n).filter((c) => c.prompt).map((c) => c.id), ['gemini']);
  assert.equal((await room(r.id)).messages.at(-1).author, 'gemini');
});

test('a question to one AI waits for that AI', async () => {
  const r = await group();
  world({ chatgpt: { out: Date.now() + HOUR } });
  await a.post('room/say', { id: r.id, text: '@ChatGPT is 1,024 samples possible?' });
  assert.equal((await a.idle(r.id)).again.step, 'replies');
  world();
  await later(1.2);
  assert.deepEqual(order(await room(r.id)).slice(-2), ['you::done', 'chatgpt:reply:done']);
});

test('after the app was closed and opened again', async () => {
  world({ claude: { out: Date.now() + HOUR } });
  const r = await group();
  world();
  const child = `import '${new URL('./helper.mjs', import.meta.url)}'; const rooms = await import('${new URL('../server/rooms.mjs', import.meta.url)}'), again = await import('${new URL('../server/again.mjs', import.meta.url)}'); await again.look(Date.now() + ${2 * HOUR}); console.log(JSON.stringify(rooms.getRoom('${r.id}'))); process.exit(0);`;
  const done = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', child], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
  assert.deepEqual(order(done).slice(-4), ['claude:discussion:done', 'chatgpt:pass:done', 'gemini:pass:done', 'claude:final:done']);
  assert.equal(done.again, null);
  // Closed while it was going on: still due.
  kvSet('again', { 'room:x': { kind: 'room', id: 'x', out: { claude: { at: 1 } }, tries: 1, running: true, data: { from: 0 } } });
  const state = `import '${new URL('./helper.mjs', import.meta.url)}'; const again = await import('${new URL('../server/again.mjs', import.meta.url)}'); console.log(JSON.stringify(again.waiting())); process.exit(0);`;
  assert.equal(JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', state], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1))[0].running, false);
});

test('with the switch off it only continues when you say so', async () => {
  await a.post('settings', { autoContinue: false });
  assert.equal((await a.get('state')).settings.autoContinue, false);
  world({ claude: { out: Date.now() + HOUR } });
  const r = await group();
  assert.equal(r.again.auto, false);
  world();
  await later(5);
  assert.ok((await room(r.id)).again, 'it stays on the list');
  await a.post('again/now', { kind: 'room', id: r.id });
  await until(async () => (await room(r.id)).messages.at(-1).stage === 'final' && (await room(r.id)).again === null);
});

test('“Don’t continue”, and a new message in between', async () => {
  world({ claude: { out: Date.now() + HOUR } });
  const one = await group(), two = await group();
  await a.post('again/stop', { kind: 'room', id: one.id });
  assert.equal((await room(one.id)).again, null);
  await assert.rejects(a.post('again/now', { kind: 'room', id: one.id }), /nothing left to continue/);
  world();
  await a.post('room/say', { id: two.id, text: 'Never mind. Is the card big enough?' });
  const r = await a.idle(two.id), n = r.messages.length;
  assert.equal(r.again, null);
  await later(5);
  assert.equal((await room(one.id)).messages.length, one.messages.length);
  assert.equal((await room(two.id)).messages.length, n);
});

test('three tries in a row without getting anywhere, then it waits for you', async () => {
  const says = "You've hit your 5-hour limit";
  process.env.ACC_FAKE_FAIL = 'claude'; world({ claude: { says } }); // the numbers say there's something left, the answer says no
  try {
    const r = await group({ seats: [SEATS[0]] });
    assert.equal(r.again.at, null, 'nobody said when');
    for (const [hours, held] of [[1, false], [2, false], [3, true], [9, true]]) { await later(hours); assert.equal((await room(r.id)).again.held, held, `after ${hours} h`); }
    assert.deepEqual(order(await room(r.id)), ['you::done', 'claude:reply:failed']);
    delete process.env.ACC_FAKE_FAIL;
    await a.post('room/retry', { id: r.id, messageId: (await room(r.id)).messages.at(-1).id });
    assert.deepEqual(order(await until(async () => { const x = await room(r.id); return x.again === null && x.status === 'idle' && x; })), ['you::done', 'claude:reply:done']);
  } finally { delete process.env.ACC_FAKE_FAIL; }
});

test('gone for longer: the pauses grow up to an hour, and only after about five hours it waits for you', async () => {
  let tries = 0; again.whenDue('test', async ({ id, out }) => { tries++; again.later({ kind: 'test', id, out: { ...out, claude: { at: Date.now() + 5 * 60_000, busy: true } } }); });
  again.later({ kind: 'test', id: 'x', out: { claude: { at: Date.now() - 1, busy: true } } }); const pauses = [];
  for (let i = 0; i < 12 && !again.waitingFor('test', 'x').held; i++) { await again.look(Date.now() + 100 * 60_000); pauses.push(Math.round((again.waitingFor('test', 'x').at - Date.now()) / 60_000)); }
  assert.equal(tries, 8); assert.deepEqual(pauses, [10, 20, 40, 60, 60, 60, 60, 60]); assert.equal(again.waitingFor('test', 'x').held, true); again.cancel('test', 'x');
});
test('other errors never wait, and stopping it yourself ends the wait', async () => {
  process.env.ACC_FAKE_FAIL = 'claude'; world({ claude: { says: 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.' } });
  try { const r = await group(); assert.equal(r.again, null); assert.ok(r.messages.filter((m) => m.status === 'failed').length > 1); } finally { delete process.env.ACC_FAKE_FAIL; }
  world({ claude: { out: Date.now() + HOUR } });
  const r = await group();
  world(); process.env.ACC_FAKE_SPEED = '2';
  try {
    const going = later(2);
    await until(async () => (await room(r.id)).messages.some((m) => m.status === 'writing'));
    await a.post('room/stop', { id: r.id }); await going;
  } finally { process.env.ACC_FAKE_SPEED = '0.01'; }
  assert.equal((await room(r.id)).again, null);
});

test('files are only changed by itself if that very step was cut off', async () => {
  const project = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id, file = path.join(a.dir, 'projects', 'sensor-logger', 'src', 'logger.c'), before = fs.readFileSync(file, 'utf8');
  world({ claude: { out: Date.now() + HOUR } });
  const r = await group({ projectId: project });
  world(); await later(2);
  assert.equal((await room(r.id)).messages.at(-1).stage, 'final');
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the final answer alone changes nothing');
  world({ claude: { out: Date.now() + HOUR } });
  await a.post('room/apply', { id: r.id, provider: 'claude' });
  assert.equal((await a.idle(r.id)).again.step, 'apply');
  world(); await later(2);
  const m = (await room(r.id)).messages.at(-1);
  assert.equal(`${m.stage}:${m.status}`, 'apply:done');
  assert.deepEqual(m.detail.after.map((f) => f.file), ['src/logger.c']);
});

test('you allow everything: the work a limit cut off goes on at the reset, and nothing is missing from the list of changed files', async () => {
  await a.post('settings', { may: 'all' });
  const project = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id, dir = path.join(a.dir, 'projects', 'sensor-logger'), file = path.join(dir, 'src', 'logger.c');
  fs.writeFileSync(file, (await import('../demo/fakes/script.mjs')).LOGGER);
  // Gemini's plan runs out after its last word in the discussion, while the others are still at it. So it stops right at the start of the work.
  process.env.ACC_FAKE_SPEED = '0.3';
  let id;
  try {
    ({ id } = await a.post('rooms', { seats: SEATS, lead: 'gemini', projectId: project, text: WORK }));
    await until(async () => (await room(id)).messages.some((m) => m.author === 'gemini' && m.stage === 'discussion' && m.status === 'done')); world({ gemini: { out: Date.now() + HOUR } });
    const cut = (await a.idle(id)).messages.at(-1); assert.deepEqual([cut.author, cut.stage, cut.status, cut.detail.limit], ['gemini', 'final', 'failed', true]);
    fs.writeFileSync(path.join(dir, 'half-done.txt'), 'x\n'); // what it had made until then
  } finally { process.env.ACC_FAKE_SPEED = '0.01'; }
  assert.equal(fs.readFileSync(file, 'utf8').includes('overruns'), false);
  world(); await later(2);
  const m = (await room(id)).messages.at(-1); assert.deepEqual([m.author, m.stage, m.status, m.detail.free], ['gemini', 'final', 'done', true]);
  assert.ok(!m.detail.before.some((f) => f.file === 'half-done.txt')); assert.ok(['half-done.txt', 'src/logger.c'].every((n) => m.detail.after.some((f) => f.file === n)));
  assert.match(fs.readFileSync(file, 'utf8'), /overruns/); fs.rmSync(path.join(dir, 'half-done.txt'));
});

test('a group with one AI answers every message', async () => {
  const r = await group({ seats: [SEATS[0]] });
  await a.post('room/say', { id: r.id, text: 'And if the card is slow?' });
  assert.deepEqual(order(await a.idle(r.id)).slice(-2), ['you::done', 'claude:reply:done']);
});

test('chats started in Terminal: whether they stopped at a limit, and when it resets', async () => {
  const { q } = await import('../server/db.mjs'), reset = 1798098703, ts = '2026-12-24T05:41:55.467Z', sid = '11111111-1111-4111-8111-111111111111', codex = '22222222-2222-4222-8222-222222222222';
  const save = (name, lines) => { const f = path.join(a.dir, name); fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n')); q('INSERT OR REPLACE INTO files (path, offset, size, mtime) VALUES (?, 0, 0, 0)').run(f); };
  // As Claude Code 2.1.337 and Codex 0.177.3 wrote them when their plan was used up.
  const you = { type: 'user', timestamp: ts, message: { role: 'user', content: 'Go on' } }, text = "You've hit your 5-hour limit · resets 2:51am (America/New_York)";
  const stop = { type: 'assistant', timestamp: ts, message: { model: '<synthetic>', content: [{ type: 'text', text }] }, apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: reset, rateLimitType: 'five_hour' } }, error: 'rate_limit', isApiErrorMessage: true, apiErrorStatus: 429 };
  save(`${sid}.jsonl`, [you, stop, { type: 'system', subtype: 'turn_duration' }]);
  assert.deepEqual(again.stoppedAtLimit('claude-code', sid), { provider: 'claude', name: 'Claude', at: reset * 1000 });
  save(`${sid}.jsonl`, [you, { ...stop, apiError: undefined, apiErrorParams: undefined }]);
  assert.equal(new Date(again.stoppedAtLimit('claude-code', sid).at).toISOString(), '2026-12-24T07:51:00.000Z');
  save(`${sid}.jsonl`, [you, stop, you]);
  assert.equal(again.stoppedAtLimit('claude-code', sid), null, 'someone went on with it');
  save(`${sid}.jsonl`, [you, { ...stop, apiError: undefined, message: { content: [{ type: 'text', text: 'API Error: Server is temporarily limiting requests (not your usage limit)' }] } }]);
  assert.equal(again.stoppedAtLimit('claude-code', sid), null);
  const count = { type: 'event_msg', timestamp: ts, payload: { type: 'token_count', info: null, rate_limits: { limit_id: 'codex', primary: { used_percent: 100, window_minutes: 300, resets_at: reset }, secondary: { used_percent: 58, window_minutes: 10080, resets_at: reset + 9e5 } } } };
  const end = (codex_error_info) => ({ type: 'event_msg', timestamp: ts, payload: { type: 'task_complete', last_agent_message: null, error: { message: 'You’ve hit your usage limit. Try again at 2:51 AM.', codex_error_info } } });
  save(`rollout-2026-12-24T00-42-23-${codex}.jsonl`, [count, end('usage_limit_exceeded')]);
  assert.deepEqual(again.stoppedAtLimit('codex', codex), { provider: 'chatgpt', name: 'ChatGPT', at: reset * 1000 });
  save(`rollout-2026-12-24T00-42-23-${codex}.jsonl`, [count, end('server_overloaded')]);
  assert.equal(again.stoppedAtLimit('codex', codex), null);
  assert.equal(again.stoppedAtLimit('antigravity', sid), null);
});
