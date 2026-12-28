// Grok Build: its chats, its limit, going on with a chat, and its seat in a group.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WORK, app, put, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { q, kvGet, kvSet } = await import('../server/db.mjs');
const { checkProvider } = await import('../server/limits.mjs');
const { grokError, grokLimits } = await import('../server/agents.mjs');
const { limitStop, stoppedAtLimit } = await import('../server/again.mjs');
const { grokSessions, ownSessions, syncGrok } = await import('../server/sources/grok.mjs');
const { grokEnd, grokSummary, grokText, grokUser } = await import('../demo/fakes/resume.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 12 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

const chats = async () => (await a.get('chats?limit=200')).chats.filter((c) => c.source === 'grok');
const open = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
const texts = (d) => d.messages.map((m) => `${m.role === 'user' ? 'you' : 'ai'}: ${m.text}`);
const check = () => checkProvider('grok', { now: true });
const world = (more) => put(process.env.ACC_FAKE_WORLD, { grok: more });
const settled = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
const calls = (from = 0) => a.calls().slice(from).filter((c) => c.id === 'grok');
const after = (args, name) => args.flatMap((x, i) => (args[i - 1] === name ? [x] : []));
const folder = (id) => fs.readdirSync(grokSessions()).map((d) => path.join(grokSessions(), d, id)).find((d) => fs.existsSync(d));
/** Writes a chat the way Grok does and reads it into the app. */
async function make(lines, { cwd = path.join(a.dir, 'projects', 'notes'), id = randomUUID(), ...more } = {}) {
  const dir = path.join(grokSessions(), encodeURIComponent(cwd), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'updates.jsonl'), lines(id).map((l) => `${JSON.stringify(l)}\n`).join(''));
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ ...grokSummary(id, cwd, 'A test', 'grok-9.6', Date.now() - 60_000), ...more }));
  await syncGrok();
  return { id: `grok:${id}`, sid: id, dir, add: async (...l) => { fs.appendFileSync(path.join(dir, 'updates.jsonl'), l.map((x) => `${JSON.stringify(x)}\n`).join('')); await syncGrok(); } };
}
const step = (sid, sessionUpdate, more = {}) => ({ timestamp: Math.floor(Date.now() / 1000), method: 'session/update', params: { sessionId: sid, update: { sessionUpdate, ...more }, _meta: { agentTimestampMs: Date.now() } } });

test('its chats are in the list, with their folder, repository, model and what they used', async () => {
  const all = await chats(), one = all.find((c) => c.title === 'Faster import for big files'), old = all.find((c) => c.title === 'Find the calibration notes');
  assert.equal(all.length, 2);
  assert.equal(one.provider, 'grok'); assert.equal(one.status, 'waiting'); assert.match(one.cwd, /csv-tools$/); assert.equal(old.repo, 'sample/notes'); assert.notEqual(old.status, 'waiting', 'after days it’s no longer your turn');
  const d = await open(one.id);
  assert.deepEqual(texts(d).map((t) => t.slice(0, 20)), ['you: The import take', 'ai: It now takes 4 s']);
  assert.equal(d.chat.model, 'grok-9.6'); assert.equal(d.same, true); assert.equal(d.chat.resume, `grok --resume ${one.id.slice(5)}`);
  assert.deepEqual({ ...q('SELECT input, cached, output, model FROM usage WHERE chat_id = ?').get(one.id) }, { input: 17000, cached: 7000, output: 3100, model: 'grok-9.6' });
  assert.ok((await a.get('chats?provider=grok')).chats.every((c) => c.provider === 'grok'));
});
test('one message can come in parts, and Grok’s notes to itself stay out', async () => {
  const c = await make((s) => [
    grokUser(s, 'Look at these', 0, 'grok-9.6'), step(s, 'user_message_chunk', { content: { type: 'image' }, _meta: { promptIndex: 0 } }), step(s, 'user_message_chunk', { content: { type: 'resource_link', name: 'plan.pdf' }, _meta: { promptIndex: 0 } }),
    step(s, 'agent_thought_chunk', { content: { type: 'text', text: 'Hm.' } }), grokText(s, 'Let me '), grokText(s, 'look.'), step(s, 'tool_call', { toolCallId: '1', title: 'read_file' }), step(s, 'tool_call_update', { toolCallId: '1', status: 'completed' }), grokText(s, 'Seen.'),
    step(s, 'plan', { entries: [{ status: 'completed' }, { status: 'in_progress' }, { status: 'pending' }] }), grokEnd(s, 'grok-9.6'),
    step(s, 'user_message_chunk', { content: { type: 'text', text: '<system-reminder>Be brief.</system-reminder>' }, _meta: { promptIndex: 1 } }), step(s, 'user_message_chunk', { content: { type: 'text', text: 'Not for you' }, _meta: { promptIndex: 1, hideFromScrollback: true } }), step(s, 'user_message_chunk', { content: { type: 'text', text: 'Go on' }, _meta: { promptIndex: 1 } }),
    grokText(s, 'Working on it.'), step(s, 'user_message_chunk', { content: { type: 'text', text: 'WRAPPED', _meta: { displayText: 'And hurry' } }, _meta: { promptIndex: 1, interjection: true } }), grokText(s, 'Done.'),
  ]);
  const d = await open(c.id);
  assert.deepEqual(texts(d), ['you: Look at these\n\nAttached: plan.pdf, an image', 'ai: Let me look.', 'ai: Seen.', 'you: Go on', 'ai: Working on it.', 'you: And hurry', 'ai: Done.']);
  assert.deepEqual(d.chat.tasks, { done: 1, total: 3 }); assert.equal(d.chat.status, 'working', 'the second turn isn’t over');
  await c.add(grokText(c.sid, ' Really.'), grokEnd(c.sid, 'grok-9.6'));
  const later = await open(c.id);
  assert.equal(later.messages.at(-1).text, 'Done. Really.'); assert.equal(later.messages.length, 7, 'a text that grows stays one message'); assert.equal(later.chat.status, 'waiting');
});
test('after going back in Grok, the app forgets the same messages', async () => {
  const c = await make((s) => [0, 1, 2].flatMap((i) => [grokUser(s, `Question ${i}`, i, 'grok-9.6'), grokText(s, `Answer ${i}`), grokEnd(s, 'grok-9.6')]));
  assert.equal((await open(c.id)).messages.length, 6);
  await c.add(step(c.sid, 'rewind_marker', { target_prompt_index: 1 }), grokUser(c.sid, 'Another question', 1, 'grok-9.6'), grokText(c.sid, 'Another answer'), grokEnd(c.sid, 'grok-9.6'));
  assert.deepEqual(texts(await open(c.id)), ['you: Question 0', 'ai: Answer 0', 'you: Another question', 'ai: Another answer']);
});
test('helpers, hidden chats, empty ones and the app’s own questions stay out of the list', async () => {
  const talk = (s) => [grokUser(s, 'Hello', 0, 'grok-9.6'), grokText(s, 'Hi'), grokEnd(s, 'grok-9.6')], mine = randomUUID();
  kvSet('grok-own', [...ownSessions(), mine]);
  const no = [await make(talk, { session_kind: 'subagent' }), await make(talk, { hidden: true }), await make(() => []), await make(talk, { id: mine })];
  for (const c of no) assert.equal(q('SELECT 1 FROM chats WHERE id = ?').get(c.id), undefined);
  const yes = await make(talk, { session_kind: 'headless', reasoning_effort: 'low' });
  assert.equal((await open(yes.id)).model.noted.level, 'low', 'what you asked with “grok -p” is yours');
  fs.writeFileSync(path.join(yes.dir, 'summary.json'), JSON.stringify(grokSummary(yes.sid, '/tmp', 'A new name', 'grok-9.6', Date.now()))); await syncGrok();
  assert.equal((await open(yes.id)).chat.title, 'A new name'); assert.equal(await syncGrok(), 0, 'nothing is read twice');
  kvSet('grok-own', ownSessions().filter((x) => x !== mine)); fs.rmSync(no[3].dir, { recursive: true });
});
test('its week shows as a ring; without a sign-in there is none', async () => {
  const p = async () => (await a.get('state')).providers.grok;
  let g = await p();
  assert.equal(g.here, true); assert.equal(g.status.plan, 'SuperGrok'); assert.equal(g.status.account, 'you@example.com'); assert.deepEqual(g.limits.map((l) => [l.label, l.left]), [['Weekly', 69]]);
  assert.deepEqual(g.status.models.map((m) => m.name), ['Grok 9.6', 'Grok 9.5']);
  world({ week: 0, plan: 'supergrok_heavy' }); await check(); g = await p();
  assert.equal(g.limits[0].left, 100, 'a week that nobody used yet'); assert.equal(g.status.plan, 'SuperGrok Heavy');
  world({ unconfirmed: true }); await check(); g = await p();
  assert.equal(g.status.state, 'ready'); assert.match(g.status.limitsError, /can’t be reached/); assert.equal(g.limits[0].left, 100, 'the last known number stays');
  world({}); process.env.ACC_FAKE_SIGNED_OUT = 'grok';
  try { await check(); g = await p(); assert.equal(g.status.state, 'signed-out'); assert.equal(g.status.models.length, 2, 'its models are known all the same'); } finally { delete process.env.ACC_FAKE_SIGNED_OUT; }
  await check(); assert.equal((await p()).status.state, 'ready');
});
test('a chat goes on as the same chat, and your text is never an argument', async () => {
  const c = (await chats()).find((x) => x.title === 'Faster import for big files'), n = a.calls().length, text = 'Yes, measure it. $(touch x) --help', before = texts(await open(c.id));
  await a.post('chat/may', { id: c.id, may: 'all' });
  const { id } = await a.post('chat/say', { id: c.id, text });
  assert.equal(id, c.id);
  const d = await settled(c.id), [call] = calls(n);
  assert.deepEqual(texts(d).slice(before.length), [`you: ${text}`, 'ai: I’ll measure it, so we know instead of guessing.', 'ai: With 5 million rows it takes 19 seconds and stays under 90 MB of memory. So it grows with the file, but the memory doesn’t.']);
  assert.equal(call.prompt, text); assert.ok(!call.args.some((x) => x.includes('touch'))); assert.deepEqual(after(call.args, '-r'), [c.id.slice(5)]); assert.ok(call.args.includes('--always-approve')); assert.ok(!call.args.includes('--deny'), 'you allow everything');
  assert.equal(fs.existsSync(after(call.args, '--prompt-file')[0]), false, 'the file with your text is gone'); assert.equal(fs.existsSync(path.join(c.cwd, 'bench.py')), true);
  assert.equal((await chats()).filter((x) => x.id === c.id).length, 1); assert.equal(q('SELECT COUNT(*) n FROM usage WHERE chat_id = ?').get(c.id).n, 2, 'each turn is counted once');
  assert.equal(d.chat.title, c.title);
});
test('what it may do in a chat is up to you', async () => {
  const c = (await chats()).find((x) => x.title === 'Faster import for big files');
  for (const [may, words] of [['read', /only read in this chat/], ['edit', /can’t run it in this chat/], ['run', /can’t run it in this chat/]]) {
    const n = a.calls().length;
    await a.post('chat/may', { id: c.id, may }); await a.post('chat/say', { id: c.id, text: `Measure it again, ${may}` });
    const d = await settled(c.id), { args } = calls(n)[0];
    assert.match(d.messages.at(-1).text, words); assert.ok(after(args, '--deny').includes('Bash')); assert.equal(after(args, '--deny').includes('Edit'), may === 'read');
    if (may !== 'read') assert.deepEqual(after(args, '--allow'), [`Edit(${c.cwd}/**)`, `Write(${c.cwd}/**)`]);
  }
  await a.post('chat/may', { id: c.id, may: 'all' });
  // In a new chat it's in its closed box, and there it may run commands.
  assert.deepEqual(grokLimits('run', '/p', false).slice(0, 3), ['--always-approve', '--sandbox', 'workspace']); assert.ok(!grokLimits('run', '/p', false).includes('Bash')); assert.deepEqual(grokLimits('all', '/p', false), ['--always-approve']);
});
test('model and level: only what you picked is said, and the chat keeps it', async () => {
  const c = (await chats()).find((x) => x.title === 'Faster import for big files'), n = a.calls().length;
  const say = async (text) => { await a.post('chat/say', { id: c.id, text }); await settled(c.id); };
  await say('One'); await a.post('chat/pick', { id: c.id, model: 'grok-9.5', level: 'low' }); await say('Two'); await say('Three');
  const said = calls(n).map(({ args }) => [after(args, '-m')[0], after(args, '--effort')[0]]);
  assert.deepEqual(said[0], [undefined, undefined]); assert.deepEqual(said[1], ['grok-9.5', 'low']);
  const d = await open(c.id); assert.deepEqual(d.model.noted, { model: 'grok-9.5', level: 'low' }); assert.equal(d.model.picked, null, 'the chat itself says so now');
  world({ refuses: 'grok-9.6' }); await a.post('chat/pick', { id: c.id, model: 'grok-9.6', level: '' }); await a.post('chat/say', { id: c.id, text: 'Four' });
  const bad = await until(async () => { const x = await open(c.id); return x.turns.find((t) => t.state === 'failed'); });
  assert.match(bad.error, /Grok 9\.6/); world({}); await a.post('chat/drop', { id: c.id, turn: bad.id }); await a.post('chat/pick', { id: c.id, model: 'grok-9.5', level: 'low' });
});
test('open in one of Grok’s windows: the app says so first', async () => {
  const c = (await chats()).find((x) => x.title === 'Faster import for big files'), list = path.join(process.env.GROK_HOME, 'active_sessions.json');
  q('UPDATE chats SET updated_at = ? WHERE id = ?').run(Date.now() - 600_000, c.id);
  fs.writeFileSync(list, JSON.stringify([{ session_id: c.id.slice(5), pid: process.ppid, cwd: c.cwd }]));
  assert.equal((await open(c.id)).elsewhere, 'open');
  fs.writeFileSync(list, JSON.stringify([{ session_id: c.id.slice(5), pid: 2 ** 22 + 7, cwd: c.cwd }]));
  assert.equal((await open(c.id)).elsewhere, null, 'that window crashed long ago');
  fs.rmSync(list);
});
test('a used-up week waits for the reset, and money doesn’t', async () => {
  const c = (await chats()).find((x) => x.title === 'Faster import for big files'), back = Date.now() + 3 * 3600_000;
  world({ out: back }); await a.post('chat/say', { id: c.id, text: 'And with 10 million rows?' });
  const d = await until(async () => { const x = await open(c.id); return x.again && x; });
  await until(async () => Math.abs((await open(c.id)).again.at - back) < 120_000);
  assert.deepEqual(d.again.providers, ['grok']);
  world({}); await check(); await a.post('again/now', { kind: 'chat', id: c.id });
  const done = await until(async () => { const x = await open(c.id); return !x.turns.length && !x.again && x; });
  assert.equal(texts(done).filter((t) => t === 'you: And with 10 million rows?').length, 1); assert.match(done.messages.at(-1).text, /With 5 million rows/);
  const wrapped = (status, m) => `Internal error: ${JSON.stringify({ message: `API error (status ${status}): ${m}`, http_status: parseInt(status, 10) }, null, 2)}`;
  assert.equal(grokError(wrapped('403 Forbidden', 'permission-denied: You have run out of credits.')), 'You have run out of credits.');
  assert.equal(grokError(wrapped('500 Internal Server Error', 'It “broke”\nhere')), 'It “broke”');
  assert.ok(limitStop('grok', grokError(wrapped('402 Payment Required', 'Please top up.')))); assert.ok(limitStop('grok', 'You’ve hit the rate limit for your plan. Upgrade your account or try again later.'));
  assert.equal(limitStop('grok', 'You’ve hit your team’s API rate limit. Ask an admin.'), null); assert.equal(limitStop('grok', 'Model is temporarily overloaded.'), null);
  const kept = q("SELECT * FROM limits WHERE provider = 'grok'").all(); q("DELETE FROM limits WHERE provider = 'grok'").run();
  assert.equal(limitStop('grok', 'You have run out of credits or need a subscription.'), null, 'without a plan, waiting doesn’t help'); assert.ok(kept.length); await check();
});
test('a chat that stopped at the limit in Grok’s own window is recognized', async () => {
  const stopped = (error, stop_reason) => (s) => [grokUser(s, 'Go', 0, 'grok-9.6'), grokEnd(s, 'grok-9.6', {}, Date.now(), { stop_reason, error })];
  const week = await make(stopped({ code: -32003, message: 'Rate limited', data: 'API error (status 429 Too Many Requests): You have used your weekly limit.' }, 'rate_limit'));
  const paid = await make(stopped({ code: -32603, message: 'Internal error', data: { message: 'API error (status 402 Payment Required): You have run out of credits.', http_status: 402 } }, 'error'));
  const other = await make(stopped({ code: -32603, message: 'Internal error', data: { message: 'API error (status 500): Oh no', http_status: 500 } }, 'error'));
  assert.equal(stoppedAtLimit('grok', week.sid).provider, 'grok'); assert.equal(stoppedAtLimit('grok', paid.sid).provider, 'grok'); assert.equal(stoppedAtLimit('grok', other.sid), null);
  await week.add(grokUser(week.sid, 'Go on', 1, 'grok-9.6')); assert.equal(stoppedAtLimit('grok', week.sid), null, 'you went on yourself');
});
test('in a group it has a seat like the others, and leaves nothing behind', async () => {
  const n = a.calls().length, project = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id, before = (await chats()).length;
  const seats = [{ provider: 'claude', role: 'planner' }, { provider: 'grok', role: 'researcher', model: 'Grok 9.5', level: 'medium' }];
  process.env.ACC_FAKE_TALK = '1';
  const { id } = await a.post('rooms', { seats, lead: 'grok', projectId: project, text: WORK }), r = await a.idle(id); delete process.env.ACC_FAKE_TALK;
  assert.deepEqual(r.messages.map((m) => `${m.author}:${m.stage || ''}`), ['you:', 'claude:opening', 'grok:opening', 'claude:discussion', 'grok:discussion', 'claude:pass', 'grok:final']);
  assert.ok(r.messages.every((m) => m.status === 'done' && (m.text || m.stage === 'pass'))); assert.match(r.messages.at(-1).text, /^I changed `src\/logger\.c`/); assert.deepEqual(r.messages.at(-1).detail.after.map((f) => f.file), ['src/logger.c']);
  const mine = calls(n); assert.equal(mine.length, 3); assert.ok(mine[0].args.includes('read-only') || after(mine[0].args, '--deny').includes('Edit'), 'it only reads while the others talk'); assert.deepEqual(after(mine[0].args, '-m'), ['grok-9.5']); assert.deepEqual(after(mine[0].args, '--effort'), ['medium']);
  assert.ok(!mine.at(-1).args.includes('--deny')); assert.ok(mine.every((c) => !c.args.some((x) => /pressure logger/.test(x))));
  assert.deepEqual(ownSessions(), []); for (const c of mine) assert.equal(folder(after(c.args, '-s')[0]), undefined);
  await syncGrok(); assert.equal((await chats()).length, before); assert.deepEqual(fs.readdirSync(path.join(process.env.ACC_HOME, 'asked')), []);
  await a.post('room/say', { id, text: '@Grok which card would you buy?' });
  assert.deepEqual((await a.idle(id)).messages.slice(r.messages.length).map((m) => m.author), ['you', 'grok']);
});
test('what a crash left behind goes with the next question', async () => {
  const lost = await make((s) => [grokUser(s, 'Half a question', 0, 'grok-9.6')], { id: randomUUID() });
  q('DELETE FROM chats WHERE id = ?').run(lost.id); kvSet('grok-own', [lost.sid, 'gone-already']);
  await a.idle((await a.post('rooms', { seats: [{ provider: 'grok', role: 'critic' }], lead: 'grok', text: WORK })).id);
  assert.equal(folder(lost.sid), undefined); assert.deepEqual(kvGet('grok-own'), []);
});
test('without Grok on this computer the app looks as before', async () => {
  const { grok } = (await a.get('state')).settings.binPaths, had = process.env.PATH, early = checkProvider('grok'); // still on its way when the program goes
  await a.post('settings', { binPaths: { grok: '' } }); process.env.PATH = path.dirname(process.execPath);
  const { providerBin } = await import('../server/cli.mjs');
  try {
    if (providerBin('grok')) return; // the real one is installed here
    assert.ok(q("UPDATE chats SET provider = 'nobody' WHERE provider = 'grok'").run().changes);
    await check(); assert.equal((await early).state, 'ready', 'that one saw it as it was before');
    const s = await a.get('state'); assert.equal(s.providers.grok.here, false); assert.equal(s.providers.grok.status.state, 'missing'); assert.equal(s.providers.claude.here, true);
    assert.deepEqual(Object.keys((await a.get('live')).limits), ['claude', 'chatgpt', 'gemini']); assert.deepEqual(Object.keys((await a.get('usage?days=7')).days[0]), ['day', 'claude', 'chatgpt', 'gemini']);
    q("UPDATE chats SET provider = 'grok' WHERE provider = 'nobody'").run();
    assert.equal((await a.get('state')).providers.grok.here, true, 'its old chats keep it in the app');
  } finally { process.env.PATH = had; await a.post('settings', { binPaths: { grok } }); }
  await check(); assert.deepEqual(Object.keys((await a.get('live')).limits), ['claude', 'chatgpt', 'gemini', 'grok'], 'and back again');
});
test('one from the summer is too old, and is updated by itself', async () => {
  world({ version: '0.2.93', update: { to: '1.0.116' } }); const s = await check();
  assert.equal(s.state, 'outdated'); assert.equal(s.version, '0.2.93');
  await until(async () => (await a.get('state')).providers.grok.status.state === 'ready'); assert.equal((await a.get('state')).providers.grok.status.version, '1.0.116');
  world({});
});
