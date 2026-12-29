import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { place } from '../server/turns.mjs';
import { SLOW, app, tmp, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

// At first the AIs may do everything. Most tests here look at a chat with less than that; the last ones at everything.
const atFirst = (await a.get('state')).settings.may;
await a.post('settings', { may: 'edit' });

const find = async (title) => (await a.get('chats?limit=200')).chats.find((c) => c.title === title);
const open = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
/** Everything the app draws, in order, the way Talk.swift does it: the chat, plus what your turns add to it for now.
 *  keys: a Map kept from one drawing to the next. A text keeps its key when it moves from the turn into the chat, so it stays where it is instead of being drawn again. */
function compose(messages, turns, keys = new Map()) {
  const out = [], hidden = new Set(), first = messages[0]?.seq ?? 0;
  for (const turn of turns) {
    const p = place(turn, messages), end = turn.state === 'working' ? Infinity : p.at;
    if (!p.you && turn.afterSeq < first - 1) continue; // further up than what's loaded
    if (p.you) keys.set(p.you.seq, `y${turn.id}`);
    p.replies.forEach((m, i) => keys.set(m.seq, `t${turn.id}-${i}`));
    for (const m of p.echo) hidden.add(m.seq);
    if (!p.you) out.push({ key: `y${turn.id}`, role: 'user', text: turn.text, ts: turn.at, at: turn.state === 'working' ? end : turn.afterSeq });
    p.left.forEach((text, i) => out.push({ key: `t${turn.id}-${p.replies.length + i}`, role: 'assistant', text, ts: null, at: end }));
    if (turn.state !== 'done') out.push({ key: `n${turn.id}`, turn, sent: !!p.you, begun: p.replies.length > 0, at: end });
  }
  const chat = messages.filter((m) => !hidden.has(m.seq)).map((m) => ({ key: keys.get(m.seq) || `m${m.seq}`, role: m.role, text: m.text, ts: m.ts, seq: m.seq, at: m.seq }));
  // Sorting keeps the order of equals, so a turn's own texts follow the message they belong to.
  return [...chat, ...out].sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
}
/** The texts you see, in order. */
const page = (d) => compose(d.messages, d.turns).filter((i) => !i.turn).map((i) => `${i.role === 'user' ? 'you' : 'ai'}: ${i.text}`);
const idle = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
const calls = (from = 0) => a.calls().slice(from);
/** Sends a message and looks at the page all the time until the turn is over: nothing may show twice, vanish or change places. */
async function sayAndWatch(id, text, more) {
  const before = page(await open(id));
  const { id: to } = await a.post('chat/say', { id, text, ...more });
  let last = [], looks = 0;
  const seen = await until(async () => {
    const d = await open(to), now = page(d);
    assert.deepEqual(now.slice(0, before.length), before, 'what was there stays');
    assert.equal(now.filter((t) => t === `you: ${text}`).length, 1, 'your message shows once, at any moment');
    assert.equal(new Set(now.slice(before.length)).size, now.length - before.length, `nothing shows twice: ${JSON.stringify(now.slice(before.length))}`);
    assert.ok(now.length >= last.length, 'nothing vanishes');
    last.forEach((t, i) => assert.ok(now[i].startsWith(t) || i === last.length - 1, 'texts only grow'));
    last = now; looks++;
    return !d.turns.length && d;
  }, 20_000);
  assert.ok(looks > 2);
  return { to, d: seen, fresh: page(seen).slice(before.length) };
}
const slowly = async (speed, fn) => { process.env.ACC_FAKE_SPEED = String(speed); try { return await fn(); } finally { process.env.ACC_FAKE_SPEED = '0.01'; } };

test('which texts of a turn are in the chat already', () => {
  const t = { id: 1, state: 'working', text: 'Fix it', afterSeq: 2, parts: ['One', 'Tw'] }, m = (seq, role, text) => ({ seq, role, text });
  const old = [m(1, 'user', 'Hi'), m(2, 'assistant', 'Hello')];
  assert.deepEqual(place(t, old).left, ['One', 'Tw']);
  assert.deepEqual(place(t, [...old, m(3, 'user', 'Fix it'), m(4, 'assistant', 'One')]).left, ['Tw']);
  assert.deepEqual(place(t, [...old, m(3, 'user', 'Fix it'), m(4, 'assistant', 'One'), m(5, 'assistant', 'Two')]).left, [], 'the file can be ahead of the stream');
  const failed = { ...t, state: 'failed', error: 'Limit reached.', parts: [] };
  assert.equal(place(failed, [...old, m(3, 'user', 'Something from another window')]).you, null, 'your text isn’t lost');
  assert.deepEqual(place(failed, [...old, m(3, 'user', 'Fix  it\n'), m(4, 'assistant', 'Limit reached.')]).echo.length, 1);
  const keys = new Map();
  const live = compose(old, [t], keys).map((i) => i.key), later = compose([...old, m(3, 'user', 'Fix it'), m(4, 'assistant', 'One'), m(5, 'assistant', 'Two')], [], new Map(keys)).length;
  assert.deepEqual(live, ['m1', 'm2', 'y1', 't1-0', 't1-1', 'n1']); assert.equal(later, 5);
});

test('Claude Code: the same chat goes on in its own folder, and each text shows once', async () => {
  const c = await find('Tests for the CSV importer'), n = calls().length, lines = () => fs.readFileSync(execFileSync('find', [path.join(a.dir, 'claude'), '-name', `${c.id.slice(12)}.jsonl`]).toString().trim(), 'utf8').trim().split('\n').length;
  const before = lines(), text = 'Return an empty table. $(touch x) --help';
  assert.equal((await open(c.id)).may, 'edit', 'may change files, but not run commands');
  const { to, fresh, d } = await slowly(0.15, () => sayAndWatch(c.id, text));
  assert.equal(to, c.id);
  assert.equal(fresh[0], `you: ${text}`);
  assert.equal(fresh.length, 3); assert.match(fresh[1], /empty table, so/); assert.match(fresh[2], /haven’t run the tests/);
  assert.equal(d.chat.status, 'waiting'); assert.ok(lines() > before, 'the tool’s own file has it');
  const call = calls(n).find((x) => x.args.includes('--resume'));
  assert.equal(call.prompt, text); assert.ok(!call.args.some((x) => x.includes('touch')), 'your text is never an argument');
  assert.equal(call.args[call.args.indexOf('--resume') + 1], c.id.slice(12));
  assert.equal(call.args[call.args.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write,Skill,ToolSearch'); assert.equal(call.args[call.args.indexOf('--allowedTools') + 1], 'Skill', 'before it uses a connector, it asks'); assert.equal(call.args[call.args.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(!call.args.some((x) => /dangerous|bypass|no-session/.test(x))); assert.deepEqual(call.keys, []);
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(c.cwd)); assert.match(fs.readFileSync(path.join(c.cwd, 'importer.py'), 'utf8'), /DictReader/);
});
test('Claude asks before it runs a command, and your answer counts', async () => {
  const c = await find('Tests for the CSV importer');
  for (const yes of [true, false]) {
    await a.post('chat/say', { id: c.id, text: `Run the tests, ${yes}`, may: 'run' });
    const d = await until(async () => { const x = await open(c.id); return x.turns[0]?.ask && x; });
    assert.deepEqual([d.turns[0].ask.verb, d.turns[0].ask.what, d.turns[0].ask.why], ['run', 'python -m pytest', 'Run all 14 tests']);
    await until(async () => (await open(c.id)).chat.status === 'waiting');
    await a.post('chat/answer', { id: c.id, ask: d.turns[0].ask.id, yes });
    await assert.rejects(a.post('chat/answer', { id: c.id, ask: d.turns[0].ask.id, yes }), /no longer open/);
    assert.match(page(await idle(c.id)).at(-1), yes ? /all 14 tests pass/ : /haven’t run the tests/);
  }
  assert.equal((await open(c.id)).may, 'run', 'the choice is remembered for this chat');
  assert.equal((await open((await find('Rename the calibration constants')).id)).may, 'edit', 'and only for this one');
});
test('Codex: the same chat, in its closed box, also out of the archive', async () => {
  const c = await find('Read files with a semicolon'), n = calls().length;
  assert.equal(c.status, 'done'); assert.equal((await open(c.id)).archived, true);
  const used = async () => (await a.get('usage?days=14')).days.reduce((s, x) => s + x.chatgpt, 0), was = await used();
  const { fresh, d } = await slowly(0.15, () => sayAndWatch(c.id, 'And tabs?'));
  assert.equal(fresh.length, 2); assert.equal(d.archived, false); assert.equal(d.chat.status, 'waiting');
  assert.equal((await used()) - was, 1300, 'counted once, from the chat’s own file');
  const args = calls(n).filter((x) => x.args.includes('resume')).at(-1).args;
  assert.deepEqual(args.slice(-3), ['resume', c.id.slice(6), '-']);
  assert.equal(args[args.indexOf('-s') + 1], 'workspace-write'); assert.ok(args.includes('--ignore-user-config')); assert.ok(args.includes('approval_policy=never')); assert.ok(!args.includes('--ephemeral'));
});
test('Codex: internet for commands only when you allow commands, and changed files', async () => {
  const c = await find('Add retry to the sensor upload'), n = calls().length;
  const { fresh } = await sayAndWatch(c.id, 'Yes, keep them.', { may: 'run' });
  assert.match(fresh.at(-1), /pending/); assert.ok(fs.existsSync(path.join(c.cwd, 'src', 'upload.c')));
  assert.ok(calls(n).at(-1).args.includes('sandbox_workspace_write.network_access=true'));
});
test('Antigravity: the same chat stays in the list', async () => {
  const c = await find('Photo page for the club'), n = calls().length;
  const { fresh, d } = await slowly(0.15, () => sayAndWatch(c.id, 'The captions are in captions.txt.'));
  assert.equal(fresh.length, 3); assert.equal(d.chat.id, c.id); assert.ok(await find('Photo page for the club'), 'still in the list');
  const { args } = calls(n).at(-1);
  assert.deepEqual(args.slice(0, 2), ['--conversation', c.id.slice(12)]); assert.ok(!args.some((x) => /dangerous/.test(x)));
  assert.ok((await a.get('usage?days=7')).models.some((m) => m.source === 'antigravity' && m.input === 1400), 'each step of this turn, not the total of the chat');
});
test('“Only read” takes the tools for changes away', async () => {
  const n = calls().length;
  for (const t of ['Tests for the CSV importer', 'Add retry to the sensor upload', 'Photo page for the club']) assert.match((await sayAndWatch((await find(t)).id, `Look only at ${t}`, { may: 'read' })).fresh.at(-1), /only read/);
  const [cl, cx, ag] = calls(n).map((x) => x.args);
  assert.equal(cl[cl.indexOf('--tools') + 1], 'Read,Glob,Grep,Skill,ToolSearch'); assert.ok(!cl.includes('acceptEdits')); assert.ok(cx.includes('--ignore-user-config') && !cx.some((x) => /approve/.test(x)), 'Codex can’t ask, so its apps stay out');
  assert.equal(cx[cx.indexOf('-s') + 1], 'read-only'); assert.ok(!ag.includes('accept-edits'));
  await assert.rejects(a.post('chat/say', { id: (await find('Photo page for the club')).id, text: 'x', may: 'everything' }), /Pick what/);
});

test('“Everything, without asking” is how the app starts: all three work without a question, and a chat follows Settings', async () => {
  assert.equal(atFirst, 'all'); await a.post('settings', { may: 'all' });
  const [cl, cx, ag] = await Promise.all(['Tests for the CSV importer', 'Add retry to the sensor upload', 'Photo page for the club'].map(find)), n = calls().length;
  try {
    await a.post('chat/may', { id: cl.id, may: 'read' }); assert.equal((await open(cl.id)).may, 'read', 'your choice for one chat stays');
    for (const c of [cl, cx, ag]) await a.post('chat/may', { id: c.id, may: 'all' });
    const said = await Promise.all([cl, cx, ag].map(async (c) => { await a.post('chat/say', { id: c.id, text: `Do it all in ${c.title}` }); const asked = await until(async () => { const d = await open(c.id); return d.turns[0]?.ask ? 'asked' : !d.turns.length && 'no'; }); return [asked, page(await idle(c.id)).at(-1)]; }));
    assert.deepEqual(said.map((x) => x[0]), ['no', 'no', 'no']); assert.match(said[0][1], /all 14 tests pass/); assert.match(said[1][1], /tests pass/);
    const args = (id) => calls(n).findLast((x) => x.id === id && /Do it all/.test(x.prompt)).args, after = (list, k) => list[list.indexOf(k) + 1];
    const one = args('claude'), two = args('chatgpt'), three = args('gemini');
    assert.equal(after(one, '--permission-mode'), 'bypassPermissions'); assert.equal(after(one, '--tools'), 'Read,Glob,Grep,Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Skill,ToolSearch'); assert.ok(!one.includes('--strict-mcp-config'), 'its connectors are on'); assert.equal(after(one, '--disallowedTools'), 'mcp__claude_ai_AI_Command_Center', 'but not the app’s own mailbox');
    assert.equal(after(two, '-s'), 'danger-full-access'); assert.ok(two.includes('approval_policy=never')); assert.ok(!two.some((x) => /network_access/.test(x)));
    assert.ok(three.includes('--dangerously-skip-permissions')); assert.ok(!three.includes('--sandbox')); assert.deepEqual(JSON.parse(fs.readFileSync(after(three, '--settings'), 'utf8')), { agentMode: 'accept-edits', permissions: {} });
    // The same as in Settings isn't a choice of its own.
    await a.post('settings', { may: 'read' }); assert.deepEqual(await Promise.all([cl, cx, ag].map(async (c) => (await open(c.id)).may)), ['read', 'read', 'read']);
    await assert.rejects(a.post('settings', { may: 'more' }), /Pick what the AIs may do/);
  } finally { await a.post('settings', { may: 'edit' }); }
});
test('Delivered, then Read, once the AI has your message', async () => {
  const c = await find('Tests for the CSV importer');
  await slowly(1, async () => {
    await a.post('chat/say', { id: c.id, text: 'Did you get this?' });
    const first = (await open(c.id)).turns[0]; assert.deepEqual([first.read, first.parts], [false, []]);
    const got = await until(async () => { const t = (await open(c.id)).turns[0]; return t?.read && t; }); assert.deepEqual(got.parts, [], 'before the first word');
    await a.post('chat/stop', { id: c.id });
  });
  const d = await idle(c.id); await a.post('chat/drop', { id: c.id, turn: d.turns.at(-1).id });
});
test('a question makes the chat new until you’ve answered, also while you look at it', async () => {
  const c = await find('Tests for the CSV importer'), row = async () => (await find(c.title)).unread;
  await a.post('chat/read', { id: c.id, on: true }); assert.equal(await row(), false);
  await a.post('chat/say', { id: c.id, text: 'Run them again', may: 'run' });
  const d = await until(async () => { const x = await open(c.id); return x.turns[0]?.ask && x; }); await until(row);
  await a.post('chat/answer', { id: c.id, ask: d.turns[0].ask.id, yes: true }); await idle(c.id); assert.equal(await row(), false, 'the reply came while you were looking');
  await a.post('chat/read', { id: c.id, on: false }); await a.post('chat/say', { id: c.id, text: 'And once more', may: 'edit' }); await idle(c.id); assert.equal(await row(), true);
  process.env.ACC_FAKE_FAIL = 'claude'; await a.post('settings', { autoContinue: false });
  try {
    await a.post('chat/read', { id: c.id, on: false }); await a.post('chat/say', { id: c.id, text: 'Will this fail?' }); const e = await idle(c.id);
    assert.equal(e.turns.at(-1).state, 'failed'); assert.equal(await row(), true, 'that there’s no answer is news, too');
    await a.post('chat/read', { id: c.id, on: false }); assert.equal(await row(), false); await a.post('chat/drop', { id: c.id, turn: e.turns.at(-1).id });
  } finally { process.env.ACC_FAKE_FAIL = ''; await a.post('settings', { autoContinue: true }); }
});

test('a chat from a website carries on as a new chat in the app', async () => {
  const c = await find('Compare beam cross-sections'), old = page(await open(c.id)), n = calls().length, count = (await a.get('chats')).counts.all;
  assert.equal((await open(c.id)).same, false);
  const { to, d, fresh } = await slowly(0.15, () => sayAndWatch(c.id, 'How thin can the wall be?'));
  assert.match(to, /^app:/); assert.equal(fresh.length, 2); assert.match(fresh[1], /35 times/);
  assert.deepEqual([d.chat.source, d.chat.provider, d.chat.title, d.chat.status], ['app', 'chatgpt', c.title, 'waiting']);
  assert.deepEqual([d.from.id, d.from.source, d.from.seq, d.from.clipped], [c.id, 'chatgpt-export', 2, false]);
  const before = await open(c.id);
  assert.deepEqual(page(before), old, 'the old chat stays as it was'); assert.equal(before.next, to);
  assert.equal((await a.get('chats')).counts.all, count + 1); assert.equal((await a.get('chats?search=35%20times')).chats[0].id, to);
  // The whole conversation goes along, over stdin, without any folder.
  await a.post('chat/say', { id: to, text: 'And in aluminium?' }); await idle(to);
  const { prompt, args } = calls(n).at(-1);
  for (const t of ['Same cross-section area', 'How thin can the wall be?', 'And in aluminium?', '35 times']) assert.ok(prompt.includes(t), t);
  assert.ok(args.includes('--ephemeral')); assert.ok(!args.includes('resume')); assert.equal(args[args.indexOf('-s') + 1], 'read-only');
  assert.ok((await a.get('usage?days=7')).models.some((m) => m.source === 'app' && m.provider === 'chatgpt' && m.replies === 2));
  // Another message from the old chat goes to the same new one.
  assert.equal((await a.post('chat/say', { id: c.id, text: 'One more' })).id, to); await idle(to);
});
test('a very long chat: the newest part wins, and it says so', async () => {
  const { addMessages, summarize, upsertChat } = await import('../server/store.mjs'), { conversation } = await import('../server/continue.mjs');
  upsertChat({ id: 'claude-live:long', provider: 'claude', source: 'claude-live', nativeId: 'long', title: 'Long one', updatedAt: Date.now() });
  addMessages('claude-live:long', Array.from({ length: 60 }, (_, i) => ({ mid: `${i}`, role: i % 2 ? 'assistant' : 'user', text: `Part ${i}. ${'word '.repeat(600)}`, ts: Date.now() }))); summarize('claude-live:long');
  const { id } = await a.post('chat/say', { id: 'claude-live:long', text: 'What did we decide?' }), d = await idle(id), p = conversation(id);
  assert.equal(d.from.clipped, true);
  assert.ok(p.length < 63_000 && p.includes('What did we decide?') && p.includes('Part 59.') && !p.includes('Part 3.')); assert.match(p, /only its newest part/); assert.match(p, /short version/);
});

test('when it fails your text stays, the reason shows once, and trying again doesn’t repeat it', async () => {
  for (const [ai, title] of [['claude', 'Rename the calibration constants'], ['chatgpt', 'Build the firmware on every push'], ['gemini', 'Photo page for the club'], ['claude', 'Shorter abstract for the poster']]) {
    const c = await find(title); process.env.ACC_FAKE_FAIL = ai;
    const { id } = await a.post('chat/say', { id: c.id, text: `Go on with ${title}` });
    const d = await idle(id), before = page(d);
    process.env.ACC_FAKE_FAIL = '';
    assert.equal(d.turns.length, 1); assert.equal(d.turns[0].state, 'failed'); assert.match(d.turns[0].error, /resets|try again at/i);
    assert.equal(before.at(-1), `you: Go on with ${title}`, 'the reason isn’t shown as an answer too'); assert.equal(d.again.turn, d.turns[0].id, 'it waits for the reset');
    await a.post('chat/retry', { id, turn: d.turns[0].id });
    const after = await idle(id);
    assert.deepEqual(after.turns, []); assert.deepEqual(page(after).slice(0, -1).slice(0, before.length), before); assert.equal(page(after).filter((t) => t === before.at(-1)).length, 1); assert.ok(page(after).length > before.length);
  }
});
test('stop ends the turn at once, keeps what was written, and it can go on', async () => {
  const c = await find('Tests for the CSV importer');
  await slowly(1, async () => {
    await a.post('chat/say', { id: c.id, text: 'Start, then stop', may: 'edit' });
    await assert.rejects(a.post('chat/say', { id: c.id, text: 'Too early' }), /still answering/);
    await until(async () => (await open(c.id)).turns[0]?.parts[0]?.length > 20);
    assert.equal((await open(c.id)).chat.status, 'working');
    const t = Date.now(); await a.post('chat/stop', { id: c.id });
    const d = await idle(c.id);
    assert.ok(Date.now() - t < 2500 * SLOW); assert.equal(d.turns[0].state, 'stopped'); assert.equal(d.chat.status, 'waiting');
    assert.match(page(d).at(-1), /^ai: I’ll return/); assert.equal(page(d).at(-2), 'you: Start, then stop');
  });
  const { turns } = await open(c.id); await a.post('chat/retry', { id: c.id, turn: turns[0].id });
  const d = await idle(c.id); assert.equal(page(d).filter((t) => t === 'you: Start, then stop').length, 1); assert.deepEqual(d.turns, []);
});
test('several chats at once', async () => {
  const list = await Promise.all(['Rename the calibration constants', 'Build the firmware on every push', 'Photo page for the club'].map(find));
  await Promise.all(list.map((c) => a.post('chat/say', { id: c.id, text: 'All together now' })));
  for (const c of list) assert.ok(page(await idle(c.id)).includes('you: All together now'));
});

test('a chat that is busy or open in another window', async () => {
  const c = await find('Tests for the CSV importer'), sid = c.id.slice(12), dir = path.join(a.dir, 'claude', 'sessions');
  // A real program that calls itself Claude, as another window would be.
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'claude'], { stdio: 'ignore' });
  const window = (status) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${other.pid}.json`), JSON.stringify({ pid: other.pid, sessionId: sid, status })); };
  window('busy'); assert.equal((await open(c.id)).elsewhere, 'busy');
  await assert.rejects(a.post('chat/say', { id: c.id, text: 'Hello?' }), /working in this chat in another window/);
  window('idle'); assert.equal((await open(c.id)).elsewhere, 'open');
  other.kill(); await until(async () => (await open(c.id)).elsewhere === null);
  const x = await find('Add retry to the sensor upload'), lock = path.join(a.dir, 'codex', 'thread-writer-locks', `${x.id.slice(6)}.lock`);
  fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, ''); assert.equal((await open(x.id)).elsewhere, 'open'); fs.rmSync(lock);
  await assert.rejects(a.post('chat/say', { id: (await find('Fix the menu that closes too early')).id, text: 'Now?' }), /another window/);
});
test('a missing folder or chat gets a plain message, and it can carry on as a new chat', async () => {
  const c = await find('Build the firmware on every push'); fs.renameSync(c.cwd, `${c.cwd}-moved`);
  await a.post('chat/say', { id: c.id, text: 'Anyone here?' });
  const d = await idle(c.id); fs.renameSync(`${c.cwd}-moved`, c.cwd);
  assert.match(d.turns[0].error, /folder of this chat can’t be found/); assert.equal(d.turns[0].gone, true); assert.equal(page(d).at(-1), 'you: Anyone here?');
  const { id } = await a.post('chat/say', { id: c.id, text: 'Anyone here?', fresh: true }); await a.post('chat/drop', { id: c.id, turn: d.turns[0].id });
  assert.match(id, /^app:/); assert.ok(page(await idle(id)).includes('you: Anyone here?')); assert.deepEqual((await open(c.id)).turns, []);
  const r = await find('Rename the calibration constants'), file = execFileSync('find', [path.join(a.dir, 'claude'), '-name', `${r.id.slice(12)}.jsonl`]).toString().trim();
  fs.renameSync(file, `${file}.gone`); await a.post('chat/say', { id: r.id, text: 'Still there?' });
  const e = await idle(r.id); fs.renameSync(`${file}.gone`, file);
  assert.match(e.turns[0].error, /Claude Code no longer has this chat/); assert.equal(e.turns[0].gone, true);
  await assert.rejects(a.post('chat/say', { id: r.id, text: '  ' }), /Write a message/); await assert.rejects(a.post('chat/say', { id: 'nope', text: 'x' }), /no longer exists/);
});

test('quitting the app also ends the tools, and your message is still there afterwards', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp(), env = { ...process.env, ACC_HOME: path.join(dir, 'home'), ACC_FAKE_SPEED: '20' }, root = path.join(import.meta.dirname, '..');
  // The same code in a program of its own, so it can be closed in the middle of a turn.
  const file = path.join(dir, 'run.mjs');
  fs.writeFileSync(file, `import { settings, saveSettings } from ${JSON.stringify(path.join(root, 'server/config.mjs'))}; saveSettings({ binPaths: { claude: ${JSON.stringify(path.join(root, 'demo/fakes/claude.mjs'))} } });
const { upsertChat, addMessages, summarize } = await import(${JSON.stringify(path.join(root, 'server/store.mjs'))}); const go = await import(${JSON.stringify(path.join(root, 'server/continue.mjs'))});
if (process.argv[2] === 'start') { upsertChat({ id: 'claude-export:q', provider: 'claude', source: 'claude-export', nativeId: 'q', title: 'Q' }); addMessages('claude-export:q', [{ mid: '1', role: 'user', text: 'Hi' }]); summarize('claude-export:q');
  const { id } = await go.say('claude-export:q', 'Long answer please'); process.on('SIGTERM', () => process.exit(0)); console.log(id); setInterval(() => {}, 1000); }
else { console.log(JSON.stringify(go.continued(process.argv[2]))); process.exit(0); }`);
  const p = spawn(process.execPath, [file, 'start'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const id = await new Promise((r) => p.stdout.once('data', (d) => r(String(d).trim())));
  const tools = () => execFileSync('ps', ['-eo', 'pid,ppid,args']).toString().split('\n').filter((l) => l.includes('fakes/claude.mjs') && l.includes('--no-session-persistence')).map((l) => +l.trim().split(/\s+/)[0]);
  const pid = await until(() => tools()[0]);
  p.kill('SIGTERM'); await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  const { turns } = JSON.parse(execFileSync(process.execPath, ['--no-warnings', file, id], { env }).toString());
  assert.equal(turns[0].state, 'stopped'); assert.equal(turns[0].text, 'Long answer please'); assert.match(turns[0].error, /app was closed/);
});
