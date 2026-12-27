import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, SLOW, WORK, app, until } from './helper.mjs';

const a = await app();
const project = (await a.get('state')).projects.find((p) => p.name === 'Sensor logger').id;
// Most tests here look at a group that may change nothing by itself. What it does if you allow everything comes further down.
await a.post('settings', { may: 'edit' });
const order = (r) => r.messages.map((m) => `${m.author}:${m.stage || ''}`);

test('first thoughts, one round of discussion, one final answer', async () => {
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 1, lead: 'chatgpt', text: WORK });
  const r = await a.idle(id);
  assert.deepEqual(order(r), ['you:', 'claude:opening', 'chatgpt:opening', 'gemini:opening', 'claude:discussion', 'chatgpt:discussion', 'gemini:discussion', 'chatgpt:final']);
  assert.ok(r.messages.every((m) => m.status === 'done' && m.text));
  assert.equal(r.stage, null);
});
test('someone with nothing to add passes, and a round where all pass ends the discussion', async () => {
  const two = await a.idle((await a.post('rooms', { seats: SEATS, rounds: 2, lead: 'claude', text: WORK })).id);
  const pass = two.messages.filter((m) => m.stage === 'pass');
  assert.deepEqual(pass.map((m) => [m.author, m.text]), [['gemini', '']]);
  const other = await a.idle((await a.post('rooms', { seats: SEATS, rounds: 3, lead: 'claude', text: 'Pick a colour.' })).id);
  assert.equal(other.messages.filter((m) => m.stage === 'pass').length, 3, 'stops after the first silent round');
  assert.equal(other.messages.at(-1).stage, 'final');
});
test('@name asks only that AI', async () => {
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 0, lead: 'claude', text: WORK });
  const before = (await a.idle(id)).messages.length;
  await a.post('room/say', { id, text: '@Gemini is there a risk we missed?' });
  const added = (await a.idle(id)).messages.slice(before);
  assert.deepEqual(added.map((m) => `${m.author}:${m.stage || ''}`), ['you:', 'gemini:reply']);
});
test('each AI gets its role, the conversation, the folder, and no API key', async () => {
  process.env.ANTHROPIC_API_KEY = 'x'; process.env.OPENAI_API_KEY = 'x'; process.env.GEMINI_API_KEY = 'x';
  const n = a.calls().length;
  const seats = [{ ...SEATS[0], instructions: 'Always check the units.' }, SEATS[1], { provider: 'gemini', role: 'custom', roleName: 'Statistician' }];
  await a.idle((await a.post('rooms', { seats, rounds: 1, lead: 'claude', projectId: project, text: `${WORK} --dangerously-skip-permissions $(touch /tmp/no)` })).id);
  const calls = a.calls().slice(n).filter((c) => c.prompt);
  assert.equal(calls.length, 7);
  for (const c of calls) {
    assert.deepEqual(c.keys, [], `${c.id} must not see API keys`);
    assert.match(c.cwd, /sensor-logger$/);
    assert.ok(!c.args.some((x) => /pressure logger|dangerously/i.test(x)), 'what you type travels over stdin only');
  }
  const first = (id) => calls.find((c) => c.id === id);
  assert.match(first('claude').prompt, /Your role: Planner[\s\S]*Always check the units/);
  assert.match(first('gemini').prompt, /Your role: Statistician/);
  assert.ok(first('claude').args.includes('Read,Glob,Grep'), 'Claude may only read');
  assert.ok(first('claude').args.includes('--no-session-persistence'));
  assert.equal(first('chatgpt').args[first('chatgpt').args.indexOf('-s') + 1], 'read-only');
  assert.match(calls.at(-1).prompt, /\[Gemini\]\n/, 'the last speaker sees what the others said');
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];
});
test('files change only after you ask, and the changed files are listed', async () => {
  const file = path.join(a.dir, 'projects', 'sensor-logger', 'src', 'logger.c');
  const before = fs.readFileSync(file, 'utf8');
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 0, lead: 'claude', projectId: project, text: WORK });
  await a.idle(id);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  const told = a.calls().filter((c) => /decides afterwards whether the result is carried out/.test(c.prompt || ''));
  assert.ok(told.length >= 3 && told.every((c) => /don’t ask the others to/.test(c.prompt)), 'without your leave, nobody is told that it will be done');
  await a.post('room/apply', { id, provider: 'claude' });
  const m = (await a.idle(id)).messages.at(-1);
  assert.equal(m.stage, 'apply');
  assert.deepEqual(m.detail.after.map((f) => f.file), ['src/logger.c']);
  assert.notEqual(fs.readFileSync(file, 'utf8'), before);
  const { id: loose } = await a.post('rooms', { seats: SEATS, rounds: 0, lead: 'claude', text: WORK });
  await a.idle(loose);
  await assert.rejects(a.post('room/apply', { id: loose, provider: 'claude' }), /no project folder/);
});
test('you allow everything: whoever writes the final answer does the work at once, and only then', async () => {
  const file = path.join(a.dir, 'projects', 'sensor-logger', 'src', 'logger.c'), fresh = fs.readFileSync(file, 'utf8');
  const { LOGGER } = await import('../demo/fakes/script.mjs');
  await a.post('settings', { may: 'all' });
  try {
    for (const [lead, free, box] of [['claude', '--permission-mode bypassPermissions', 'Read,Glob,Grep'], ['chatgpt', '-s danger-full-access', '-s read-only'], ['gemini', '--dangerously-skip-permissions', '']]) {
      fs.writeFileSync(file, LOGGER);
      const n = a.calls().length, { id } = await a.post('rooms', { seats: SEATS, rounds: 1, lead, projectId: project, text: WORK });
      const r = await a.idle(id), last = r.messages.at(-1), calls = a.calls().slice(n).filter((c) => c.prompt), line = (c) => c.args.join(' ');
      assert.deepEqual([last.author, last.stage, last.status, last.detail.free, last.detail.after.map((f) => f.file)], [lead, 'final', 'done', true, ['src/logger.c']]);
      assert.notEqual(fs.readFileSync(file, 'utf8'), LOGGER);
      assert.ok(line(calls.at(-1)).includes(free), line(calls.at(-1))); assert.match(calls.at(-1).prompt, /carried out right away[\s\S]*asked you not to change anything/);
      for (const c of calls.slice(0, -1)) { assert.ok(!/bypass|danger/.test(line(c)), 'while several write, they only read'); assert.match(c.prompt, /Don’t change any files/); }
      // Everybody knows who will do the work, so nobody spends the discussion asking the others to.
      const name = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini' }[lead];
      for (const c of calls.slice(0, -1)) assert.ok(c.prompt.includes(c.id === lead ? 'Once it’s over, you carry out what was agreed and check it.' : `Once it’s over, ${name} carries out what was agreed and checks it.`), c.prompt);
      assert.ok(!/Nobody changes files during/.test(calls.at(-1).prompt), 'the final step is where it happens');
      assert.ok(calls.slice(0, -1).filter((c) => c.id === lead).every((c) => line(c).includes(box)));
      // Asked on its own, one AI may work too. Asked together, they don't.
      const before = a.calls().length;
      await a.post('room/say', { id, text: '@Gemini please check it' }); await a.idle(id); await a.post('room/say', { id, text: '@Claude @ChatGPT and you?' }); await a.idle(id);
      const asked = a.calls().slice(before).filter((c) => c.prompt);
      assert.deepEqual(asked.map((c) => /bypass|danger/.test(line(c))), [true, false, false]); assert.match(asked[0].prompt, /do that work now/);
    }
    // One AI alone, and a group without a folder.
    let n = a.calls().length;
    const one = await a.idle((await a.post('rooms', { seats: [SEATS[1]], rounds: 0, lead: 'chatgpt', projectId: project, text: WORK })).id);
    assert.deepEqual(order(one), ['you:', 'chatgpt:reply']); assert.ok(a.calls().slice(n).find((c) => c.prompt).args.includes('danger-full-access'));
    n = a.calls().length; await a.idle((await a.post('rooms', { seats: SEATS, rounds: 0, lead: 'claude', text: WORK })).id);
    assert.ok(a.calls().slice(n).every((c) => !/bypass|danger/.test(c.args.join(' '))), 'without a folder there’s nothing to work on');
  } finally { fs.writeFileSync(file, fresh); await a.post('settings', { may: 'edit' }); }
});
test('one AI out of plan: the others carry on, and it can be asked again', async () => {
  process.env.ACC_FAKE_FAIL = 'claude';
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 1, lead: 'chatgpt', text: WORK });
  const r = await a.idle(id);
  delete process.env.ACC_FAKE_FAIL;
  const failed = r.messages.filter((m) => m.status === 'failed');
  assert.ok(failed.length && failed.every((m) => m.author === 'claude' && /5-hour limit/.test(m.error)));
  assert.equal(r.messages.at(-1).stage, 'final');
  await a.post('room/retry', { id, messageId: failed[0].id });
  const again = (await a.idle(id)).messages;
  assert.ok(!again.some((m) => m.id === failed[0].id));
  assert.equal(again.at(-1).author, 'claude'); assert.equal(again.at(-1).status, 'done');
});
test('stop ends the turn at once and keeps what was written', async () => {
  process.env.ACC_FAKE_SPEED = '2';
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 1, lead: 'claude', text: WORK });
  await until(async () => (await a.get(`room?id=${id}`)).messages.filter((m) => m.status === 'writing').length === 3);
  await assert.rejects(a.post('room/apply', { id, provider: 'claude' }), /./);
  const t = Date.now();
  await a.post('room/stop', { id });
  const r = await a.idle(id);
  process.env.ACC_FAKE_SPEED = '0.01';
  assert.ok(Date.now() - t < 2500 * SLOW, `took ${Date.now() - t} ms`);
  assert.deepEqual([...new Set(r.messages.slice(1).map((m) => m.status))], ['stopped']);
});
test('a group needs an AI and some work', async () => {
  await assert.rejects(a.post('rooms', { seats: [], text: WORK }), /at least one AI/);
  await assert.rejects(a.post('rooms', { seats: SEATS, text: '  ' }), /Describe the work/);
  await assert.rejects(a.post('rooms', { seats: [SEATS[0], SEATS[0]], text: WORK }), /once/);
});
test('deleting a group removes its messages', async () => {
  const { id } = await a.post('rooms', { seats: SEATS, rounds: 0, lead: 'claude', text: WORK });
  await a.idle(id); await a.post('room/delete', { id });
  await assert.rejects(a.get(`room?id=${id}`), /no longer exists/);
  assert.ok(!(await a.get('rooms')).some((r) => r.id === id));
});

test('ChatGPT runs as ChatGPT, whatever Codex is set to, and ends clearly without a connection', async () => {
  const { askAgent } = await import('../server/agents.mjs');
  const { saveSettings } = await import('../server/config.mjs');
  const bin = path.join(a.dir, 'codex-stub.mjs'), say = (body) => fs.writeFileSync(bin, `const has = process.argv.includes('--ignore-user-config'); const out = (o) => console.log(JSON.stringify(o));\n${body}`);
  const old = (await import('../server/config.mjs')).settings().binPaths.chatgpt;
  saveSettings({ binPaths: { chatgpt: bin } });
  try {
    say("out({ type: 'thread.started' }); out({ type: 'item.completed', item: { type: 'error', message: 'a note about a setting' } }); out({ type: 'item.completed', item: { type: 'agent_message', text: has ? 'ChatGPT' : 'another model' } }); out({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 1 } });");
    assert.deepEqual(await askAgent('chatgpt', { prompt: 'hi' }), { text: 'ChatGPT', usage: { input: 6, cached: 4, output: 1 } });
    say("if (has) { console.error(\"error: unexpected argument '--ignore-user-config' found\"); process.exit(2); } out({ type: 'item.completed', item: { type: 'agent_message', text: 'older version' } }); out({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });");
    assert.equal((await askAgent('chatgpt', { prompt: 'hi' })).text, 'older version');
    const seen = [];
    say("out({ type: 'turn.started' }); setInterval(() => out({ type: 'error', message: 'Reconnecting... waiting for network (Connection failed)' }), 50);");
    await assert.rejects(askAgent('chatgpt', { prompt: 'hi', onActivity: (x) => seen.push(x) }), /can’t be reached right now/);
    assert.equal(seen[0], 'Looking for a connection');
  } finally { saveSettings({ binPaths: { chatgpt: old } }); }
});
