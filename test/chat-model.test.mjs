// The model and the level you pick inside a chat: what the page gets, what the tool is told, and what stays once the chat itself says so.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { next } from '../web/js/pick.js';
import { app, until } from './helper.mjs';

const a = await app();
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
after(() => { delete process.env.ACC_FAKE_WORLD; });
const world = (w = {}) => fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify(w));
world();
const { startBackground } = await import('../server/index.mjs');
const { q } = await import('../server/db.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

const find = async (title, source) => (await a.get('chats?limit=200')).chats.find((c) => c.title === title && (!source || c.source === source));
const open = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
const idle = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
/** The label in the message box. */
const label = async (id) => { const d = await open(id), ai = d.chat.provider, n = next(ai, (await a.get('state')).providers[ai].status.models, d.model.picked, d.model.noted); return `${n.name} ${n.levelName}`.trim(); };
const pick = (id, model, level) => a.post('chat/pick', { id, model, level });
/** What the tool was told: model and level. */
const told = ({ id, args }) => { const of = (o) => { const at = args.indexOf(o); return at < 0 ? null : args[at + 1]; }; return [of(id === 'chatgpt' ? '-m' : '--model'), of('--effort') || args.map((x) => x.match(/^model_reasoning_effort="(\w+)"$/)?.[1]).find(Boolean)].filter(Boolean).join(' '); };
const say = async (id, text = 'Go on.') => { const n = a.calls().length, { id: to } = await a.post('chat/say', { id, text }); await idle(to); return { to, told: a.calls().slice(n).map(told) }; };

test('Claude Code: the label is the chat’s own model and level, and a choice counts from the next reply', async () => {
  const { id } = await find('Tests for the CSV importer');
  assert.equal(await label(id), 'Opus 9.6 High');
  assert.deepEqual((await say(id)).told, ['high'], 'the model stays by itself, the level has to be said');
  await pick(id, 'sonnet');
  assert.equal(await label(id), 'Sonnet 9.6 Medium');
  assert.deepEqual((await say(id)).told, ['sonnet medium']);
  const d = await open(id);
  assert.deepEqual([d.model, await label(id)], [{ picked: null, noted: { model: 'claude-sonnet-9-6', level: 'medium' } }, 'Sonnet 9.6 Medium'], 'the chat says so itself by now');
  await pick(id, '', 'max');
  assert.deepEqual([(await say(id)).told, await label(id)], [['max'], 'Sonnet 9.6 Max']);
  // Somebody goes on with it in Terminal, with another model.
  q("UPDATE chats SET model = 'claude-opus-8-8', level = 'low' WHERE id = ?").run(id);
  assert.equal(await label(id), 'Opus 8.8 Low');
});

test('you can pick while an answer is being written, and it counts for the one after it', async () => {
  const { id } = await find('Fix the menu that closes too early'), n = a.calls().length;
  process.env.ACC_FAKE_SPEED = '0.2';
  try {
    await until(async () => (await open(id)).elsewhere !== 'busy' || (q("UPDATE chats SET turn = 'waiting' WHERE id = ?").run(id), false));
    await a.post('chat/say', { id, text: 'Go on.' });
    await until(() => a.calls().length > n);
    await pick(id, 'haiku', 'low');
    assert.equal(await label(id), 'Haiku 9.5 Low');
    await idle(id);
  } finally { process.env.ACC_FAKE_SPEED = '0.01'; }
  assert.equal(await label(id), 'Haiku 9.5 Low', 'the reply that was on its way doesn’t undo it');
  assert.deepEqual((await say(id)).told, ['haiku low']);
});

test('Codex: nothing to say as long as nothing changes, and a level never goes without its model', async () => {
  const { id } = (await a.get('chats?limit=200')).chats.find((c) => c.source === 'codex' && c.status !== 'working');
  assert.equal(await label(id), 'GPT-9.6 High');
  assert.deepEqual((await say(id)).told, ['']);
  await pick(id, '', 'low');
  assert.deepEqual([(await say(id)).told, await label(id)], [['gpt-9.6 low'], 'GPT-9.6 Low']);
  assert.equal((await open(id)).model.picked, null);
  // A chat from last year: its model isn't offered any more.
  q("UPDATE chats SET model = 'gpt-9.1-codex', level = 'high' WHERE id = ?").run(id);
  assert.equal(await label(id), 'GPT-9.6 Medium');
  assert.deepEqual((await say(id)).told, ['gpt-9.6 medium']);
});

test('Antigravity: model and level are one name, and it’s always said', async () => {
  const { id } = (await a.get('chats?limit=200')).chats.find((c) => c.source === 'antigravity');
  assert.equal(await label(id), 'Neon High');
  assert.deepEqual((await say(id)).told, ['gemini-9-neon-high']);
  await pick(id, 'gemini-9-carbon', 'low');
  assert.deepEqual([(await say(id)).told, await label(id), (await open(id)).model.picked], [['gemini-9-carbon-low'], 'Carbon Low', null]);
});

test('a chat that goes on in this app begins with its old model if that’s still there, and keeps what you pick', async () => {
  const c = await find('Slides for the lab meeting');
  assert.equal(c.source, 'cowork');
  assert.equal(await label(c.id), 'Opus 9.6 Medium', 'without a level noted, the recommended one');
  await pick(c.id, 'fable', 'low');
  assert.equal(await label(c.id), 'Fable 9.2 Low');
  const { to, told: first } = await say(c.id);
  assert.notEqual(to, c.id);
  assert.deepEqual([first, await label(to)], [['fable low'], 'Fable 9.2 Low']);
  assert.deepEqual((await say(to)).told, ['fable low'], 'nothing else remembers it, so the choice stays');
  await pick(to, 'opus', 'medium');
  assert.equal((await open(to)).model.picked, null, 'the usual one is no choice of its own');
  assert.deepEqual((await say(to)).told, ['']);
  const old = await find('Sort the papers by topic');
  q("UPDATE chats SET model = 'claude-opus-9-5', level = 'max' WHERE id = ?").run(old.id);
  const went = await say(old.id);
  assert.deepEqual([went.told, await label(went.to)], [['claude-opus-9-5 max'], 'Opus 9.5 Max']);
});

test('what a tool doesn’t accept is said plainly, and another model helps', async () => {
  const { id } = await find('Turn the minutes into tasks');
  await pick(id, 'sonnet', 'high');
  world({ claude: { refuses: 'sonnet' } });
  await a.post('chat/say', { id, text: 'Go on.' });
  const d = await idle(id), t = d.turns.at(-1);
  assert.deepEqual([t.state, t.error], ['failed', 'Claude Code didn’t accept the model “Sonnet 9.6”. Pick another one below.']);
  world();
  await pick(id, 'opus', 'high');
  const n = a.calls().length;
  await a.post('chat/retry', { id, turn: t.id });
  await idle(id);
  assert.deepEqual(a.calls().slice(n).map(told), ['high'], 'back to the chat’s own model');
});

test('odd choices are refused', async () => {
  const { id } = await find('Tests for the CSV importer');
  await assert.rejects(pick(id, '--resume'), /characters/);
  await assert.rejects(pick(id, 'opus', 'high --resume'), /level/);
  await assert.rejects(pick('claude-code:nothing', 'opus'), /no longer exists/);
  await pick(id, null, null);
  assert.equal((await open(id)).model.picked, null);
});
