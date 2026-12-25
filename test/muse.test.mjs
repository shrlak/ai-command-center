// Muse: only a seat in group chats, through Meta's own Muse Code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, WORK, app, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { q } = await import('../server/db.mjs');
const { checkProvider } = await import('../server/limits.mjs');
const { museError, museLimits } = await import('../server/agents.mjs');
const { limitStop } = await import('../server/again.mjs');
const { museWindows } = await import('../server/limit-store.mjs');
const { museModelList } = await import('../server/models.mjs');
const { LOGGER } = await import('../demo/fakes/script.mjs');
startBackground();
await until(async () => { const s = await a.get('state'); return [...Object.values(s.providers), ...Object.values(s.guests)].every((p) => p.status.state === 'ready'); });

const check = () => checkProvider('muse', { now: true });
const world = (more) => fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify({ muse: more }));
const calls = (from = 0) => a.calls().slice(from).filter((c) => c.id === 'muse');
const after = (args, name) => args[args.indexOf(name) + 1];
const group = async (more) => { const { id } = await a.post('rooms', { seats: [{ provider: 'muse', role: 'designer' }], rounds: 0, text: WORK, ...more }); return a.idle(id); };
const ofMuse = (r) => r.messages.filter((m) => m.author === 'muse');

test('it only sits in groups: no chats, no ring, no place in the use, no updates to wait for', async () => {
  const s = await a.get('state');
  assert.deepEqual(Object.keys(s.providers), ['claude', 'chatgpt', 'gemini', 'grok']);
  assert.equal(s.guests.muse.name, 'Muse'); assert.equal(s.guests.muse.status.state, 'ready'); assert.equal(s.guests.muse.status.plan, 'Muse Code Everyday');
  assert.deepEqual(s.guests.muse.limits.map((l) => [l.label, l.left]), [['5-hour', 78], ['Weekly', 92]]);
  assert.equal((await a.get('live')).limits.muse, undefined); assert.equal((await a.get('updates')).tools.muse, undefined);
  assert.equal(s.setup.seats.some((x) => x.provider === 'muse'), false, 'a new group starts without it');
});
test('its models, the newest first, with their levels', async () => {
  const { models } = (await a.get('state')).guests.muse.status;
  assert.deepEqual(models.map((m) => [m.name, !!m.usual, m.level]), [['Muse Sample 9.2', true, 'high'], ['Muse Sample 9.1', false, 'medium']]);
  assert.deepEqual(models[0].levels.map((l) => l.id), ['low', 'medium', 'high', 'xhigh', 'max']); assert.equal(models[0].levels.at(-1).text, 'The deepest thinking there is');
  assert.deepEqual(museModelList([{ modelId: 'x-1' }, { modelId: '' }, null]).map((m) => [m.id, m.name, m.usual]), [['x-1', 'x-1', true]]); assert.deepEqual(museModelList('nonsense'), []);
});
test('it talks in a group like the others, and nothing of it is counted as your use', async () => {
  const from = a.calls().length, r = await group({ seats: [...SEATS, { provider: 'muse', role: 'designer', model: 'muse-sample-9.1', level: 'low' }], rounds: 1, lead: 'claude', projectId: (await a.get('state')).projects.find((p) => /sensor-logger$/.test(p.path || '')).id });
  const mine = ofMuse(r), asked = calls(from);
  assert.deepEqual(mine.map((m) => [m.stage, m.status]), [['opening', 'done'], ['discussion', 'done']]); assert.match(mine[0].text, /^Whoever runs the test only sees a file with gaps/);
  assert.match(asked[0].prompt, /^You are Muse, taking part in a group chat between You and 4 AI assistants/); assert.match(asked[1].prompt, /\[Muse\]\nWhoever runs the test/);
  for (const c of asked) {
    assert.equal(c.args.some((x) => x.includes('pressure logger')), false, 'your text is never an argument');
    assert.deepEqual([after(c.args, '--contributor-mode'), after(c.args, '-c'), after(c.args, '--model'), after(c.args, '--reasoning-effort')], ['off', 'telemetry.enabled=false', 'muse-sample-9.1', 'low']);
    for (const x of ['--no-session-log', '--disable-write', '--disable-shell', '--disable-web-tools', '--disable-reminders']) assert.ok(c.args.includes(x), x);
    assert.equal(c.args.includes('--yolo'), false, 'while several talk, nobody changes anything'); assert.equal(fs.existsSync(after(c.args, '--prompt-file')), false, 'the file with the question is gone'); assert.deepEqual(c.keys, []);
  }
  assert.equal(q("SELECT COUNT(*) n FROM usage WHERE provider = 'muse'").get().n, 0); assert.ok((await a.get('usage?days=7')).days.every((d) => !('muse' in d)));
  assert.equal(mine[0].tokens, 2600);
});
test('what it may do: only read, change files, or everything', async () => {
  assert.deepEqual(museLimits('all'), ['--yolo']);
  const off = (access) => museLimits(access).filter((x) => x.startsWith('--disable')).sort();
  assert.deepEqual(off('none'), ['--disable-shell', '--disable-web-tools', '--disable-write']); assert.deepEqual(off('read'), off('none')); assert.deepEqual(off('write'), ['--disable-shell', '--disable-web-tools']);
  const p = (await a.get('state')).projects.find((x) => /sensor-logger$/.test(x.path || '')), file = path.join(p.path, 'src', 'logger.c'), was = LOGGER;
  fs.writeFileSync(file, was);
  try {
    let from = a.calls().length, r = await group({ projectId: p.id, seats: [{ provider: 'muse', role: 'builder' }, { provider: 'claude', role: 'critic' }], lead: 'muse' });
    assert.equal(ofMuse(r).at(-1).stage, 'final'); assert.ok(calls(from).at(-1).args.includes('--yolo')); assert.deepEqual(ofMuse(r).at(-1).detail.after.map((f) => f.file), ['src/logger.c']);
    fs.writeFileSync(file, was); await a.post('settings', { may: 'edit' });
    from = a.calls().length; r = await group({ projectId: p.id, seats: [{ provider: 'muse', role: 'builder' }, { provider: 'claude', role: 'critic' }], lead: 'muse' });
    assert.equal(fs.readFileSync(file, 'utf8'), was, 'nothing changes without your say');
    await a.post('room/apply', { id: r.id, provider: 'muse' }); r = await a.idle(r.id);
    assert.notEqual(fs.readFileSync(file, 'utf8'), was); assert.equal(calls(from).at(-1).args.includes('--disable-write'), false); assert.ok(calls(from).at(-1).args.includes('--disable-shell'));
  } finally { fs.writeFileSync(file, was); await a.post('settings', { may: 'all' }); }
});
test('its five hours are used up: the group goes on without it, and it comes back by itself', async () => {
  world({ out: Date.now() + 1500 });
  const { id } = await a.post('rooms', { seats: [{ provider: 'claude', role: 'planner' }, { provider: 'muse', role: 'designer' }], rounds: 0, lead: 'claude', text: WORK });
  const r = await a.idle(id), m = ofMuse(r)[0];
  assert.equal(m.status, 'failed'); assert.equal(m.error, 'You have used all of your 5-hour allowance.'); assert.equal(m.detail.limit, true); assert.deepEqual(r.again.providers, ['muse']);
  world({});
  await a.post('again/now', { kind: 'room', id }).catch(() => {});
  const later = await until(async () => { const x = await a.get(`room?id=${id}`); return x.status === 'idle' && ofMuse(x).some((y) => y.status === 'done') && x; }, 25_000);
  assert.equal(later.again, null);
});
test('busy or not reachable: it says so instead of trying for many minutes', async () => {
  world({ busy: true });
  const m = ofMuse(await group())[0];
  assert.equal(m.error, 'Muse can’t be reached right now. Try again in a few minutes.'); assert.equal(m.status, 'failed');
  world({}); assert.equal(ofMuse(await group())[0].status, 'done');
});
test('not signed in, or not installed: it says what to do', async () => {
  world({ out: true }); assert.equal((await check()).state, 'signed-out');
  const m = ofMuse(await group())[0]; assert.equal(m.error, 'Muse Code isn’t signed in. Sign in once with your Muse Code account.');
  world({ none: true }); let s = await check(); assert.equal(s.state, 'no-plan'); assert.match(ofMuse(await group())[0].error, /^Muse Code needs a plan of its own from Meta/);
  world({ silent: true }); s = await check(); assert.equal(s.state, 'ready'); assert.equal(s.limitsError, 'Muse says how much is left once it has answered something.');
  world({}); assert.equal((await check()).state, 'ready');
  await a.post('settings', { binPaths: { muse: a.dir } }); // a folder is no program
  const real = path.join(import.meta.dirname, '..', 'demo', 'fakes', 'muse.mjs');
  assert.notEqual((await check()).state, 'ready'); await a.post('settings', { binPaths: { muse: real } }); assert.equal((await check()).state, 'ready');
});
test('it is mentioned with @Muse, and answers alone', async () => {
  const { id } = await a.post('rooms', { seats: [...SEATS, { provider: 'muse', role: 'designer' }], rounds: 0, lead: 'claude', text: WORK }); await a.idle(id);
  await a.post('room/say', { id, text: '@Muse What would you show at the end of the pressure logger’s file?' });
  const r = await a.idle(id), since = r.messages.slice(r.messages.findLastIndex((m) => m.author === 'you') + 1);
  assert.deepEqual(since.map((m) => [m.author, m.stage]), [['muse', 'reply']]); assert.match(since[0].text, /^Show the number of lost samples/);
});
test('what Meta says is passed on in plain words', () => {
  assert.equal(museError('API error 429: You have used all of your 5-hour allowance. (rate_limit_error)'), 'You have used all of your 5-hour allowance.');
  assert.equal(museError('API error 429: Slow down. (rate_limit_error)'), 'Muse’s limit is used up for now. Slow down.');
  for (const s of ['API error 402: No active subscription. (billing_error)', 'No plan on this account; subscribe at https://example.com, then log in again.', 'Muse Code requires a payment method; add one, then log in again.']) assert.match(museError(s), /^Muse Code needs a plan of its own from Meta/);
  assert.equal(museError('API error 403 type=permission_error: Not allowed.'), 'Not allowed.');
  for (const s of ['missing meta credentials: run `muse login` or set META_API_KEY', 'your API key from META_API_KEY was rejected — update or unset it', 'your saved API key was rejected', 'stored login is no longer valid', 'the host is shutting down; sign in again. authentication failed']) assert.equal(museError(s), 'Muse Code isn’t signed in. Settings shows how.');
  assert.ok(limitStop('muse', museError('API error 429: Slow down. (rate_limit_error)'))); assert.equal(limitStop('muse', museError('API error 402: No active subscription. (billing_error)')), null);
  assert.deepEqual(museWindows({ allowance: { window: { used_percent: 40, resets_at_ms: 5 }, weekly: null } }), [{ key: 'muse:window', label: '5-hour', used: 40, resetsAt: 5 }]); assert.deepEqual(museWindows(null), []); assert.deepEqual(museWindows({ allowance: null }), []);
});
