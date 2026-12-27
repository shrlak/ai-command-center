// Claude Duet: a seat in group chats, through a small Claude Code session that does nothing but pass messages on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { SEATS, WORK, app, put, until } from './helper.mjs';

process.env.ACC_FAKE_SPEED = '0.03';
const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { kvGet } = await import('../server/db.mjs');
const { cancelDuet } = await import('../server/duet.mjs');
after(cancelDuet);
const { LOGGER } = await import('../demo/fakes/script.mjs');
startBackground();
await until(async () => { const s = await a.get('state'); return s.guests.duet.status.state === 'not-connected' && s.providers.claude.status.state === 'ready'; });

const status = async () => (await a.get('state')).guests.duet.status, press = (what) => a.post('duet', { do: what });
const world = (duet = {}) => put(process.env.ACC_FAKE_WORLD, { duet });
const calls = (id) => a.calls().filter((c) => c.id === id);
const connected = async () => { if ((await status()).state === 'ready') return; await press('connect'); await until(async () => (await status()).state === 'ready' && calls('duet').length); }; // handed over, and read by Duet
const start = (more) => a.post('rooms', { seats: [{ provider: 'duet', role: 'editor' }], rounds: 0, text: WORK, ...more });
const group = async (more) => a.idle((await start(more)).id), ofDuet = (r) => r.messages.filter((m) => m.author === 'duet');

test('before it’s connected, a group says how, and nothing is asked', async () => {
  const [m] = ofDuet(await group());
  assert.equal(m.status, 'failed'); assert.match(m.error, /Duet isn’t connected yet\. Settings, AIs shows how\./);
  assert.equal(calls('duet-send').length, 0);
});
test('its first message connects it, once the app could write back', async () => {
  world({ hello: false }); await press('connect');
  await until(async () => (await status()).step === 'waiting');
  world({}); await press('cancel'); assert.deepEqual([(await status()).state, (await status()).step], ['not-connected', undefined]);
  await connected();
  assert.match(calls('duet')[0].prompt, /You have a seat in your user’s group chats.*please don’t answer this message/);
  const { args, keys, cwd } = calls('duet-send')[0], after = (name) => args[args.indexOf(name) + 1];
  assert.deepEqual([after('--tools'), after('--model'), after('--permission-mode'), after('--name')], ['SendMessage', 'haiku', 'default', 'AI Command Center']);
  assert.deepEqual(keys, []); assert.equal(path.basename(cwd), 'duet');
  assert.equal(calls('duet-read').length, 0, 'what comes in costs nothing');
  assert.match(kvGet('duet').bridge, /^cse_/); assert.equal(kvGet('duet').from, 'bridge:session_01SampleDuet');
});
test('it talks with the others, hears only what’s new, and leaves the final answer to them', async () => {
  const from = calls('duet').length, r = await group({ seats: [...SEATS.slice(0, 2), { provider: 'duet', role: 'editor', instructions: 'Keep it short.' }], rounds: 2, lead: 'duet' });
  assert.equal(r.lead, 'claude');
  const [opening, first, second] = ofDuet(r), [one, two, three] = calls('duet').slice(from).map((c) => c.prompt);
  assert.deepEqual(ofDuet(r).map((m) => [m.stage, m.status]), [['opening', 'done'], ['discussion', 'done'], ['pass', 'done']]);
  assert.match(opening.text, /^Before anyone touches the code/); assert.match(first.text, /^I’d put/); assert.equal(second.text, '');
  assert.equal(r.messages.at(-1).stage, 'final'); assert.equal(r.messages.at(-1).author, 'claude');
  assert.match(one, /^You are Duet, taking part in a group chat/); assert.match(one, /- Duet: Editor \(you\)/); assert.match(one, /Keep it short\./);
  assert.match(two, /goes on\. You’re still in it as Editor/); assert.match(two, /\[Claude\]\n/); assert.doesNotMatch(two, /\[You\]|\[Duet\]/);
  assert.ok(three.length < one.length + 800); assert.doesNotMatch(three, /Before anyone touches the code/);
  for (const p of [one, two, three]) assert.match(p, /Begin it with the line “Re \d{4}”/);
  for (const m of [opening, first]) assert.doesNotMatch(m.text, /^Re \d/);
  assert.equal(calls('duet-read').length, 0);
});
test('it never works in the folder, whatever is allowed', async () => {
  const { projects } = await a.get('state'), project = projects.find((p) => p.name === 'Sensor logger'), file = path.join(project.path, 'src', 'logger.c');
  fs.writeFileSync(file, LOGGER);
  const r = await group({ projectId: project.id });
  assert.match(ofDuet(r)[0].text, /^Short version|^Before/); assert.equal(fs.readFileSync(file, 'utf8'), LOGGER);
  assert.match(calls('duet').at(-1).prompt, /You can’t from here, so go by the conversation/);
  await assert.rejects(a.post('room/apply', { id: r.id, provider: 'duet' }), /Duet can’t change files from here/);
});
test('a late answer isn’t taken for the new one, and a message in the plainer form counts as well', async () => {
  world({ late: true }); assert.match(ofDuet(await group())[0].text, /^Before|^Short/);
  world({ bare: true }); assert.match(ofDuet(await group())[0].text, /^Before|^Short/);
  world({});
});
test('you can stop it while it’s waiting', async () => {
  world({ silent: true }); const from = calls('duet').length, { id } = await start();
  await until(() => calls('duet').length > from);
  await a.post('room/stop', { id }); const r = await a.idle(id);
  assert.equal(ofDuet(r)[0].status, 'stopped'); world({});
  assert.equal(ofDuet(await group())[0].status, 'done', 'and the next one works');
});
test('it waits for your Claude plan when that is used up', async () => {
  world({ limit: 'You’ve hit your limit · resets 11:40pm (UTC)' }); const r = await group();
  assert.equal(ofDuet(r)[0].detail.limit, true); assert.deepEqual(r.again.providers, ['duet']); world({});
});
test('without “Always allow messages” it says so, in the set-up and later', async () => {
  world({ listed: false }); const [m] = ofDuet(await group());
  assert.match(m.error, /Duet doesn’t let this app write to it right now/); assert.equal((await status()).state, 'not-connected');
  await press('forget'); await press('connect'); await until(async () => (await status()).step === 'oneway');
  await press('cancel'); world({}); await connected();
});
test('a session with another name counts once you say it’s Duet', async () => {
  world({ name: 'My helper' }); await press('forget'); await press('connect');
  await until(async () => (await status()).step === 'other'); assert.equal((await status()).other.name, 'My helper');
  await press('that'); await until(async () => (await status()).state === 'ready');
  assert.equal(ofDuet(await group())[0].status, 'done'); world({});
});
test('its permission belongs to one session, so that one is kept', async () => {
  const { bridge } = kvGet('duet'); await press('forget'); assert.equal((await status()).state, 'not-connected');
  await connected(); assert.equal(kvGet('duet').bridge, bridge);
  world({ refuses: true }); await press('forget'); await connected();
  assert.notEqual(kvGet('duet').bridge, bridge, 'only connecting it again may start a new one'); world({});
});
test('a computer that Claude doesn’t trust yet gets the one command for it', async () => {
  world({ trust: false }); await press('forget'); await press('connect');
  await until(async () => (await status()).step === 'failed'); assert.equal((await status()).trust, true);
  world({ refuses: 'always' }); await press('connect'); await until(async () => (await status()).detail === 'Remote Control initialization failed'); assert.equal((await status()).trust, false);
  world({}); await connected();
  await assert.rejects(a.post('duet', { do: 'toString' }), /Unknown step/);
});
