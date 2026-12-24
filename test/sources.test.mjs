import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { empty } from './helper.mjs';

const dir = empty();
const { importFile, importJson } = await import('../server/sources/imports.mjs');
const { syncClaudeCode } = await import('../server/sources/claude-code.mjs');
const { syncCodex } = await import('../server/sources/codex.mjs');
const { getChat, listChats } = await import('../server/store.mjs');
const { q } = await import('../server/db.mjs');
const { stepWords } = await import('../server/agents.mjs');
const { antigravityWindows, claudeWindows, codexWindows, limitsFor, recordLimits } = await import('../server/limit-store.mjs');
const put = (f, lines, append) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs[append ? 'appendFileSync' : 'writeFileSync'](f, lines.map((l) => (typeof l === 'string' ? l : `${JSON.stringify(l)}\n`)).join('')); };
const texts = (id) => getChat(id).messages.map((m) => `${m.role}: ${m.text}`);

test('ChatGPT export: follows the branch you last saw, skips hidden and system messages, and imports twice without copies', () => {
  const node = (id, parent, children, role, text, more = {}) => [id, { id, parent, children, message: role && { author: { role }, create_time: 1.76e9, content: { content_type: 'text', parts: [text] }, metadata: {}, ...more } }];
  const c = { id: 'c1', title: 'Beams', create_time: 1.76e9, update_time: 1.7601e9, current_node: 'b2', mapping: Object.fromEntries([node('r', null, ['s']), node('s', 'r', ['u'], 'system', 'hidden'), node('u', 's', ['b1', 'b2'], 'user', 'Which beam?'), node('b1', 'u', [], 'assistant', 'Old answer'), node('b2', 'u', [], 'assistant', 'New answer')]) };
  assert.equal(importJson([c]).chatgpt, 1); importJson([c]);
  assert.deepEqual(texts('chatgpt-export:c1'), ['user: Which beam?', 'assistant: New answer']);
  assert.equal(getChat('chatgpt-export:c1').chat.url, 'https://chatgpt.com/c/c1');
});
test('Claude export and Gemini activity', () => {
  importJson([{ uuid: 'u1', name: 'Abstract', created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:05:00Z', chat_messages: [{ uuid: 'a', sender: 'human', text: 'Cut it', created_at: '2026-10-01T10:00:00Z' }, { uuid: 'b', sender: 'assistant', text: '', content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'Done' }], created_at: '2026-10-01T10:05:00Z' }] }]);
  assert.deepEqual(texts('claude-export:u1'), ['user: Cut it', 'assistant: Done']);
  const g = (time, p) => ({ header: 'Gemini Apps', title: `Prompted ${p}`, time, safeHtmlItem: [{ html: `<p>Re: ${p} &amp; more</p><script>x</script>` }] });
  assert.equal(importJson([g('2026-10-02T10:00:00Z', 'one'), g('2026-10-02T10:10:00Z', 'two'), g('2026-10-02T15:00:00Z', 'three'), { header: 'YouTube', title: 'Watched x', time: '2026-10-02T10:00:00Z' }]).gemini, 2);
  assert.match(texts('gemini-export:2026-10-02T10:00:00.000Z').join('\n'), /user: one[\s\S]*Re: one & more[\s\S]*user: two/);
});
test('files that aren’t an export are explained', async () => {
  const f = path.join(dir, 'x.json');
  fs.writeFileSync(f, 'hello'); await assert.rejects(importFile(f), /isn’t a zip or JSON export/);
  fs.writeFileSync(f, '{}'); await assert.rejects(importFile(f), /No chats found/);
  fs.writeFileSync(f, 'PK\x03\x04broken'); await assert.rejects(importFile(f), /can’t be opened/);
});
test('Claude Code: reads only what’s new, survives a half-written line and a damaged one, hides system text', async () => {
  const f = path.join(dir, 'claude', 'projects', '-p', 's1.jsonl');
  const at = new Date().toISOString();
  const base = { sessionId: 's1', cwd: '/p', timestamp: at };
  put(f, [{ ...base, type: 'user', uuid: '1', message: { role: 'user', content: '<system-reminder>no</system-reminder>Fix it' } }, 'not json\n', { ...base, type: 'assistant', uuid: '2', message: { id: 'm', role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'Looking' }, { type: 'tool_use', name: 'TodoWrite', input: { todos: [{ status: 'completed' }, { status: 'pending' }] } }], usage: { input_tokens: 10, output_tokens: 5 } } }]);
  await syncClaudeCode();
  assert.deepEqual(texts('claude-code:s1'), ['user: Fix it', 'assistant: Looking']);
  const one = listChats().chats.find((c) => c.id === 'claude-code:s1');
  assert.equal(one.status, 'working'); assert.deepEqual(one.tasks, { done: 1, total: 2 }); assert.equal(one.resume, 'claude --resume s1');
  const last = JSON.stringify({ ...base, type: 'assistant', uuid: '3', message: { id: 'm2', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixed' }], usage: { input_tokens: 1, output_tokens: 1 } } });
  put(f, [last.slice(0, 60)], true); await syncClaudeCode();
  assert.equal(texts('claude-code:s1').length, 2);
  put(f, [`${last.slice(60)}\n`], true); await syncClaudeCode(); await syncClaudeCode();
  assert.deepEqual(texts('claude-code:s1').slice(2), ['assistant: Fixed']);
  assert.equal(listChats().chats.find((c) => c.id === 'claude-code:s1').status, 'waiting');
  assert.equal(q("SELECT COUNT(*) n FROM usage WHERE chat_id = 'claude-code:s1'").get().n, 2);
});
test('Codex: skips the context it adds itself, and reads the plan’s limits', async () => {
  const t = new Date().toISOString(), reset = Math.floor(Date.now() / 1000) + 3600;
  const e = (type, payload) => ({ timestamp: t, type, payload });
  put(path.join(dir, 'codex', 'sessions', '2026', '12', '23', 'rollout-x.jsonl'), [e('session_meta', { id: 'x1', cwd: '/p', source: 'cli' }), e('event_msg', { type: 'task_started' }), e('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>no</environment_context>' }] }), e('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a retry' }] }), e('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added' }] }), e('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 9, cached_input_tokens: 4, output_tokens: 2 } }, rate_limits: { limit_id: 'codex', primary: { used_percent: 12, window_minutes: 300, resets_at: reset }, secondary: { used_percent: 58, window_minutes: 10080, resets_at: reset } } }), e('event_msg', { type: 'task_complete' })]);
  put(path.join(dir, 'codex', 'sessions', '2026', '12', '23', 'rollout-sub.jsonl'), [e('session_meta', { id: 'x2', cwd: '/p', source: { subagent: 'review' } }), e('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'inner' }] })]);
  await syncCodex();
  assert.deepEqual(texts('codex:x1'), ['user: Add a retry', 'assistant: Added']);
  assert.equal(getChat('codex:x2'), null, 'helpers it starts aren’t chats of yours');
  assert.deepEqual(limitsFor('chatgpt').map((l) => [l.label, l.left]), [['5-hour', 88], ['Weekly', 42]]);
});
test('limits: every known shape, old readings never win, passed resets are marked', () => {
  const now = Date.now(), s = Math.floor(now / 1000) + 600;
  assert.deepEqual(claudeWindows({ five_hour: { utilization: .16, resetsAt: s }, seven_day: { used_percentage: 40, resets_at: s }, odd: {} }).map((w) => [w.label, w.used]), [['5-hour', 16], ['Weekly', 40]]);
  assert.deepEqual(codexWindows([{ limitId: 'codex', primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: s } }]).map((w) => [w.label, w.used]), [['5-hour', 5]]);
  // What Antigravity CLI 1.6.4 really answers, with some of the plan used.
  const row = (id, name, window, more) => ({ id, name, window, ...more });
  const agy = (gemini5h, table = '') => ({ status: 'SUCCESS', response: table, command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [row('gemini-weekly', 'Weekly Limit Remaining', 'weekly', { remaining_fraction: .74, reset_time: '2030-01-07T00:00:00Z' }), row('gemini-5h', 'Five Hour Limit Remaining', '5h', gemini5h)] },
    { name: 'Claude and GPT models', buckets: [row('3p-weekly', 'Weekly Limit Remaining', 'weekly', { remaining_fraction: 1 }), row('3p-5h', 'Five Hour Limit Remaining', '5h', { remaining_fraction: 1 })] }] } } });
  const g = antigravityWindows(agy({ remaining_fraction: .91, reset_time: '2030-01-01T00:00:00Z' }));
  assert.deepEqual(g.map((w) => [w.label, Math.round(100 - w.used)]), [['Weekly', 74], ['5-hour', 91], ['Weekly, Claude and GPT', 100], ['5-hour, Claude and GPT', 100]]);
  recordLimits('gemini', g, 'x', now);
  assert.deepEqual(limitsFor('gemini').map((l) => l.label), ['5-hour', 'Weekly', '5-hour, Claude and GPT', 'Weekly, Claude and GPT'], 'Gemini’s own limits come first');
  // Used up: the tool leaves the zero out.
  assert.equal(antigravityWindows(agy({ reset_time: '2030-01-01T00:00:00Z' }))[1].used, 100);
  assert.equal(antigravityWindows(agy({ reset_time: '2030-01-01T00:00:00Z' }, 'Gemini Models\tFive Hour Limit Remaining\t3%\t2030-01-01T00:00:00Z\n'))[1].used, 97);
  assert.deepEqual(antigravityWindows({ hello: 1 }), []);
  recordLimits('claude', [{ key: 'five_hour', label: '5-hour', used: 50, resetsAt: now + 1e6 }], 'x', now);
  recordLimits('claude', [{ key: 'five_hour', label: '5-hour', used: 10, resetsAt: now + 1e6 }], 'x', now - 5000);
  assert.equal(limitsFor('claude')[0].left, 50);
  recordLimits('claude', [{ key: 'five_hour', label: '5-hour', used: 90, resetsAt: now - 1 }], 'x', now + 1);
  assert.equal(limitsFor('claude')[0].expired, true);
});

test('Antigravity’s models: ids and names as printed, only Gemini’s own', async () => {
  const { agyModelList } = await import('../server/limits.mjs');
  assert.deepEqual(agyModelList('Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-sample-low\tClaude Sample (Low)\n'), [{ id: 'gemini-4-neon-high', name: 'Gemini Neon (High)' }, { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' }]);
});

test('what Antigravity is doing, in plain words', () => {
  assert.deepEqual(['view_file', 'list_dir', 'grep_search', 'find_by_name', 'search_web', 'read_url_content', 'write_to_file', 'multi_replace_file_content', 'run_command', 'generate_image', undefined].map(stepWords),
    ['Reading files', 'Reading files', 'Searching files', 'Searching files', 'Looking on the web', 'Looking on the web', 'Editing files', 'Editing files', 'Running a command', 'Working', 'Working']);
});

test('Antigravity: chat, model and tokens from a transcript as version 1.6.4 writes it', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { syncAntigravity } = await import('../server/sources/antigravity.mjs');
  const root = process.env.ACC_AGY_DIR, id = 'b1c2-real';
  fs.mkdirSync(root, { recursive: true });
  const db = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
  db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, last_modified_time TEXT, last_user_input_time TEXT, workspace_uris TEXT, not_fully_idle INTEGER, parent_conversation_id TEXT)");
  db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, '', 'Read note.txt', '2026-12-24 04:50:20.132766+00:00', '2026-12-24 04:50:14.38303+00:00', '["file:///tmp/lab"]', 0, ''); db.close();
  const step = (step_index, source, type, more) => ({ step_index, source, type, status: 'DONE', created_at: '2026-12-24T04:50:06Z', ...more });
  put(path.join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), [
    step(0, 'USER_EXPLICIT', 'USER_INPUT', { content: '<USER_REQUEST>\nRead note.txt\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026.\n</ADDITIONAL_METADATA>' }),
    step(1, 'MODEL', 'PLANNER_RESPONSE', { model: 'gemini-4-neon-high', input_tokens: 18820, cache_read_tokens: 0, output_tokens: 93, tool_calls: [{ name: 'read_file', args: {} }] }),
    step(2, 'MODEL', 'GENERIC', { content: 'The pump runs at 42 rpm.' }),
    step(3, 'MODEL', 'PLANNER_RESPONSE', { model: 'gemini-4-neon-high', input_tokens: 2338, cache_read_tokens: 16614, output_tokens: 40, content: '42' }),
    step(5, 'SYSTEM', 'SYSTEM_MESSAGE', { content: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.' })]);
  assert.equal(syncAntigravity(), 1);
  assert.deepEqual(texts(`antigravity:${id}`), ['user: Read note.txt', 'assistant: 42']);
  const { chat } = getChat(`antigravity:${id}`);
  assert.deepEqual([chat.title, chat.cwd, chat.model, chat.status], ['Read note.txt', '/tmp/lab', 'gemini-4-neon-high', chat.status]);
  assert.deepEqual({ ...q("SELECT SUM(input) i, SUM(cached) c, SUM(output) o FROM usage WHERE source = 'antigravity'").get() }, { i: 21158, c: 16614, o: 133 });
  // Deleted there: gone from its list and its store, while a folder with leftovers stays.
  put(path.join(root, 'conversations', `${id}.db`), ['x']);
  const again = new DatabaseSync(path.join(root, 'conversation_summaries.db')); again.exec('DELETE FROM conversation_summaries'); again.close();
  assert.equal(syncAntigravity(), 0); assert.ok(getChat(`antigravity:${id}`), 'only missing from the list: it stays');
  fs.rmSync(path.join(root, 'conversations', `${id}.db`));
  assert.equal(syncAntigravity(), 1); assert.equal(getChat(`antigravity:${id}`), null);
  assert.equal(q("SELECT COUNT(*) n FROM usage WHERE source = 'antigravity'").get().n > 0, true);
});

test('an Antigravity that is too old is named, updated, and the group chat says so', async () => {
  const { checkProvider, readyOrWhy, whenOutdated } = await import('../server/limits.mjs');
  const { saveSettings } = await import('../server/config.mjs');
  const bin = path.join(dir, 'agy-old.mjs'); let asked = '';
  fs.writeFileSync(bin, "console.log(process.argv[2] === '--version' ? '1.1.2' : 'something else')");
  saveSettings({ binPaths: { gemini: bin } }); whenOutdated((id) => { asked = id; return true; });
  const s = await checkProvider('gemini');
  assert.deepEqual([s.state, s.version, asked], ['outdated', '1.1.2', 'gemini']);
  assert.match(await readyOrWhy('gemini'), /1\.1\.2 is too old for this app\. It’s being updated/);
  whenOutdated(() => false); await checkProvider('gemini'); assert.match(await readyOrWhy('gemini'), /Update it in Settings/);
  fs.writeFileSync(bin, "console.log(process.argv[2] === '--version' ? '1.6.4' : JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'g', window: '5h', remaining_fraction: 1 }] }] } } }))");
  assert.equal((await checkProvider('gemini')).state, 'ready');
  saveSettings({ binPaths: { gemini: '' } });
});

test('Codex: compressed files, names and the archive', async () => {
  const zlib = await import('node:zlib'), root = path.join(dir, 'codex'), day = path.join(root, 'sessions', '2026', '12', '24'), shelf = path.join(root, 'archived_sessions');
  const e = (type, payload) => ({ timestamp: new Date().toISOString(), type, payload });
  const lines = (id, said) => [e('session_meta', { id, cwd: '/p', source: 'vscode' }), e('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: said }] }), e('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done' }] }), e('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } } })].map((x) => `${JSON.stringify(x)}\n`).join('');
  const chat = (id = 'codex:z1') => listChats({ limit: 100 }).chats.find((c) => c.id === id), file = path.join(day, 'rollout-z1.jsonl');
  fs.mkdirSync(day, { recursive: true }); fs.mkdirSync(shelf, { recursive: true });
  fs.writeFileSync(file, lines('z1', 'Size the pump')); await syncCodex();
  const before = [texts('codex:z1'), q("SELECT COUNT(*) n, SUM(input) i FROM usage WHERE chat_id = 'codex:z1'").get()];
  assert.deepEqual(before[0], ['user: Size the pump', 'assistant: Done']);
  fs.writeFileSync(`${file}.zst`, zlib.zstdCompressSync(fs.readFileSync(file))); await syncCodex();
  fs.rmSync(file); await syncCodex(); await syncCodex([`${file}.zst`]);
  assert.deepEqual([texts('codex:z1'), q("SELECT COUNT(*) n, SUM(input) i FROM usage WHERE chat_id = 'codex:z1'").get()], before, 'packing a chat doubles nothing');
  fs.appendFileSync(path.join(root, 'session_index.jsonl'), `${JSON.stringify({ id: 'z1', thread_name: 'Pump sizing' })}\n`); await syncCodex();
  assert.equal(chat().title, 'Pump sizing');
  fs.renameSync(`${file}.zst`, path.join(shelf, 'rollout-z1.jsonl.zst')); await syncCodex();
  assert.equal(chat().status, 'done', 'archived there, done here');
  fs.renameSync(path.join(shelf, 'rollout-z1.jsonl.zst'), `${file}.zst`); await syncCodex();
  assert.notEqual(chat().status, 'done');
  fs.writeFileSync(path.join(shelf, 'rollout-z2.jsonl.zst'), zlib.zstdCompressSync(lines('z2', 'Never seen before'))); fs.writeFileSync(path.join(shelf, 'rollout-z3.jsonl.zst'), 'broken'); await syncCodex();
  assert.deepEqual([chat('codex:z2').status, texts('codex:z2')[0]], ['done', 'user: Never seen before']);
});
