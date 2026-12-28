// Claude Duet: a seat in group chats and its own chats, through a small Claude Code session that does nothing but pass messages on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { SEATS, WORK, app, put, until } from './helper.mjs';

process.env.ACC_FAKE_SPEED = '0.03'; process.env.ACC_PACE = '0.1';
const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { kvGet } = await import('../server/db.mjs');
const { forgetDuet, noteOf, notesOf } = await import('../server/duet.mjs'), { inUse, providerBin } = await import('../server/cli.mjs');
after(forgetDuet);
const { LOGGER } = await import('../demo/fakes/script.mjs');
startBackground();
await until(async () => { const s = await a.get('state'); return s.guests.duet.status.state === 'not-connected' && s.providers.claude.status.state === 'ready'; });

const status = async () => (await a.get('state')).guests.duet.status, press = (what) => a.post('duet', { do: what });
const world = (duet = {}) => put(process.env.ACC_FAKE_WORLD, { duet });
const calls = (id) => a.calls().filter((c) => c.id === id);
const connected = async () => { if ((await status()).state === 'ready') return; await press('connect'); await until(async () => (await status()).state === 'ready' && calls('duet').length); }; // handed over, and read by Duet
const start = (more) => a.post('rooms', { seats: [{ provider: 'duet', role: 'editor' }], text: WORK, ...more });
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
  assert.match(calls('duet')[0].prompt, /no answer means it has arrived.*a seat in the group chats.*please don’t answer this message/);
  const { args, keys, cwd } = calls('duet-send')[0], after = (name) => args[args.indexOf(name) + 1];
  assert.deepEqual([after('--tools'), after('--model'), after('--permission-mode'), after('--name')], ['SendMessage', 'haiku', 'default', 'AI Command Center']);
  assert.deepEqual(keys, []); assert.equal(path.basename(cwd), 'duet');
  assert.equal(calls('duet-read').length, 0, 'what comes in costs nothing');
  assert.match(kvGet('duet').bridge, /^cse_/); assert.equal(kvGet('duet').from, 'bridge:session_01SampleDuet');
});
test('it talks with the others, hears only what’s new, and leaves the final answer to them', async () => {
  const from = calls('duet').length, r = await group({ seats: [...SEATS.slice(0, 2), { provider: 'duet', role: 'editor', instructions: 'Keep it short.' }], lead: 'duet' });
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

// ---- Its own chats ----
const NOTE = (chat, you, duet, status) => `Note for AI Command Center\nChat: ${chat}\nYou: ${you}\nDuet: ${duet}${status ? `\nStatus: ${status}` : ''}`;
const own = () => a.get('duet'), list = async (q = 'provider=duet') => (await a.get(`chats?${q}&limit=200`)).chats;
test('a note is read as Duet means it, and nothing else is taken for one', () => {
  assert.deepEqual(noteOf(NOTE('Main thread', 'Is Friday free?', 'Yes, all day.', 'waiting')), { chat: 'Main thread', you: 'Is Friday free?', reply: 'Yes, all day.', status: 'waiting' });
  assert.deepEqual(noteOf('**Note for AI Command Center**\n\n**Chat:** 실험실\n**You:** 일정 알려줘\n**Duet:** 두 가지가 있어요.\n\n- 9시 회의\n- You: 발표\n**Status:** done\n'), { chat: '실험실', you: '일정 알려줘', reply: '두 가지가 있어요.\n\n- 9시 회의\n- You: 발표', status: 'done' });
  assert.equal(noteOf('Chat: Trip\nDuet: Booked.').chat, 'Trip'); assert.equal(noteOf(NOTE('A', '', 'Status: fine\nMore.')).reply, 'Status: fine\nMore.');
  assert.deepEqual(notesOf(`Three at once:\n\n${NOTE('A', '1', 'One.', 'done')}\n\n${NOTE('B', '', 'Two\nlines.')}\n${NOTE('A', '3', 'Three.', 'working')}`).map((n) => [n.chat, n.reply, n.status]), [['A', 'One.', 'done'], ['B', 'Two\nlines.', undefined], ['A', 'Three.', 'working']]); assert.deepEqual(notesOf('Hello.'), []);
  for (const x of ['Hello from Duet.', 'Re 1234\n\nChat: no', 'Note for AI Command Center', '', null]) assert.equal(noteOf(x), null);
});
test('its chats come in by themselves, one for each channel, and look new', async () => {
  world({ notes: [NOTE('Main thread', 'What’s on today?', 'Two meetings, and a draft that needs your OK.', 'waiting'), NOTE('Lab trip', 'Find a train.', 'Booked the 9:10.', 'done'), NOTE('main thread', 'Move the first one.', 'Moved to 11.', 'done')] });
  await press('forget'); assert.deepEqual([(await own()).on, (await own()).state], [false, 'off']); assert.match((await own()).text, /Note for AI Command Center\nChat: /);
  await press('chats'); await until(async () => (await list()).length === 2 && (await own()).state === 'live'); await until(async () => (await status()).state === 'ready'); // it could write back, so it has its seat in groups too
  const all = await list(), main = all.find((c) => c.title === 'Main thread'), trip = all.find((c) => c.title === 'Lab trip');
  await until(async () => (await list()).find((c) => c.id === main.id).messages === 4);
  for (const c of [main, trip]) assert.deepEqual([c.source, c.provider, c.status, c.unread], ['duet-live', 'claude', 'waiting', true]);
  assert.ok((await list('provider=claude')).length > 2); assert.ok((await list('provider=claude')).every((c) => c.source !== 'duet-live')); assert.ok((await list('')).some((c) => c.id === main.id));
  assert.equal((await own()).chat.id, main.id); await until(() => inUse(providerBin('claude')) === 0); /* once it has written back it only listens, and then the app and Claude Code can still update */ assert.equal(calls('duet-read').length, 0, 'a note costs nothing here');
  assert.equal(ofDuet(await group())[0].status, 'done', 'and it still answers in a group');
  assert.equal((await a.get('mailbox')).last.claude, undefined, 'Claude’s own mailbox has nothing to do with it');
});
test('the connection comes back by itself, and a note that comes twice counts once', async () => {
  const { bridge } = kvGet('duet'), before = (await list()).reduce((n, c) => n + c.messages, 0), n = calls('duet-send').length;
  world({ ends: true, notes: [NOTE('Lab trip', 'And back?', 'The 18:40.', 'waiting'), NOTE('Lab trip', 'And back?', 'The 18:40.', 'waiting')] });
  const { quietDuet, renewDuet } = await import('../server/duet.mjs'); quietDuet(); assert.equal((await own()).state, 'off');
  forgetDuet(); await press('chats'); await until(async () => (await list()).find((c) => c.title === 'Lab trip').messages >= 4);
  world({ trust: false }); await until(async () => (await own()).state === 'error', 20_000); assert.equal((await own()).trust, true);
  world({}); await until(async () => (await own()).state === 'live', 20_000); assert.equal((await own()).error, null);
  renewDuet(); assert.equal((await own()).state, 'connecting'); await until(async () => (await own()).state === 'live'); // Claude Code was updated
  assert.equal(kvGet('duet').bridge, bridge); assert.ok((await list()).reduce((x, c) => x + c.messages, 0) > before); assert.ok(calls('duet-send').length >= n);
});
test('turned off, it takes no more notes until you turn it on again', async () => {
  const from = (await own()).last; await press('quiet'); assert.deepEqual([(await own()).on, (await own()).state], [false, 'off']);
  const { cancelDuet } = await import('../server/duet.mjs'); cancelDuet(); // closes the session that rests
  world({ notes: [NOTE('Main thread', 'Still there?', 'Yes.', 'waiting')] }); await group(); await new Promise((ok) => setTimeout(ok, 400));
  assert.equal((await own()).last, from); assert.equal((await own()).on, false);
  cancelDuet(); await press('chats'); await until(async () => (await own()).last > from); world({});
});
test('without a name and an address it’s Duet all the same, and a note is kept', async () => {
  const { cancelDuet, quietDuet } = await import('../server/duet.mjs'), restart = async () => { quietDuet(); cancelDuet(); await press('forget'); };
  for (const bare of [false, true]) {
    await restart(); const before = (await own()).last;
    world({ nameless: true, bare, listed: false, notes: [NOTE('Nameless', 'Anyone there?', `Yes, ${bare}.`, 'waiting')] });
    await press('chats'); await until(async () => (await own()).last > before); const now = await own();
    assert.deepEqual([now.on, now.state, now.seen.name, now.seen.address, now.seen.duet, now.seen.note], [true, 'live', false, false, true, true]);
    assert.ok(!/Anyone|Yes/.test(JSON.stringify(now.seen)));
  }
  // A seat in groups: it needs the way back, which has a step of its own.
  await restart(); world({ nameless: true, listed: false }); await press('connect'); await until(async () => (await status()).step === 'oneway');
  await press('chats'); await until(async () => (await own()).state === 'live'); // the hello counts for its chats too
  await restart(); world({ nameless: true }); await connected(); assert.equal(ofDuet(await group())[0].status, 'done');
  // Without its number, a nameless message is no answer. Another session with a name of its own isn't Duet.
  await restart(); world({ name: 'Another session', notes: [NOTE('Stranger', 'Hi', 'Not from Duet.', 'done')] }); await press('chats'); await until(async () => (await own()).seen?.note === false && (await own()).seen.name && !(await own()).seen.duet);
  await new Promise((ok) => setTimeout(ok, 300)); assert.ok(!(await list()).some((c) => c.title === 'Stranger')); assert.equal((await own()).state, 'waiting'); await restart(); world({});
});
test('it waits for Duet as long as it takes, and its text says that no answer is fine', async () => {
  world({ hello: false }); await press('chats'); await until(async () => (await own()).state === 'waiting');
  assert.match((await own()).text, /never answers/); assert.deepEqual([(await own()).on, (await own()).met], [true, null]); await press('forget'); assert.equal((await own()).on, false); world({});
  assert.equal(noteOf(`A message from Duet:\n\n${NOTE('Trip', 'Hi', 'Hello.', 'done')}\n</message>`).status, 'done');
});
