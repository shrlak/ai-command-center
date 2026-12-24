// A single chat that stops because the plan is used up goes on by itself after the reset, in the app and from Terminal.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { app, until } from './helper.mjs';

const a = await app();
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
const HOUR = 3600_000, world = (w = {}) => fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify(w));
world();
const again = await import('../server/again.mjs'), { checkProvider } = await import('../server/limits.mjs'), { startBackground } = await import('../server/index.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));
/** The clock of the waiting list moves ahead; the stand-ins look at the world file. */
const later = async (h) => { await Promise.all(['claude', 'chatgpt', 'gemini'].map((p) => checkProvider(p, { full: false }))); await again.look(Date.now() + h * HOUR); }; // a check that is still on its way may have seen the plan as it was
beforeEach(async () => { world(); await a.post('settings', { autoContinue: true }); for (const w of again.waiting()) again.cancel(w.kind, w.id); });
after(() => { delete process.env.ACC_FAKE_WORLD; });

const chat = async (title) => (await a.get('chats?limit=200')).chats.find((c) => c.title === title), openChat = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
const quiet = (id) => until(async () => { const d = await openChat(id); return !d.turns.some((t) => t.state === 'working') && !again.waiting().some((w) => w.id === id && w.running) && d; });
const texts = (d) => d.messages.map((m) => `${m.role === 'user' ? 'you' : 'ai'}: ${m.text}`);
test('a chat of each AI: your message waits for the reset, then the answer comes by itself and nothing shows twice', async () => {
  const back = Date.now() + 2 * HOUR; world({ claude: { out: back }, chatgpt: { out: back }, gemini: { out: back } });
  const list = await Promise.all([['Tests for the CSV importer', 'claude'], ['Add retry to the sensor upload', 'chatgpt'], ['Photo page for the club', 'gemini'], ['Shorter abstract for the poster', 'claude']].map(async ([title, ai]) => {
    const c = await chat(title), text = `Go on with: ${title}`, { id } = await a.post('chat/say', { id: c.id, text }), d = await quiet(id);
    assert.equal(d.turns[0].state, 'failed', title); assert.deepEqual([d.again.providers, d.again.auto, d.again.held, d.again.turn], [[ai], true, false, d.turns[0].id]);
    assert.ok(Math.abs(d.again.at - back) < 61_000, 'it knows when'); assert.equal(d.stopped, null);
    const row = (await a.get('chats?limit=200')).chats.find((x) => x.id === id); assert.equal(row.status, 'quiet', 'it isn’t your turn'); assert.ok(row.again.auto);
    assert.equal((await a.get('chats?limit=200&status=quiet')).chats.some((x) => x.id === id), true); assert.equal((await a.get('chats?limit=200&status=waiting')).chats.some((x) => x.id === id), false);
    return { id, text };
  }));
  await later(1); for (const { id } of list) assert.ok((await openChat(id)).again, 'not before the reset');
  world(); await later(3);
  for (const { id, text } of list) {
    const d = await quiet(id), t = texts(d); assert.equal(d.again, null); assert.deepEqual(d.turns, []);
    assert.equal(t.filter((x) => x === `you: ${text}`).length, 1, text); assert.match(t.at(-1), /^ai: /); assert.ok(!t.slice(t.indexOf(`you: ${text}`)).some((x) => /limit/.test(x)), 'the limit note isn’t left as an answer');
  }
});
test('one chat: a new message, “Don’t continue”, marking it as done, and the switch', async () => {
  const { id } = await chat('Tests for the CSV importer'), out = () => world({ claude: { out: Date.now() + 2 * HOUR } }), stopAt = async (text) => { out(); await a.post('chat/say', { id, text }); return quiet(id); };
  await stopAt('First'); await a.post('again/stop', { kind: 'chat', id });
  let d = await openChat(id); assert.equal(d.again, null); assert.equal(d.turns.at(-1).state, 'failed', 'your message is still there to send again'); assert.equal(d.chat.status, 'waiting');
  await a.post('chat/drop', { id, turn: d.turns.at(-1).id });
  d = await stopAt('Second'); await a.post('chat/drop', { id, turn: d.turns.at(-1).id }); assert.equal((await openChat(id)).again, null);
  await stopAt('Third'); world(); await a.post('chat/say', { id, text: 'Fourth' }); d = await quiet(id); assert.equal(d.again, null, 'your new message takes over');
  await stopAt('Fifth'); await a.post('chat/mark', { id, done: true }); assert.equal((await openChat(id)).again, null); await a.post('chat/mark', { id, done: false });
  d = await stopAt('Sixth'); await a.post('settings', { autoContinue: false }); d = await openChat(id); assert.equal(d.again.auto, false); assert.equal(d.chat.status, 'waiting', 'now it’s your turn');
  world(); await later(3); assert.ok((await openChat(id)).again, 'nothing happens by itself');
  await a.post('again/now', { kind: 'chat', id }); d = await quiet(id); assert.equal(d.again, null); assert.equal(texts(d).filter((t) => t === 'you: Sixth').length, 1); assert.match(texts(d).at(-1), /^ai: /);
});
test('one chat: three tries, then it waits for you', async () => {
  const { id } = await chat('Tests for the CSV importer'); world({ claude: { says: "You've hit your 5-hour limit", out: Date.now() + 9e9 } });
  await a.post('chat/say', { id, text: 'Try hard' }); await quiet(id);
  for (let i = 1; i <= 3; i++) { world(); await checkProvider('claude', { full: false }); process.env.ACC_FAKE_FAIL = 'claude'; await again.look(Date.now() + 200 * HOUR); await quiet(id); process.env.ACC_FAKE_FAIL = ''; }
  const d = await openChat(id); assert.equal(d.again.held, true); assert.equal(texts(d).filter((t) => t === 'you: Try hard').length, 1);
});
test('a chat from Terminal that stopped at the limit goes on at the reset if you ask for it', async () => {
  const { id } = await chat('Tests for the CSV importer'), file = execFileSync('find', [path.join(a.dir, 'claude'), '-name', `${id.slice(12)}.jsonl`]).toString().trim(), { syncClaudeCode } = await import('../server/sources/claude-code.mjs');
  const stop = async (at) => {
    const base = { sessionId: id.slice(12), cwd: JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).cwd, timestamp: new Date().toISOString() }, text = 'You\'ve hit your 5-hour limit';
    fs.appendFileSync(file, [{ ...base, type: 'user', uuid: String(Math.random()), message: { role: 'user', content: 'From Terminal' } }, { ...base, type: 'assistant', uuid: String(Math.random()), isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: Math.round(at / 1000) } }, message: { id: String(Math.random()), role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text }] } }].map((l) => `${JSON.stringify(l)}\n`).join(''));
    await syncClaudeCode([file]); return openChat(id);
  };
  for (const t of (await openChat(id)).turns) await a.post('chat/drop', { id, turn: t.id });
  const at = Date.now() + 2 * HOUR; world({ claude: { out: at } }); let d = await stop(at);
  assert.equal(d.again, null); assert.ok(Math.abs(d.stopped.at - at) < 1000); assert.equal(d.stopped.provider, 'claude');
  await a.post('settings', { autoContinue: false }); await a.post('chat/go-on', { id }); d = await openChat(id);
  assert.equal(d.again.auto, true, 'you asked for it, so the switch doesn’t matter'); assert.equal(d.stopped, null);
  world(); await later(3); d = await quiet(id); assert.equal(d.again, null); const t = texts(d), asked = t.lastIndexOf('you: Please go on.'); assert.ok(asked > t.lastIndexOf('you: From Terminal') && t.slice(asked + 1).length && t.slice(asked + 1).every((x) => x.startsWith('ai: ')), 'it was asked to go on, and it did');
  d = await stop(Date.now() - 60_000); assert.ok(d.stopped.at < Date.now()); await a.post('chat/go-on', { id }); d = await quiet(id); assert.match(texts(d).at(-1), /^ai: /); assert.equal(d.stopped, null);
  await assert.rejects(a.post('chat/go-on', { id }), /didn’t stop at a limit/);
});
