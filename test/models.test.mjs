// Which models you can pick in a group, and that the picked one is really the one that is asked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { stepOf } from '../demo/fakes/script.mjs';
import { SEATS, WORK, app, until } from './helper.mjs';

const a = await app();
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
after(() => { delete process.env.ACC_FAKE_WORLD; });
const { checkProvider, claudeModelList } = await import('../server/limits.mjs');
const { refusedModel } = await import('../server/agents.mjs');
const { kvSet, q } = await import('../server/db.mjs');
await a.post('settings', { may: 'edit' });

const world = (w = {}) => fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify(w));
const check = (provider) => a.post('limits/check', { provider });
const listOf = async (id) => (await a.get('state')).providers[id].status.models;
const setup = async () => Object.fromEntries((await a.get('state')).setup.seats.map((s) => [s.provider, s.model]));
const PICK = { claude: 'opus', chatgpt: 'gpt-sample-small', gemini: 'gemini-sample-flash' };
const seats = SEATS.map((s) => ({ ...s, model: PICK[s.provider] }));
const as = (id, model) => seats.map((s) => (s.provider === id ? { ...s, model } : s));
/** The model a tool was started with, or null for the usual one. */
const given = ({ id, args }) => { const at = args.indexOf(id === 'chatgpt' ? '-m' : '--model'); return at < 0 ? null : args[at + 1]; };
const group = async (more = {}) => a.idle((await a.post('rooms', { seats, rounds: 0, lead: 'claude', text: WORK, ...more })).id);

test('Claude Code’s own list: names with a version, what it says about each, and nothing for the usual one', () => {
  const row = (value, displayName, description) => ({ value, displayName, description });
  assert.deepEqual(claudeModelList([row('default', 'Default (recommended)', 'Opus 9.6 · For complex work'), row('opus', 'Opus', 'Opus 9.6 · For complex work'), row('fable', 'Fable', 'Fable 9.2 · For your toughest challenges · Requires usage credits'), row('opus[1m]', 'Opus (1M context)', 'Opus 8.6 with 1M context · For long sessions.'), row('haiku', 'Haiku')]), [
    { id: 'opus', name: 'Opus 9.6', text: 'For complex work' },
    { id: 'fable', name: 'Fable 9.2', text: 'For your toughest challenges · Requires usage credits' },
    { id: 'opus[1m]', name: 'Opus (1M context)', text: 'Opus 8.6 with 1M context · For long sessions' },
    { id: 'haiku', name: 'Haiku', text: '' },
  ]);
  assert.deepEqual(claudeModelList([row('opus', 'Opus', 'Opus 9.6 · For complex work'), row('claude-opus-9-6', 'Opus 9.6', 'Custom model')]).map((m) => m.name), ['Opus', 'Opus 9.6'], 'no two with the same name');
  for (const odd of [undefined, null, 'opus', {}, [null, {}, row('', 'Nameless', ''), row('--resume', 'An option', ''), row(7, 7, 7)]]) assert.deepEqual(claudeModelList(odd), []);
});

test('each AI has its list, and a quick check keeps it', async () => {
  await Promise.all(Object.keys(PICK).map(check));
  await Promise.all(Object.keys(PICK).map((id) => checkProvider(id, { full: false })));
  assert.deepEqual((await listOf('claude')).map((m) => [m.id, m.name]), [['opus', 'Opus 9.6'], ['fable', 'Fable 9.2'], ['sonnet', 'Sonnet 9.6'], ['haiku', 'Haiku 9.5']]);
  assert.deepEqual((await listOf('chatgpt'))[0], { id: 'gpt-sample-large', name: 'Sample large', text: 'Fast, go-to model for coding and everyday work' });
  assert.deepEqual((await listOf('gemini')).map((m) => m.id), ['gemini-sample-pro', 'gemini-sample-flash']);
});

test('if a tool can’t say, its last list stays. Claude always has Opus, Sonnet and Haiku', async () => {
  world({ claude: { old: true, version: '2.0.1' } });
  assert.equal((await check('claude')).state, 'ready');
  assert.equal((await listOf('claude')).length, 4, 'the list from before');
  kvSet('models-claude', null);
  await check('claude');
  assert.deepEqual(await listOf('claude'), [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }, { id: 'haiku', name: 'Haiku' }]);
  world({ claude: { models: [{ value: 'default', displayName: 'Default', description: 'Haiku 9.5 · Fast' }, { value: 'haiku', displayName: 'Haiku', description: 'Haiku 9.5 · Fast' }] } });
  await check('claude');
  assert.deepEqual(await listOf('claude'), [{ id: 'haiku', name: 'Haiku 9.5', text: 'Fast' }], 'a new list replaces the old one');
  process.env.ACC_FAKE_SIGNED_OUT = 'chatgpt,gemini';
  try { for (const id of ['chatgpt', 'gemini']) { assert.equal((await check(id)).state, 'signed-out'); assert.equal((await listOf(id)).length, 2); } } finally { delete process.env.ACC_FAKE_SIGNED_OUT; }
  world();
  await Promise.all(Object.keys(PICK).map(check));
});

test('the picked model is asked in every step, by all three', async () => {
  const projectId = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id, from = a.calls().length;
  for (const lead of Object.keys(PICK)) {
    const { id } = await group({ rounds: 1, lead, projectId });
    await a.post('room/apply', { id, provider: lead });
    await a.idle(id);
  }
  const calls = a.calls().slice(from);
  for (const c of calls) assert.equal(given(c), PICK[c.id], `${c.id}, ${stepOf(c.prompt)}`);
  assert.deepEqual([...new Set(calls.map((c) => `${c.id} ${stepOf(c.prompt)}`))].sort(), Object.keys(PICK).flatMap((id) => ['apply', 'discussion', 'final', 'opening'].map((s) => `${id} ${s}`)).sort());
});

test('a change counts from the next reply, and the usual one names no model', async () => {
  const { id } = await a.post('rooms', { seats, rounds: 1, lead: 'claude', text: WORK }), from = a.calls().length;
  await until(() => a.calls().slice(from).some((c) => c.id === 'claude' && stepOf(c.prompt) === 'discussion'));
  await a.post('room/update', { id, seats: as('claude', 'haiku') });
  await a.idle(id);
  assert.deepEqual(a.calls().slice(from).filter((c) => c.id === 'claude').map(given), ['opus', 'opus', 'haiku']);
  await a.post('room/update', { id, seats: SEATS });
  const then = a.calls().length;
  await a.post('room/say', { id, text: '@claude @chatgpt @gemini Anything else?' });
  await a.idle(id);
  assert.deepEqual(a.calls().slice(then).map(given), [null, null, null]);
});

test('the next group starts with the models you picked last, wherever that was', async () => {
  const { id } = await group();
  assert.deepEqual(await setup(), PICK);
  await a.post('room/update', { id, seats: as('claude', 'haiku').map((s) => ({ ...s, role: 'editor' })) });
  assert.deepEqual(await setup(), { ...PICK, claude: 'haiku' });
  assert.equal((await a.get('state')).setup.seats[0].role, 'planner', 'a role belongs to its group');
  // A group from before models could be picked: a new role there picks no model.
  q('UPDATE rooms SET seats = ? WHERE id = ?').run(JSON.stringify(SEATS), id);
  await a.post('room/update', { id, seats: SEATS.map((s) => ({ ...s, role: 'critic' })) });
  assert.deepEqual(await setup(), { ...PICK, claude: 'haiku' });
});

test('a model that isn’t on the list stays picked', async () => {
  const from = a.calls().length, { id } = await group({ seats: as('claude', 'claude-opus-8-8') });
  await check('claude');
  assert.ok(!(await listOf('claude')).some((m) => m.id === 'claude-opus-8-8'));
  assert.equal((await a.get(`room?id=${id}`)).seats[0].model, 'claude-opus-8-8');
  assert.equal((await setup()).claude, 'claude-opus-8-8');
  assert.equal(given(a.calls().slice(from).find((c) => c.id === 'claude')), 'claude-opus-8-8');
});

test('a tool that doesn’t accept the model: one plain sentence, and another model works', async () => {
  const says = { claude: 'Claude Code didn’t accept the model “Opus 9.6”', chatgpt: 'Codex didn’t accept the model “Sample small”', gemini: 'Antigravity CLI didn’t accept the model “Gemini Sample (Flash)”' };
  for (const seat of seats) {
    const ai = seat.provider;
    world({ [ai]: { refuses: seat.model } });
    const r = await group({ seats: [seat], lead: ai }), m = r.messages.at(-1);
    assert.deepEqual([m.status, m.error, m.detail.refused], ['failed', `${says[ai]}, so pick another one in the group details.`, true]);
    await a.post('room/update', { id: r.id, seats: [{ ...seat, model: '' }] });
    await a.post('room/retry', { id: r.id, messageId: m.id });
    assert.equal((await a.idle(r.id)).messages.at(-1).status, 'done');
  }
  world();
});
test('only the tools’ own words about a model count', () => {
  for (const t of ['There\'s an issue with the selected model (claude-made-up-9). It may not exist or you may not have access to it. Run --model to pick a different model.', 'API Error: 400 Claude Opus is not available with the Claude Pro plan. If you have updated your subscription plan recently, run /logout and /login for the plan to take effect.',
    'unexpected status 400 Bad Request: {"detail":"The \'gpt-made-up\' model is not supported when using Codex with a ChatGPT account."}', 'The model `gpt-made-up` does not exist or you do not have access to it.', 'invalid model selection (--model "made-up" --effort ""): model made-up is not recognized as a known model or custom model in settings', 'The requested model is not available for this account. Please select a different model.']) assert.equal(refusedModel(t), 'no', t);
  for (const t of ['API Error: 400 Claude Code 2.1.219 does not support this model; version 2.1.255 or newer is required.', 'The \'gpt-made-up\' model requires a newer version of Codex. Please upgrade to the latest app or CLI and try again.']) assert.equal(refusedModel(t), 'old', t);
  for (const t of ['Selected model is at capacity. Please try a different model.', 'You\'ve hit your Opus limit · resets 3pm', 'API Error: 529 Overloaded', 'ChatGPT can’t be reached right now. Check your internet connection, then try again.', 'You have exhausted your quota on this model.']) assert.equal(refusedModel(t), null, t);
});
test('if Claude Code switches to another model by itself, the reply says so', async () => {
  const note = 'Switched to Opus 9.5 because Opus 9.6 is not available';
  world({ claude: { switched: note } });
  const r = await group();
  assert.deepEqual(r.messages.filter((m) => m.author !== 'you').map((m) => [m.author, m.detail?.note || null]), [['claude', note], ['chatgpt', null], ['gemini', null], ['claude', note]]);
  world();
});
