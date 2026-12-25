// Which models and levels you can pick, and that the picked one is really the one that is asked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { stepOf } from '../demo/fakes/script.mjs';
import { SEATS, WORK, app, until } from './helper.mjs';

const a = await app();
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
after(() => { delete process.env.ACC_FAKE_WORLD; });
const { checkProvider } = await import('../server/limits.mjs');
const { agyModelList, claudeModelList, codexModelList } = await import('../server/models.mjs');
const { refusedModel } = await import('../server/agents.mjs');
const { kvSet, q } = await import('../server/db.mjs');
await a.post('settings', { may: 'edit' });

const world = (w = {}) => fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify(w));
const check = (provider) => a.post('limits/check', { provider });
const listOf = async (id) => (await a.get('state')).providers[id].status.models;
const setup = async () => Object.fromEntries((await a.get('state')).setup.seats.map((s) => [s.provider, [s.model, s.level].filter(Boolean).join(' ')]));
const PICK = { claude: 'sonnet high', chatgpt: 'gpt-9.6-mini medium', gemini: 'gemini-9-carbon low' };
const pick = (text) => { const [model, level = ''] = text.split(' '); return { model, level }; };
const seats = SEATS.map((s) => ({ ...s, ...pick(PICK[s.provider]) }));
const as = (id, text) => seats.map((s) => (s.provider === id ? { ...s, ...pick(text) } : s));
/** How each tool is told what was picked: Gemini's has one name for both. */
const TOLD = { claude: 'sonnet high', chatgpt: 'gpt-9.6-mini medium', gemini: 'gemini-9-carbon-low' };
/** The model and the level a tool was started with, or nothing for the usual ones. */
const given = ({ id, args }) => { const of = (o) => { const at = args.indexOf(o); return at < 0 ? null : args[at + 1]; }; return [of(id === 'chatgpt' ? '-m' : '--model'), of('--effort') || args.map((x) => x.match(/^model_reasoning_effort="(\w+)"$/)?.[1]).find(Boolean)].filter(Boolean).join(' '); };
const group = async (more = {}) => a.idle((await a.post('rooms', { seats, rounds: 0, lead: 'claude', text: WORK, ...more })).id);

const row = (value, displayName, description, more) => ({ value, displayName, description, ...more });
const levels = (...ids) => ids.map((id) => ({ id, name: { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }[id] }));
test('Claude Code’s own list: names with a version, what it says about each, and which one is the usual one', () => {
  assert.deepEqual(claudeModelList([row('default', 'Default (recommended)', 'Opus 9.6 · For complex work'), row('opus', 'Opus', 'Opus 9.6 · For complex work'), row('fable', 'Fable', 'Fable 9.2 · For your toughest challenges · Requires usage credits'), row('opus[1m]', 'Opus (1M context)', 'Opus 8.6 with 1M context · For long sessions'), row('haiku', 'Haiku', '')]), [
    { id: 'opus', name: 'Opus 9.6', text: 'For complex work', usual: true },
    { id: 'fable', name: 'Fable 9.2', text: 'For your toughest challenges · Requires usage credits' },
    { id: 'opus[1m]', name: 'Opus (1M context)', text: 'Opus 8.6 with 1M context · For long sessions' },
    { id: 'haiku', name: 'Haiku', text: '' },
  ]);
  assert.deepEqual(claudeModelList([row('opus', 'Opus', 'Opus 9.6 · For complex work'), row('claude-opus-9-6', 'Opus 9.6', 'Custom model')]).map((m) => m.name), ['Opus', 'Opus 9.6'], 'no two with the same name');
  for (const odd of [undefined, null, 'opus', {}, [null, {}, row('', 'Nameless', ''), row('--resume', 'An option', ''), row(7, 7, 7)]]) assert.deepEqual(claudeModelList(odd), []);
  const able = { supportsEffort: true, supportedEffortLevels: ['max', 'low', 'high', 'medium', '--resume', 7] };
  assert.deepEqual(claudeModelList([row('default', 'Default', '', { resolvedModel: 'claude-sonnet-9-6' }), row('opus', 'Opus 9.6', 'For complex work', { ...able, resolvedModel: 'claude-opus-9-6' }), row('sonnet', 'Sonnet 9.6', 'For simpler tasks', { resolvedModel: 'claude-sonnet-9-6', supportsEffort: false, supportedEffortLevels: ['low'] }), row('claude-opus-8-8', 'Opus 8.8', 'Older', { ...able, overflow: true })], { opus: 'medium', 'claude-opus-8-8': 'xhigh' }), [
    { id: 'opus', name: 'Opus 9.6', text: 'For complex work', real: 'claude-opus-9-6', levels: levels('low', 'medium', 'high', 'max'), level: 'medium' },
    { id: 'sonnet', name: 'Sonnet 9.6', text: 'For simpler tasks', usual: true, real: 'claude-sonnet-9-6' },
    { id: 'claude-opus-8-8', name: 'Opus 8.8', text: 'Older', more: true, levels: levels('low', 'medium', 'high', 'max') },
  ], 'levels in order, only real ones, and older models apart');
});
test('Codex’s list: only ChatGPT’s own models, with their levels, and older ones apart', () => {
  const gpt = (id, description, more) => ({ id, model: id, displayName: id.replace('gpt', 'GPT'), description, ...more }), effort = (reasoningEffort) => ({ reasoningEffort, description: 'Thinks a bit.' });
  assert.deepEqual(codexModelList([{ id: 'local', isDefault: true }, gpt('gpt-9.6-sun', 'For everyday work.', { supportedReasoningEfforts: [effort('high'), effort('endless'), effort('low')], defaultReasoningEffort: 'low' }), gpt('gpt-9.7', 'Hidden.', { hidden: true }), gpt('gpt-9.4', 'Legacy coding model.'), null]), [
    { id: 'gpt-9.6-sun', name: 'GPT-9.6 sun', text: 'For everyday work', usual: true, levels: [{ id: 'low', name: 'Low', text: 'Quick answers' }, { id: 'high', name: 'High', text: 'Deeper, for complex problems' }, { id: 'endless', name: 'Endless', text: 'Thinks a bit' }], level: 'low' },
    { id: 'gpt-9.4', name: 'GPT-9.4', text: 'Legacy coding model', more: true },
  ]);
  assert.deepEqual(codexModelList(undefined), []);
});
test('Antigravity’s list: the pairs of a model and a level belong together, and only Gemini’s own count', () => {
  const list = agyModelList('Fetching available models...\ngemini-9-carbon-medium\tGemini Carbon (Medium)\ngemini-9-carbon-xhigh\tGemini Carbon (XHigh)\ngemini-9-carbon-low\tGemini Carbon (Low)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-sample-low\tClaude Sample (Low)\n');
  assert.deepEqual(list, [
    { id: 'gemini-9-carbon', name: 'Carbon', text: 'The strongest, for the hardest problems and code', usual: true, levels: [{ id: 'low', name: 'Low', text: 'Quick and efficient', use: 'gemini-9-carbon-low' }, { id: 'medium', name: 'Medium', text: 'Balanced depth', use: 'gemini-9-carbon-medium' }, { id: 'xhigh', name: 'Extra high', use: 'gemini-9-carbon-xhigh' }], level: 'medium' },
    { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)', text: '', more: true },
  ]);
  assert.deepEqual(agyModelList('gemini-9-flash\tGemini Flash\ngemini-9-pro  Gemini Pro (Preview)\n'), [{ id: 'gemini-9-flash', name: 'Flash', text: '', usual: true }, { id: 'gemini-9-pro', name: 'Pro (Preview)', text: '' }], 'a version without levels');
});

test('each AI has its list, and a quick check keeps it', async () => {
  await Promise.all(Object.keys(PICK).map(check));
  await Promise.all(Object.keys(PICK).map((id) => checkProvider(id, { full: false })));
  const short = async (id) => (await listOf(id)).map((m) => `${m.usual ? '*' : ''}${m.name}${m.level ? ` ${m.level} of ${m.levels.length}` : ''}${m.more ? ' +' : ''}`);
  assert.deepEqual(await short('claude'), ['*Opus 9.6 medium of 5', 'Fable 9.2 high of 5', 'Sonnet 9.6 medium of 5', 'Haiku 9.5 medium of 5', 'Opus 9.5 high of 5 +', 'Sonnet 9.5 high of 5 +', 'Haiku 8.5 +']);
  assert.deepEqual(await short('chatgpt'), ['*GPT-9.6 medium of 5', 'GPT-9.6 Mini low of 3', 'GPT-9.4 medium of 4 +']);
  assert.deepEqual(await short('gemini'), ['*Neon high of 4', 'Carbon medium of 3', 'Helium high of 3', 'Orchestrator (Neon) +']);
});

test('if a tool can’t say, its last list stays. Claude always has Opus, Sonnet and Haiku', async () => {
  world({ claude: { old: true, version: '2.0.1' } });
  assert.equal((await check('claude')).state, 'ready');
  assert.equal((await listOf('claude')).length, 7, 'the list from before');
  kvSet('offers-claude', null);
  await check('claude');
  assert.deepEqual((await listOf('claude')).map((m) => m.name), ['Opus', 'Sonnet', 'Haiku']);
  world({ claude: { levels: 'unknown' } });
  await check('claude');
  assert.deepEqual((await listOf('claude')).slice(0, 2).map((m) => [m.name, m.levels.length, m.level]), [['Opus 9.6', 5, undefined], ['Fable 9.2', 5, undefined]], 'a version that can’t name the usual level');
  world({ claude: { models: [{ value: 'default', displayName: 'Default', description: 'Haiku 9.5 · Fast' }, { value: 'haiku', displayName: 'Haiku', description: 'Haiku 9.5 · Fast' }] } });
  await check('claude');
  assert.deepEqual(await listOf('claude'), [{ id: 'haiku', name: 'Haiku 9.5', text: 'Fast', usual: true }], 'a new list replaces the old one');
  process.env.ACC_FAKE_SIGNED_OUT = 'chatgpt,gemini';
  try { for (const id of ['chatgpt', 'gemini']) { assert.equal((await check(id)).state, 'signed-out'); assert.ok((await listOf(id)).length >= 3); } } finally { delete process.env.ACC_FAKE_SIGNED_OUT; }
  world();
  await Promise.all(Object.keys(PICK).map(check));
});

test('the picked model is asked in every step, by all three, with its level', async () => {
  const projectId = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id, from = a.calls().length;
  for (const lead of Object.keys(PICK)) {
    const { id } = await group({ rounds: 1, lead, projectId });
    await a.post('room/apply', { id, provider: lead });
    await a.idle(id);
  }
  const calls = a.calls().slice(from);
  for (const c of calls) assert.equal(given(c), TOLD[c.id], `${c.id}, ${stepOf(c.prompt)}`);
  assert.deepEqual([...new Set(calls.map((c) => `${c.id} ${stepOf(c.prompt)}`))].sort(), Object.keys(PICK).flatMap((id) => ['apply', 'discussion', 'final', 'opening'].map((s) => `${id} ${s}`)).sort());
});

test('a change counts from the next reply, and the usual one names no model', async () => {
  const { id } = await a.post('rooms', { seats, rounds: 1, lead: 'claude', text: WORK }), from = a.calls().length;
  await until(() => a.calls().slice(from).some((c) => c.id === 'claude' && stepOf(c.prompt) === 'discussion'));
  await a.post('room/update', { id, seats: as('claude', 'haiku') });
  await a.idle(id);
  assert.deepEqual(a.calls().slice(from).filter((c) => c.id === 'claude').map(given), ['sonnet high', 'sonnet high', 'haiku medium']);
  await a.post('room/update', { id, seats: SEATS });
  const then = a.calls().length;
  await a.post('room/say', { id, text: '@claude @chatgpt @gemini Anything else?' });
  await a.idle(id);
  assert.deepEqual(a.calls().slice(then).map((c) => `${c.id}: ${given(c)}`).sort(), ['chatgpt: ', 'claude: ', 'gemini: gemini-9-neon-high'], 'Gemini’s is always named, because nobody says which one it would take');
});

test('the next group starts with the models you picked last, wherever that was', async () => {
  const { id } = await group();
  assert.deepEqual(await setup(), PICK);
  await a.post('room/update', { id, seats: as('claude', 'haiku').map((s) => ({ ...s, role: 'editor' })) });
  assert.deepEqual(await setup(), { ...PICK, claude: 'haiku' });
  await a.post('room/update', { id, seats: as('claude', 'haiku low').map((s) => ({ ...s, role: 'editor' })) });
  assert.deepEqual(await setup(), { ...PICK, claude: 'haiku low' }, 'the level too');
  assert.equal((await a.get('state')).setup.seats[0].role, 'planner', 'a role belongs to its group');
  // A group from before models could be picked: a new role there picks no model.
  q('UPDATE rooms SET seats = ? WHERE id = ?').run(JSON.stringify(SEATS), id);
  await a.post('room/update', { id, seats: SEATS.map((s) => ({ ...s, role: 'critic' })) });
  assert.deepEqual(await setup(), { ...PICK, claude: 'haiku low' });
});

test('what you typed in as text in an older version becomes the model it stands for', async () => {
  const typed = [{ ...SEATS[0], model: 'Opus 9.5' }, { ...SEATS[1], model: 'GPT-9.6' }, { ...SEATS[2], model: 'gemini-9-helium-low' }];
  kvSet('last-seats', { seats: typed, rounds: 1, lead: 'claude' });
  assert.deepEqual(await setup(), { claude: 'claude-opus-9-5', chatgpt: '', gemini: 'gemini-9-helium low' }, 'the usual one needs no name');
  const { id } = await group(), from = a.calls().length;
  q('UPDATE rooms SET seats = ? WHERE id = ?').run(JSON.stringify(typed), id);
  await a.post('room/say', { id, text: '@claude @chatgpt @gemini Anything else?' });
  await a.idle(id);
  assert.deepEqual(a.calls().slice(from).map((c) => `${c.id}: ${given(c)}`).sort(), ['chatgpt: gpt-9.6 medium', 'claude: claude-opus-9-5 high', 'gemini: gemini-9-helium-low']);
  kvSet('last-seats', { seats: [{ ...SEATS[0], model: '“Opus”; rm' }], rounds: 1, lead: 'claude' });
  assert.deepEqual(await setup(), { claude: '' }, 'something no tool has is no reason to fail');
});

test('a model that isn’t on the list stays picked', async () => {
  const from = a.calls().length, { id } = await group({ seats: as('claude', 'claude-opus-8-8') });
  await check('claude');
  assert.ok(!(await listOf('claude')).some((m) => m.id === 'claude-opus-8-8'));
  assert.equal((await a.get(`room?id=${id}`)).seats[0].model, 'claude-opus-8-8');
  assert.equal((await setup()).claude, 'claude-opus-8-8');
  assert.equal(given(a.calls().slice(from).find((c) => c.id === 'claude')), 'claude-opus-8-8');
  await assert.rejects(a.post('rooms', { seats: as('claude', '--resume'), rounds: 0, lead: 'claude', text: WORK }), /characters/);
});

test('a tool that doesn’t accept the model: one plain sentence, and another model works', async () => {
  const says = { claude: 'Claude Code didn’t accept the model “Sonnet 9.6”.', chatgpt: 'Codex didn’t accept the model “GPT-9.6 Mini”.', gemini: 'Antigravity CLI didn’t accept the model “Carbon”.' };
  for (const seat of seats) {
    const ai = seat.provider;
    world({ [ai]: { refuses: TOLD[ai].split(' ')[0] } });
    const r = await group({ seats: [seat], lead: ai }), m = r.messages.at(-1);
    assert.deepEqual([m.status, m.error, m.detail.refused], ['failed', `${says[ai]} Pick another one below.`, true]);
    await a.post('room/update', { id: r.id, seats: [{ ...seat, model: '', level: '' }] });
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
