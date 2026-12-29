// Which files an AI changed in a chat: read from the records of each tool, line by line, without opening the files themselves.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { app, put as whole, until } from './helper.mjs';

const a = await app(), { startBackground } = await import('../server/index.mjs'); startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));
const { diff } = await import('../server/changes.mjs'), { q } = await import('../server/db.mjs');
const { syncClaudeCode } = await import('../server/sources/claude-code.mjs'), { syncCodex } = await import('../server/sources/codex.mjs'), { syncGrok } = await import('../server/sources/grok.mjs'), { syncAntigravity } = await import('../server/sources/antigravity.mjs');
const find = async (title) => (await a.get('chats?limit=200')).chats.find((c) => c.title === title), of = (id, more = '') => a.get(`changes?id=${encodeURIComponent(id)}${more}`), count = (id) => of(id, '&count=1');
const look = (f) => f.parts.map((p) => [p.from, ...p.lines.map((l) => l.t + l.text)]), T = Date.parse('2026-12-20T10:00:00Z'), iso = (n) => new Date(T + n * 1000).toISOString(), CWD = path.join(a.dir, 'projects', 'sensor-logger');

test('two texts are compared line by line, with a few lines around each change', () => {
  const old = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`), now = [...old]; now[4] = 'five'; now.splice(30, 1); now.push('more');
  const parts = diff(old.join('\n'), now.join('\n'), 1);
  assert.deepEqual(parts.map((p) => p.from), [2, 28, 37]); assert.deepEqual(parts[0].lines, [' line 2', ' line 3', ' line 4', '-line 5', '+five', ' line 6', ' line 7', ' line 8']);
  assert.deepEqual(parts[1].lines.filter((l) => l[0] !== ' '), ['-line 31']); assert.deepEqual(parts[2].lines, [' line 38', ' line 39', ' line 40', '+more']);
  assert.deepEqual(diff('a\nb', 'a\nb'), []); assert.deepEqual(diff('', 'x\n'), [{ from: null, lines: ['+x'] }]); assert.deepEqual(diff('a\r\nb\r\n', 'a\nc\n')[0].lines, [' a', '-b', '+c']);
  // Neighbours share one part, and nothing is said twice.
  assert.equal(diff('a\nb\nc\nd\ne\nf\ng', 'A\nb\nc\nd\ne\nf\nG', 1).length, 1);
  const t = Date.now(); assert.equal(diff('x\n'.repeat(9000), 'y\n'.repeat(9000), 1)[0].lines.length, 18_000); assert.ok(Date.now() - t < 2000);
});

test('the sample chats say what was changed', async () => {
  const c = await find('Rename the calibration constants'), r = await of(c.id);
  assert.deepEqual(r.files.map((f) => [f.name, f.folder, f.kind, f.plus, f.minus, f.times]), [['calibration.h', 'src', 'changed', 3, 3, 1], ['logger.c', 'src', 'changed', 2, 2, 2], ['README.md', '', 'changed', 2, 0, 1], ['test_calibration.c', 'test', 'added', 6, 0, 1]]);
  assert.deepEqual(r.files.map((f) => f.there), [false, true, true, false]); assert.deepEqual(look(r.files[1]).map((p) => p[0]), [31, 58]); assert.equal(r.files[1].path, path.join(c.cwd, 'src', 'logger.c')); assert.ok(r.files[1].last); assert.equal(r.more, 0);
  assert.deepEqual(await count(c.id), { count: 4, plus: 13, minus: 5 });
  const x = await of((await find('Add retry to the sensor upload')).id); assert.deepEqual(x.files.map((f) => [f.name, f.kind, f.plus, f.minus]), [['retry.h', 'added', 4, 0], ['upload.c', 'changed', 5, 1]]); assert.equal(x.files[1].parts[0].near, 'bool upload(const char *name) {');
  assert.equal((await count((await find('Fix the menu that closes too early')).id)).count, 1);
  assert.deepEqual(await of((await find('Explain the ring buffer')).id), { files: [], more: 0, note: null });
  await assert.rejects(of('claude-code:nope'), /no longer exists/);
});

const claude = (sid, cwd = CWD) => path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-z\d]/gi, '-'), `${sid}.jsonl`);
const line = (type, content, n, more) => ({ type, cwd: CWD, timestamp: iso(n), uuid: `u${n}-${Math.random()}`, message: { role: type, content }, ...more });
const use = (id, name, input, n) => line('assistant', [{ type: 'tool_use', id, name, input }], n), result = (id, r, n, more) => line('user', [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...more }], n, r && { toolUseResult: r });
const file = (f) => path.join(CWD, f);
const add = (f, ...list) => fs.appendFileSync(f, list.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join('')), put = (f, list) => { fs.mkdirSync(path.dirname(f), { recursive: true }); add(f, ...list); };

test('Claude Code: what went through counts, what failed or waits for you does not', async () => {
  const f = claude('ch1'), id = 'claude-code:ch1', hunk = (from, ...lines) => ({ oldStart: from, oldLines: 1, newStart: from, newLines: 1, lines });
  put(f, [line('user', 'Fix it', 0),
    use('1', 'Edit', { file_path: file('a.c'), old_string: 'x', new_string: 'y' }, 1), result('1', { filePath: file('a.c'), structuredPatch: [hunk(7, ' {', '-x', '+y', '\\ No newline at end of file')] }, 2),
    use('2', 'Edit', { file_path: file('a.c'), old_string: 'nope', new_string: 'z' }, 3), result('2', 'Error: String to replace not found in file.', 4, { is_error: true, content: '<tool_use_error>String to replace not found in file.</tool_use_error>' }),
    use('3', 'MultiEdit', { file_path: file('a.c'), edits: [{ old_string: 'p', new_string: 'q' }, { old_string: 'r\ns', new_string: 'r\nt' }] }, 5), result('3', null, 6),
    use('4', 'Write', { file_path: file('new.txt'), content: 'one\ntwo\n' }, 7), result('4', { type: 'create', filePath: file('new.txt'), content: 'one\ntwo\n', structuredPatch: [], originalFile: null }, 8),
    use('5', 'Write', { file_path: '/etc/other.conf', content: 'a\nB\n' }, 9), result('5', { type: 'update', filePath: '/etc/other.conf', structuredPatch: [], originalFile: 'a\nb\n' }, 10),
    use('6', 'NotebookEdit', { notebook_path: file('n.ipynb'), cell_id: 'c1', new_source: 'print(2)' }, 11), result('6', { original_file: JSON.stringify({ cells: [{ id: 'c1', source: ['print(1)'] }] }) }, 12),
    use('7', 'Bash', { command: 'sed -i s/a/b/ x' }, 13), result('7', {}, 14), 'not JSON {"name":"Edit"}',
    use('8', 'Edit', { file_path: file('later.c'), old_string: 'x', new_string: 'y' }, 15)]);
  await syncClaudeCode([f]);
  const r = await of(id), by = Object.fromEntries(r.files.map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(by), ['a.c', 'new.txt', 'other.conf', 'n.ipynb']); assert.equal(by['a.c'].times, 2); assert.equal(by['a.c'].last, T + 6000);
  assert.deepEqual(look(by['a.c']), [[7, ' {', '-x', '+y'], [null, '-p', '+q'], [null, ' r', '-s', '+t']]); assert.deepEqual([by['a.c'].plus, by['a.c'].minus], [3, 3]);
  assert.deepEqual([by['new.txt'].kind, look(by['new.txt'])], ['added', [[1, '+one', '+two']]]); assert.deepEqual([by['other.conf'].folder, by['other.conf'].inside, by['other.conf'].there, look(by['other.conf'])], ['/etc', false, false, [[1, ' a', '-b', '+B']]]);
  assert.deepEqual(look(by['n.ipynb']), [[null, '-print(1)', '+print(2)']]); assert.equal(r.note, 'Files that a command changed aren’t listed here.');
  // It goes on: only what's new is read, and a half-written line waits.
  const next = JSON.stringify(result('8', { filePath: file('later.c'), structuredPatch: [hunk(1, '-x', '+y')] }, 16)); fs.appendFileSync(f, next.slice(0, 40)); assert.equal((await count(id)).count, 4);
  fs.appendFileSync(f, `${next.slice(40)}\n`); assert.deepEqual(await count(id), { count: 5, plus: 8, minus: 6 });
  // What a helper did stands in a file of its own.
  put(path.join(path.dirname(f), 'ch1', 'subagents', 'agent-1.jsonl'), [use('h1', 'Edit', { file_path: file('a.c'), old_string: 'h', new_string: 'i' }, 2.5), result('h1', null, 2.6)]);
  const h = (await of(id)).files[0]; assert.equal(h.times, 3); assert.deepEqual(look(h)[1], [null, '-h', '+i'], 'where it belongs in time');
});

test('a long record stays fast, and what is left out is counted', async () => {
  const f = claude('big'), id = 'claude-code:big', long = '😀'.repeat(500), rows = [line('user', 'Go', 0)];
  rows.push(use('w', 'Write', { file_path: file('long.txt'), content: `${long}\n${'row\n'.repeat(1999)}` }, 1), result('w', { type: 'create', structuredPatch: [] }, 2));
  for (let i = 0; i < 90; i++) rows.push(use(`m${i}`, 'Write', { file_path: file('many.txt'), content: 'x\n'.repeat(100) }, 3 + i), result(`m${i}`, { type: 'create', structuredPatch: [] }, 3 + i));
  for (let i = 0; i < 320; i++) rows.push(use(`f${i}`, 'Edit', { file_path: file(`f${i}.c`), old_string: 'a', new_string: 'b' }, 200 + i), result(`f${i}`, null, 200 + i));
  rows.push(line('user', [{ type: 'image', source: { data: 'A'.repeat(20_000_000) } }], 900)); put(f, rows); await syncClaudeCode([f]);
  const t = Date.now(), n = await count(id); assert.deepEqual(n, { count: 322, plus: 2000 + 9000 + 320, minus: 320 }); assert.ok(Date.now() - t < 4000);
  const again = Date.now(), r = await of(id); assert.ok(Date.now() - again < 500, 'not read a second time'); assert.equal(r.files.length, 300); assert.equal(r.more, 22);
  assert.equal(r.files.some((x) => x.name === 'long.txt'), false, 'the newest files stay');
  const g = claude('wide'); put(g, [line('user', 'Go', 0), ...rows.slice(1, 183)]); await syncClaudeCode([g]);
  const [w, m] = (await of('claude-code:wide')).files; assert.equal(w.parts[0].lines.length, 500); assert.equal(w.parts[0].cut, 1500); assert.deepEqual([w.parts[0].lines[0].cut, w.parts[0].lines[0].text.length, w.parts[0].lines[1].cut], [true, 401, undefined]);
  assert.deepEqual([m.times, m.plus, m.before, m.parts.length], [90, 9000, 60, 30]);
});

const codex = (sid, items, end = '.jsonl') => { const f = path.join(process.env.CODEX_HOME, 'sessions', '2026', '12', '20', `rollout-${sid}${end}`), text = [{ type: 'session_meta', payload: { id: sid, cwd: CWD, source: 'cli' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Go' }] } }, ...items].map((l, i) => `${JSON.stringify({ timestamp: iso(i), ...l })}\n`).join(''); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, end.endsWith('.zst') ? zlib.zstdCompressSync(text) : text); return f; };
const item = (payload) => ({ type: 'response_item', payload }), patch = (...l) => ['*** Begin Patch', ...l, '*** End Patch'].join('\n');

test('Codex: patches as a tool, in a command, in a script, and as it reports them itself', async () => {
  const ok = 'Success. Updated the following files:\nM x\n', script = `const r = await tools.apply_patch(${JSON.stringify(patch('*** Update File: s.py', '@@', "-print('a')", '+print("b")'))});`;
  const f = codex('cx-1', [
    item({ type: 'custom_tool_call', name: 'apply_patch', call_id: '1', input: patch('*** Add File: a.py', '+one', '+two', '*** Update File: b.py', '*** Move to: c.py', '@@ def run():', ' x', '-y', '+z', '', '@@', '-q', '*** End of File') }), item({ type: 'custom_tool_call_output', call_id: '1', output: JSON.stringify({ output: ok, metadata: { exit_code: 0 } }) }),
    item({ type: 'custom_tool_call', name: 'apply_patch', call_id: '2', input: patch('*** Update File: never.py', '@@', '-a', '+b') }), item({ type: 'custom_tool_call_output', call_id: '2', output: 'apply_patch verification failed: Failed to find expected lines in never.py' }),
    item({ type: 'function_call', name: 'shell', call_id: '3', arguments: JSON.stringify({ command: ['bash', '-lc', `apply_patch <<'EOF'\n${patch('*** Delete File: old.py')}\nEOF`], workdir: 'sub' }) }), item({ type: 'function_call_output', call_id: '3', output: `Exit code: 0\nOutput:\n${ok}` }),
    item({ type: 'custom_tool_call', name: 'exec', call_id: '4', input: script }), item({ type: 'custom_tool_call_output', call_id: '4', output: [{ type: 'input_text', text: 'Script completed' }] }),
    item({ type: 'custom_tool_call', name: 'apply_patch', call_id: '5', input: patch('*** Update File: a.py', '@@', '-one', '+ONE') }), { type: 'event_msg', payload: { type: 'patch_apply_end', call_id: '5', success: true, changes: { [file('a.py')]: { type: 'update', unified_diff: '@@ -1,2 +1,2 @@\n-one\n+ONE\n two\n', move_path: null } } } }, item({ type: 'custom_tool_call_output', call_id: '5', output: ok }),
    { type: 'event_msg', payload: { type: 'patch_apply_end', call_id: '6', success: false, changes: { [file('bad.py')]: { type: 'add', content: 'x' } } } },
    item({ type: 'function_call', name: 'exec_command', call_id: '7', arguments: '{"cmd":"make"}' }), item({ type: 'function_call', name: 'spawn_agent', call_id: '8', arguments: '{}' })]);
  await syncCodex([f]);
  const r = await of('codex:cx-1'); assert.deepEqual(r.files.map((x) => [path.relative(CWD, x.path), x.kind, x.plus, x.minus, x.times]), [['a.py', 'added', 3, 1, 2], ['c.py', 'changed', 1, 2, 1], ['sub/old.py', 'deleted', 0, 0, 1], ['s.py', 'changed', 1, 1, 1]]);
  assert.deepEqual(look(r.files[0]), [[1, '+one', '+two'], [1, '-one', '+ONE', ' two']]); assert.deepEqual([r.files[1].was, r.files[1].parts[0].near, look(r.files[1])], ['b.py', 'def run():', [[null, ' x', '-y', '+z', ' '], [null, '-q']]]);
  assert.deepEqual(look(r.files[3]), [[null, "-print('a')", '+print("b")']]); assert.equal(r.note, 'Files that a command or a helper changed aren’t listed here.');
  if (!zlib.zstdCompressSync) return;
  const z = codex('cx-2', [item({ type: 'custom_tool_call', name: 'apply_patch', call_id: '1', input: patch('*** Add File: z.py', '+z') }), item({ type: 'custom_tool_call_output', call_id: '1', output: ok })], '.jsonl.zst'); await syncCodex([z]); assert.deepEqual(await count('codex:cx-2'), { count: 1, plus: 1, minus: 0 });
});

test('Grok Build: old and new text of a step, a failed one, and a step back', async () => {
  const sid = 'gk-1', dir = path.join(process.env.GROK_HOME, 'sessions', encodeURIComponent(CWD), sid), up = (update, n) => ({ timestamp: (T + n * 1000) / 1000, params: { sessionId: sid, update } });
  const ask = (i, n) => up({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: `Question ${i}` }, _meta: { promptIndex: i } }, n), call = (id, title, kind, rawInput, n) => up({ sessionUpdate: 'tool_call', toolCallId: id, title, kind, rawInput, status: 'pending' }, n), end = (id, n, more) => up({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', ...more }, n);
  put(path.join(dir, 'updates.jsonl'), [ask(0, 0), call('1', 'search_replace', 'edit', { file_path: 'a.js', old_string: 'x', new_string: 'y' }, 1), end('1', 2), call('2', 'write', 'edit', { file_path: file('b.js') }, 3), end('2', 4, { content: [{ type: 'diff', path: file('b.js'), oldText: null, newText: 'one\ntwo\n' }] }), call('3', 'write', 'edit', { file_path: file('no.js'), content: 'x' }, 5), end('3', 6, { status: 'failed' }), call('4', 'read_file', 'read', { target_file: 'edit.js' }, 7), end('4', 8),
    ask(1, 9), call('5', 'search_replace', 'edit', { file_path: file('a.js'), old_string: 'y', new_string: 'w' }, 10), end('5', 11), call('6', 'write', 'edit', { file_path: file('gone.js'), content: 'x' }, 12), end('6', 13)]);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ info: { id: sid, cwd: CWD }, generated_title: 'Grok edits', created_at: iso(0), last_active_at: iso(13) })); await syncGrok();
  assert.deepEqual(await count(`grok:${sid}`), { count: 3, plus: 5, minus: 2 });
  add(path.join(dir, 'updates.jsonl'), up({ sessionUpdate: 'rewind_marker', target_prompt_index: 1 }, 14));
  const r = await of(`grok:${sid}`); assert.deepEqual(r.files.map((x) => [x.name, x.kind, look(x)]), [['a.js', 'changed', [[null, '-x', '+y']]], ['b.js', 'added', [[1, '+one', '+two']]]]); assert.equal(r.files[0].path, file('a.js'));
});

test('the new Grok: its service plays the steps back, and only for a chat in which it changed files', async () => {
  const { grokText, grokUser, hostNote, hostStep } = await import('../demo/fakes/resume.mjs'), { checkProvider } = await import('../server/limits.mjs'), made = (sid, ...more) => { hostStep(sid, grokUser(sid, 'Go', 0, 'm', T), ...more, grokText(sid, 'Done.', T + 9000)); hostNote(sid, { title: sid, cwd: CWD, model: 'm', created: T, updated: Date.now() }); };
  whole(process.env.ACC_FAKE_WORLD, { grok: { version: '2.0.25' } }); await checkProvider('grok', { now: true });
  const step = (sid, u) => ({ params: { sessionId: sid, update: { toolCallId: '1', ...u }, _meta: { agentTimestampMs: T + 5000 } } });
  made('host-1', step('host-1', { sessionUpdate: 'tool_call', title: 'search_replace', kind: 'edit', rawInput: { file_path: 'h.js', old_string: 'a', new_string: 'b' } }), step('host-1', { sessionUpdate: 'tool_call_update', status: 'completed' })); made('host-2');
  await until(async () => { await syncGrok(); return q("SELECT COUNT(*) n FROM chats WHERE id IN ('grok:host-1', 'grok:host-2')").get().n === 2; });
  const r = await of('grok:host-1'); assert.deepEqual(r.files.map((x) => [x.path, look(x), x.last]), [[file('h.js'), [[null, '-a', '+b']], T + 5000]]); assert.equal((await count('grok:host-2')).count, 0);
  whole(process.env.ACC_FAKE_WORLD, {}); await checkProvider('grok', { now: true });
});

test('Antigravity: what its tools were told, or the comparison in their answer', async () => {
  const { DatabaseSync } = await import('node:sqlite'), root = process.env.ACC_AGY_DIR, id = 'agy-ch1', step = (step_index, type, more) => ({ step_index, type, status: 'DONE', created_at: iso(step_index), ...more }), args = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, JSON.stringify(v)]));
  const db = new DatabaseSync(path.join(root, 'conversation_summaries.db')); db.prepare("INSERT INTO conversation_summaries (conversation_id, title, preview, last_modified_time, last_user_input_time, workspace_uris, not_fully_idle, parent_conversation_id) VALUES (?, 'Agy edits', 'Go', ?, ?, ?, 0, '')").run(id, iso(9), iso(0), JSON.stringify([`file://${CWD}`])); db.close();
  put(path.join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), [step(0, 'USER_INPUT', { content: '<USER_REQUEST>Go</USER_REQUEST>' }),
    step(1, 'PLANNER_RESPONSE', { tool_calls: [{ name: 'write_to_file', args: args({ TargetFile: file('n.html'), CodeContent: '<p>\n</p>\n', Overwrite: false }) }, { name: 'replace_file_content', args: args({ TargetFile: file('r.css'), StartLine: 4, EndLine: 5, TargetContent: 'a\nb', ReplacementContent: 'a\nc' }) }] }),
    step(2, 'CODE_ACTION', { content: 'Created file.' }), step(3, 'CODE_ACTION', { content: `The following changes were made to: ${file('r.css')}\n[diff_block_start]\n@@ -3,2 +3,2 @@\n a\n-b\n+c\n[diff_block_end]` }),
    step(4, 'PLANNER_RESPONSE', { tool_calls: [{ name: 'multi_replace_file_content', args: { TargetFile: file('m.css'), ReplacementChunks: JSON.stringify([{ StartLine: 9, EndLine: 9, TargetContent: 'x', ReplacementContent: 'y' }, { TargetContent: 'k', ReplacementContent: '' }]) } }, { name: 'replace_file_content', args: args({ TargetFile: file('bad.css'), TargetContent: 'x', ReplacementContent: 'y' }) }] }),
    step(6, 'CODE_ACTION', { status: 'ERROR', content: 'target content not found' }), step(7, 'PLANNER_RESPONSE', { content: 'Done.' })]); syncAntigravity();
  const r = await of(`antigravity:${id}`); assert.deepEqual(r.files.map((x) => [x.name, x.kind, look(x)]), [['n.html', 'added', [[1, '+<p>', '+</p>']]], ['r.css', 'changed', [[3, ' a', '-b', '+c']]], ['m.css', 'changed', [[9, '-x', '+y'], [null, '-k']]]]);
});

test('a chat that can’t say it gives the reason, and no changed file is ever opened', async () => {
  const by = async (source) => q('SELECT id FROM chats WHERE source = ? LIMIT 1').get(source).id;
  assert.match((await of(await by('chatgpt-export'))).note, /^Only chats with a coding AI on this computer/); assert.deepEqual(await count(await by('chatgpt-export')), { count: 0, plus: 0, minus: 0 });
  q("INSERT INTO chats (id, provider, source, native_id) VALUES ('claude-cloud:c9', 'claude', 'claude-cloud', 'c9'), ('app:c9', 'claude', 'app', 'c9')").run(); assert.match((await of('claude-cloud:c9')).note, /in the cloud/); assert.match((await of('app:c9')).note, /The app keeps what was said/);
  const f = claude('ch1'), opened = [];
  for (const [on, names] of [[fs, ['readFileSync', 'openSync', 'createReadStream']], [fs.promises, ['readFile', 'open']]]) for (const n of names) { const real = on[n]; on[n] = function look(p, ...rest) { opened.push(String(p)); return real.call(this, p, ...rest); }; }
  fs.writeFileSync(file('a.c'), 'y\n'); add(f, line('user', 'More', 99)); assert.equal((await of('claude-code:ch1')).files[0].there, true); assert.ok(opened.includes(f), 'it does look into the record'); assert.deepEqual(opened.filter((p) => p.startsWith(CWD)), []);
  fs.renameSync(f, `${f}.gone`); const r = await of('claude-code:ch1'); fs.renameSync(`${f}.gone`, f); assert.deepEqual([r.files, r.note], [[], 'Claude’s own record of this chat is no longer on this computer.']);
});

test('the stand-ins’ next change shows up in the chat it was made in', async () => {
  const c = await find('Tests for the CSV importer'); assert.equal((await count(c.id)).count, 0); await a.post('chat/say', { id: c.id, text: 'Return an empty table.', may: 'edit' });
  await until(async () => !(await a.get(`chat?id=${encodeURIComponent(c.id)}`)).turns.some((t) => t.state === 'working') && (await count(c.id)).count === 1, 30_000);
  const [x] = (await of(c.id)).files; assert.deepEqual([x.name, x.kind, x.there], ['importer.py', 'changed', true]); assert.ok(x.plus >= 3 && x.minus >= 1);
});
