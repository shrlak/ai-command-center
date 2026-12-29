// Every kind of Claude chat: Claude Code, Cowork, and the regular ones from claude.ai through an export or the connector.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { empty, zip } from './helper.mjs';

const dir = empty(), at = (...p) => path.join(dir, ...p);
const { q } = await import('../server/db.mjs');
const { getChat, listChats } = await import('../server/store.mjs');
const { syncClaudeCode } = await import('../server/sources/claude-code.mjs');
const { coworkFile, syncClaudeInfo, syncCowork } = await import('../server/sources/claude-app.mjs');
const { have, importFile, importHistory, importJson, openLinks } = await import('../server/sources/imports.mjs');
const { maybeExport, lookingState, setLooking, syncDownloads } = await import('../server/sources/downloads.mjs');
const { takeNotes } = await import('../server/mailbox.mjs');

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const lines = (l) => l.map((o) => `${JSON.stringify(o)}\n`).join('');
const add = (file, ...l) => fs.appendFileSync(file, lines(l));
const iso = (t) => new Date(t).toISOString();
const T = Date.now() - 3 * 3_600_000, MIN = 60_000;
const you = (text, t, more) => ({ type: 'user', uuid: randomUUID(), timestamp: iso(t), message: { role: 'user', content: text }, ...more });
const ai = (text, t, more) => ({ type: 'assistant', uuid: randomUUID(), timestamp: iso(t), message: { id: randomUUID(), role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] }, ...more });
const chat = (id) => getChat(id)?.chat, said = (id) => getChat(id).messages.map((m) => `${m.role}: ${m.text}`);

// ---- Claude Code ----
const session = (sid, folder = '-work-app') => at('claude', 'projects', folder, `${sid}.jsonl`);
const info = (name, o) => write(at('claude-app', 'claude-code-sessions', 'a', 'b', name), typeof o === 'string' ? o : JSON.stringify(o));

test('Claude Code: the chat stays with the folder it started in, and only your own words are yours', async () => {
  write(session('s1'), lines([
    you('<scheduled-task name="x" file="/y">\nCheck the build every morning.\n</scheduled-task>', T, { cwd: '/work/app' }),
    you('<task-notification>\n<task-id>1</task-id>done\n</task-notification>', T + 1, { cwd: '/work/app/sub' }),
    you('<wake reason="x">ping</wake>', T + 2, { cwd: '/work/app/sub' }),
    you('What does <b>this</b> do?', T + 3, { cwd: '/elsewhere' }),
    ai('It makes text bold.', T + 4, { cwd: '/elsewhere' }),
  ]));
  write(at('claude', 'projects', '-work-app', 's1', 'subagents', 'agent-1.jsonl'), lines([you('Helper work', T, { isSidechain: true })]));
  write(session('agent-7'), lines([you('Older helper work', T, { isSidechain: true })]));
  await syncClaudeCode();
  assert.deepEqual(said('claude-code:s1'), ['user: Check the build every morning.', 'user: What does <b>this</b> do?', 'assistant: It makes text bold.']);
  assert.equal(chat('claude-code:s1').cwd, '/work/app');
  assert.equal(listChats().counts.all, 1);
});
test('Claude Code: what you write while Claude is still at work is there too', async () => {
  const later = (prompt, t, more) => ({ type: 'attachment', uuid: randomUUID(), timestamp: iso(t), attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'human' }, ...more } });
  write(session('s2'), lines([
    you('Build the page', T, { cwd: '/work/app' }), { ...ai('On it.', T + 1), message: { id: 'x', role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'On it.' }] } },
    later('Make it blue', T + 2), later([{ type: 'text', text: 'And <system-reminder>no</system-reminder>round' }, { type: 'image', source: {} }], T + 3),
    later('An older version writes less', T + 4, { commandMode: undefined, origin: undefined }),
    later([{ type: 'image', source: {} }], T + 4), { ...you('', T + 4), message: { role: 'user', content: [{ type: 'text', text: '[Image #1] Like this' }, { type: 'image', source: {} }] } },
    { ...you('', T + 4), message: { role: 'user', content: [{ type: 'image', source: {} }, { type: 'image', source: {} }, { type: 'document', title: 'Sizes.pdf', source: {} }] } },
    // None of these are yours: a helper that's done, another chat, a reminder, a picture that a tool shows Claude, and what a helper was told.
    later('<task-notification>done</task-notification>', T + 5, { commandMode: 'task-notification', origin: { kind: 'task-notification' } }), later('Hello from another chat', T + 5, { origin: { kind: 'peer' }, isMeta: true }),
    later('Remember the list', T + 5, { isMeta: true }), { ...you('', T + 5), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }, { type: 'image', source: {} }] } }, { ...later('For the helper', T + 5), isSidechain: true }, { type: 'attachment', uuid: 'a', timestamp: iso(T + 5), attachment: { type: 'todo_reminder' } },
  ]));
  await syncClaudeCode();
  assert.deepEqual(said('claude-code:s2'), ['user: Build the page', 'assistant: On it.', 'user: Make it blue', 'user: And round\n\nAttached: an image', 'user: An older version writes less', 'user: Attached: an image', 'user: [Image #1] Like this', 'user: Attached: Sizes.pdf']);
  add(session('s2'), ai('A blue, round page is ready.', T + 6)); await syncClaudeCode();
  assert.equal(said('claude-code:s2').length, 9); assert.equal(chat('claude-code:s2').status, 'waiting');
  fs.rmSync(session('s2')); q("DELETE FROM chats WHERE id = 'claude-code:s2'").run(); q("DELETE FROM messages WHERE chat_id = 'claude-code:s2'").run();
});
test('Claude Code: what this app asks Claude itself is no chat of yours', async () => {
  const cwd = path.join(process.env.ACC_HOME, 'scratch');
  write(session('own', '-scratch'), lines([you('Say hello', T, { cwd }), ai('Hello', T + 1, { cwd })]));
  await syncClaudeCode();
  assert.equal(chat('claude-code:own'), undefined);
});
test('Claude Code: names and the archive come from the Claude app', async () => {
  const f = (o) => info('local_1.json', { cliSessionId: 's1', title: 'Morning build', titleSource: 'auto', isArchived: false, emailAddress: 'nobody@example.com', ...o });
  f(); assert.equal(await syncClaudeInfo(), 1);
  assert.equal(chat('claude-code:s1').title, 'Morning build');
  assert.equal(await syncClaudeInfo(), 0);
  assert.ok(!JSON.stringify(q('SELECT * FROM files').all()).includes('example.com'), 'only the fields that are needed are kept');
  f({ isArchived: true, title: 'Build watch' }); await syncClaudeInfo();
  assert.equal(chat('claude-code:s1').title, 'Build watch'); assert.equal(chat('claude-code:s1').status, 'done');
  f({ title: 'Build watch!', titleSource: 'tool' }); await syncClaudeInfo();
  assert.equal(chat('claude-code:s1').title, 'Build watch!'); assert.equal(chat('claude-code:s1').status, 'waiting');
  // Deleted in Claude: the small file is replaced by a mark that only holds a time.
  fs.rmSync(at('claude-app', 'claude-code-sessions', 'a', 'b', 'local_1.json')); info('deleted_1', String(Date.now())); await syncClaudeInfo();
  assert.equal(chat('claude-code:s1').status, 'done');
  // Something new brings it back.
  add(session('s1'), you('One more thing', Date.now() + 1000)); await syncClaudeCode(); await syncClaudeInfo();
  assert.equal(chat('claude-code:s1').status, 'working');
});
test('Claude Code: an update of the reader reads what’s there again, and keeps what Claude Code has tidied up', async () => {
  write(session('old'), lines([you('Long ago', T, { cwd: '/work/app' })])); await syncClaudeCode();
  fs.rmSync(session('old')); q("UPDATE kv SET value = '1' WHERE key = 'reader:claude-code'").run();
  await syncClaudeCode();
  assert.deepEqual(said('claude-code:old'), ['user: Long ago']);
  assert.equal(said('claude-code:s1').length, 4);
});

// ---- Cowork ----
const space = (...p) => at('claude-app', 'local-agent-mode-sessions', 'a', 'b', ...p);
test('Cowork: its name, its folder, all parts in one chat, helpers left out', async () => {
  const meta = (o) => write(space('local_w1.json'), JSON.stringify({ cliSessionId: 'p2', title: 'Sort the papers', cwd: '/sessions/quiet-owl', userSelectedFolders: ['/Users/me/Papers', '/Users/me/More'], createdAt: T, isArchived: false, systemPrompt: 'secret', ...o }));
  const part = (n) => space('local_w1', '.claude', 'projects', '-sessions-quiet-owl', `${n}.jsonl`);
  meta();
  write(part('p1'), lines([you('Sort these', T, { cwd: '/sessions/quiet-owl' }), ai('Done', T + MIN, { cwd: '/sessions/quiet-owl' })]));
  write(part('p2'), lines([{ type: 'ai-title', aiTitle: 'Something else' }, you('Now by year', T + 2 * MIN), { ...ai('Helper', T + 2.5 * MIN), isSidechain: true }, ai('Sorted by year', T + 3 * MIN)]));
  fs.utimesSync(part('p1'), new Date(T), new Date(T));
  write(space('local_w1', '.claude', 'projects', '-sessions-quiet-owl', 'p2', 'subagents', 'agent-x.jsonl'), lines([you('Helper', T)]));
  write(space('local_w1', 'audit.jsonl'), lines([you('Never read', T)]));
  assert.equal(await syncCowork(), 1);
  assert.deepEqual(said('cowork:w1'), ['user: Sort these', 'assistant: Done', 'user: Now by year', 'assistant: Sorted by year']);
  const c = chat('cowork:w1');
  assert.deepEqual([c.title, c.cwd, c.source, c.provider, c.status, c.resume], ['Sort the papers', '/Users/me/Papers', 'cowork', 'claude', 'waiting', null]);
  assert.equal(await syncCowork(), 0, 'nothing new, nothing to do');
  assert.ok(!JSON.stringify(q('SELECT * FROM files').all()).includes('secret'));

  meta({ title: 'Papers by year', userSelectedFolders: [] }); assert.equal(await syncCowork([space('local_w1.json')]), 1);
  assert.equal(chat('cowork:w1').title, 'Papers by year'); assert.equal(chat('cowork:w1').cwd, null);
  meta({ isArchived: true }); await syncCowork(); assert.equal(chat('cowork:w1').status, 'done');
  add(part('p2'), you('And by author', Date.now() + 1000)); await syncCowork([part('p2')]);
  assert.equal(chat('cowork:w1').status, 'working'); assert.equal(chat('cowork:w1').title, 'Sort the papers');
  meta(); await syncCowork();
  fs.rmSync(space(), { recursive: true }); await syncCowork();
  assert.ok(chat('cowork:w1'), 'deleting it in Claude doesn’t delete it here');
});
test('Cowork: which files matter', () => {
  assert.ok(coworkFile('a/b/local_1.json') && coworkFile('a/b/local_1/.claude/projects/-x/s.jsonl'));
  for (const n of ['a/b/local_1/audit.jsonl', 'a/b/local_1/outputs/x.json', 'a/b/local_1/.claude/projects/-x/s/subagents/agent-1.jsonl', 'a/skills/x.json']) assert.ok(!coworkFile(n), n);
});

// ---- claude.ai: exports ----
const TOP = '00000000-0000-4000-8000-000000000000';
const msg = (uuid, parent, sender, content, t, more) => ({ uuid, parent_message_uuid: parent, sender, text: '', content: typeof content === 'string' ? [{ type: 'text', text: content }] : content, created_at: iso(t), attachments: [], files: [], ...more });
const conversation = (uuid, name, messages, t, more) => ({ uuid, name, summary: '', account: { uuid: 'x' }, created_at: iso(T), updated_at: iso(t), chat_messages: messages, ...more });
const trip = (extra = [], t = T + 9 * MIN) => conversation('c1', 'Three days by train', [
  msg('m1', TOP, 'human', 'Plan three days', T, { attachments: [{ file_name: 'notes.txt', extracted_content: 'Museums' }], files: [{ file_name: 'notes.txt' }, { file_name: 'map.png' }] }),
  msg('m2', 'm1', 'assistant', 'First answer', T + MIN),
  msg('m3', 'm1', 'assistant', [{ type: 'thinking', thinking: 'Hmm' }, { type: 'text', text: 'Here’s a plan.' }, { type: 'tool_use', name: 'web_search', input: { query: 'x' } }, { type: 'tool_result', content: [{ type: 'text', text: 'Lots of pages' }] }, { type: 'tool_use', name: 'artifacts', input: { command: 'create', title: 'Itinerary', content: '| Day |' } }, { type: 'text', text: 'Want hotels too?' }], T + 2 * MIN),
  msg('m4', 'm3', 'human', '', T + 3 * MIN, { attachments: [{ file_name: 'paste.txt', extracted_content: 'A long text I pasted' }] }),
  ...extra], t, { project_uuid: 'pr1' });

test('Claude export: replies made of parts, the branch you last saw, files and pasted text', () => {
  const n = importJson([trip()]);
  assert.deepEqual([n.claude, n.added, n.changed], [1, 1, 0]);
  assert.deepEqual(said('claude-export:c1'), ['user: Plan three days\n\nAttached: notes.txt, map.png', 'assistant: Here’s a plan.\n\nMade “Itinerary”.\n\n| Day |\n\nWant hotels too?', 'user: A long text I pasted\n\nAttached: paste.txt']);
  assert.equal(chat('claude-export:c1').url, 'https://claude.ai/chat/c1');
  assert.equal(chat('claude-export:c1').project, null, 'its name isn’t known yet');
});
test('Claude export: the same again changes nothing, a later one adds what’s new, an older one takes nothing away', () => {
  assert.deepEqual([importJson([trip()]).added, importJson([trip()]).changed], [0, 0]);
  const n = importJson([trip([msg('m5', 'm4', 'assistant', 'Two hotels', T + 20 * MIN)], T + 20 * MIN), conversation('c2', 'Another', [msg('z', TOP, 'human', 'Hi', T)], T)]);
  assert.deepEqual([n.claude, n.added, n.changed], [2, 1, 1]);
  importJson([trip()]);
  assert.equal(said('claude-export:c1').at(-1), 'assistant: Two hotels');
});
test('Claude export: older layouts, projects in their own file, chats from Claude Design', async () => {
  importJson([{ uuid: 'o1', name: '', created_at: iso(T), updated_at: iso(T), chat_messages: [{ uuid: 'a', sender: 'human', text: 'Plain text' }, { uuid: 'b', sender: 'assistant', text: 'Yes\n```\nThis block is not supported on your current device yet.\n```' }] }]);
  assert.deepEqual(said('claude-export:o1'), ['user: Plain text', 'assistant: Yes']); assert.equal(chat('claude-export:o1').title, 'Plain text');
  const n = await importFile(zip(at('x', 'data-2026-batch-0000.zip'), { 'conversations.json': [trip([msg('m5', 'm4', 'assistant', 'Two hotels', T + 20 * MIN)], T + 20 * MIN)], 'projects/pr1.json': { uuid: 'pr1', name: 'Spring trip', prompt_template: '', docs: [] }, 'users.json': '[{"uuid":"u","email_address":"nobody@example.com"}]', 'design_chats/d1.json': { uuid: 'd1', title: 'A poster', project: { uuid: 'k', name: 'Posters' }, created_at: iso(T), updated_at: iso(T), messages: [{ uuid: '1', role: 'user', content: 'Make a poster' }, { uuid: '2', role: 'assistant', content: { content: [{ type: 'text', text: 'Here it is' }] } }] } }));
  assert.equal(n.claude, 2); assert.equal(chat('claude-export:c1').project, 'Spring trip');
  assert.deepEqual(said('claude-export:d1'), ['user: Make a poster', 'assistant: Here it is']); assert.equal(chat('claude-export:d1').project, 'Posters');
});
test('Claude export: Claude Design as it really comes, each message in a box with Claude’s steps', async () => {
  const step = (name) => ({ type: 'tool_call', toolCall: { id: 't', type: 'edit', name, input: { path: 'secret-step.html' }, output: 'secret output' } }), text = (t) => ({ type: 'text', text: t });
  const user = (i, content, more) => ({ uuid: `u${i}`, role: 'user', created_at: iso(T + i * MIN), content: { id: `u${i}`, role: 'user', authorName: 'Nobody', authorAccountUuid: 'x', content, timestamp: iso(T), ...more } });
  const claude = (i, blocks, more) => ({ uuid: `a${i}`, role: 'assistant', created_at: iso(T + i * MIN), content: { id: `a${i}`, role: 'assistant', content: blocks.filter((b) => b.text).map((b) => b.text).join(''), contentBlocks: blocks, timestamp: iso(T), ...more } });
  const design = (uuid, messages) => ({ uuid, title: 'Chat', project: { uuid: 'dp1', name: 'Poster for the club' }, created_at: iso(T), updated_at: iso(T + 9 * MIN), messages });
  const skill = { type: 'skill', id: 's', name: 'Wireframe', content: 'secret skill' }, pasted = { type: 'text', id: 'p', name: 'Pasted text (12 lines)', content: 'Use <b>two</b> colors' };
  const zipped = zip(at('x', 'design_chats-000.zip'), {
    'design_chats/dd1.json': design('dd1', [
      user(1, 'Draw a poster in A2', { kind: 'chat', attachments: [skill, { type: 'image', id: 'i', name: 'logo.png' }] }),
      claude(2, [text('I’ll look at the logo first.'), step('view_image'), step('dc_write'), text('The poster is ready.')], { turnChanges: { created: ['out/Poster.dc.html'], edited: ['b'], deleted: [], moved: [] } }),
      user(3, 'Retry please', { kind: 'chat', pill: true, attachments: [{ type: 'text', id: 'e', name: 'Note', content: '' }] }),
      claude(4, [step('read_file')], { turnEnd: 'user_stopped' }), claude(5, [{ type: 'error', message: 'secret error', debugInfo: {} }]),
      user(6, `Match this\n<pasted_text name="${pasted.name}">Use &lt;b&gt;two&lt;/b&gt; colors</pasted_text>`, { attachments: [pasted] }),
      { uuid: 'a7', role: 'assistant', created_at: iso(T + 7 * MIN), content: { id: 'a7', role: 'assistant', kind: 'chat-summary', content: 'So far: one poster.', timestamp: iso(T) } }]),
    'design_chats/dd2.json': design('dd2', [user(1, `<system-info comment="Only acknowledge these if relevant">secret note</system-info>\n\n<pasted_text name="${pasted.name}">Use &lt;b&gt;two&lt;/b&gt; colors</pasted_text>\n`, { attachments: [pasted] })]),
  });
  assert.equal((await importFile(zipped)).claude, 2);
  assert.deepEqual(said('claude-export:dd1'), ['user: Draw a poster in A2\n\nAttached: logo.png', 'assistant: I’ll look at the logo first.\n\nThe poster is ready.\n\nMade “Poster.dc.html”.', 'user: Retry please', 'user: Match this\n\nAttached: Pasted text (12 lines)', 'assistant: So far: one poster.']);
  assert.deepEqual(said('claude-export:dd2'), ['user: Use <b>two</b> colors']);
  assert.deepEqual([chat('claude-export:dd1').title, chat('claude-export:dd1').project, chat('claude-export:dd1').url], ['Draw a poster in A2', 'Poster for the club', null]);
  assert.equal(q('SELECT COUNT(*) AS n FROM messages WHERE text LIKE ?').get('%secret%').n, 0, 'steps, skills and notes stay out');
});
test('Claude export: a file of many pieces is taken apart without losing a character', async () => {
  const text = 'Wärme – “Fluss” 🙂 \\ " ] } [ { '.repeat(400), list = Array.from({ length: 160 }, (_, i) => conversation(`big${i}`, `Big ${i}`, [msg('q', TOP, 'human', `${i} ${text}`, T)], T));
  const file = write(at('x', 'conversations.json'), JSON.stringify(list, null, 1)); assert.ok(fs.statSync(file).size > 2.2 * 2 ** 20);
  assert.equal((await importFile(file)).added, 160);
  assert.equal(getChat('claude-export:big159').messages[0].text, `159 ${text}`.trim());
  fs.writeFileSync(file, JSON.stringify(list).slice(0, -500));
  await assert.rejects(importFile(file), /incomplete/);
});
test('Claude export: a part without chats says so', async () => {
  for (const [f, inside] of [['claude_code_cloud-000.zip', 'sessions/1.json'], ['renamed.zip', 'claude_code_cloud/1.json']]) await assert.rejects(importFile(zip(at('x', f), { [inside]: { id: 'x' } })), /holds no chats, only what you’ve scheduled/);
  await assert.rejects(importFile(zip(at('x', 'memories-000.zip'), { 'memories/1.json': { conversations_memory: 'x' } })), /holds no chats/);
  await assert.rejects(importFile(zip(at('x', 'broken.zip'), { 'conversations.json': '[{"uuid":"a","chat_mess' })), /isn’t complete/);
});

// ---- New chats, and the same chat twice ----
const note = (id, n, t, asked, reply) => ({ n, ai: 'claude', chat: id, title: 'Trip', you: asked, reply, status: 'waiting', at: t });
const call = (id, input) => ({ type: 'tool_use', id, name: 'save_progress', input }), answer = (id, live) => ({ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: `Saved. For the rest of this chat, pass chat: "${live}".` }] });
test('A chat that came in as notes joins its full copy from the export, with your marks and what’s newer', () => {
  takeNotes([note('abc1234567', 1, T + 30 * MIN, 'Short question', 'Short answer'), note('abc1234567', 2, T + 90 * MIN, 'Later question', 'Later answer')]);
  q("UPDATE chats SET pinned = 1, note = 'Ask again' WHERE id = 'claude-live:abc1234567'").run();
  const full = (extra = [], t = T + 30 * MIN) => conversation('t1', 'The trip', [msg('1', TOP, 'human', 'The whole question', T + 29 * MIN), msg('2', '1', 'assistant', [{ type: 'text', text: 'The whole answer' }, call('k', { title: 'Trip' }), answer('k', 'abc1234567')], T + 30 * MIN), ...extra], t);
  importJson([full()]);
  assert.equal(chat('claude-live:abc1234567'), undefined);
  assert.deepEqual(said('claude-export:t1'), ['user: The whole question', 'assistant: The whole answer', 'user: Later question', 'assistant: Later answer']);
  assert.deepEqual([chat('claude-export:t1').pinned, chat('claude-export:t1').note, chat('claude-export:t1').title], [true, 'Ask again', 'The trip']);
  takeNotes([note('abc1234567', 3, T + 100 * MIN, 'And now', 'This')]);
  assert.equal(said('claude-export:t1').at(-1), 'assistant: This'); assert.equal(chat('claude-export:t1').status, 'waiting');
  importJson([full()]); assert.equal(said('claude-export:t1').length, 6, 'the older export again keeps the newer notes');
  importJson([full([msg('3', '2', 'human', 'The later question', T + 89 * MIN), msg('4', '3', 'assistant', 'The later answer', T + 90 * MIN)], T + 101 * MIN)]);
  assert.deepEqual(said('claude-export:t1').slice(-2), ['user: The later question', 'assistant: The later answer']);
});
test('A Claude Code chat on this computer that also sends notes shows up once', async () => {
  takeNotes([note('loc4567890', 1, T, 'Hi', 'Hello')]);
  assert.ok(chat('claude-live:loc4567890'));
  write(session('s2'), lines([you('Hi', T, { cwd: '/work/app' }), { ...ai('Hello', T + 1), message: { id: 'r', role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'Hello' }, { ...call('k', { title: 'Trip' }), name: 'mcp__claude_ai_Command_Center__save_progress' }] } }, { ...you('', T + 2), message: { role: 'user', content: [answer('k', 'loc4567890')] } }]));
  await syncClaudeCode();
  takeNotes([note('loc4567890', 2, T + 5, 'More', 'Text')]);
  assert.equal(chat('claude-live:loc4567890'), undefined); assert.deepEqual(said('claude-code:s2'), ['user: Hi', 'assistant: Hello']);
});

// ---- Downloads ----
const down = (...p) => at('downloads', ...p);
const calm = () => new Promise((r) => setTimeout(r, 2100));
test('Downloads: nothing is looked at before you press the button, then exports are found by what’s in them', async () => {
  await assert.rejects(setLooking(true), /no Downloads folder/); assert.equal(lookingState().on, false);
  zip(down('conversations-001.zip'), { 'conversations.json': [conversation('dl1', 'From a zip', [msg('1', TOP, 'human', 'Zip', T)], T)] });
  write(down('conversations-000', 'conversations.json'), JSON.stringify([conversation('dl2', 'From a folder', [msg('1', TOP, 'human', 'Folder', T)], T)]));
  write(down('renamed.json'), JSON.stringify([conversation('dl3', 'Renamed', [msg('1', TOP, 'human', 'Renamed', T)], T)]));
  write(down('Takeout', 'My Activity', 'Gemini Apps', 'MyActivity.json'), JSON.stringify([{ header: 'Gemini Apps', title: 'Prompted Hello Gemini', time: iso(T), products: ['Gemini Apps'], safeHtmlItem: [] }]));
  zip(down('photos.zip'), { 'a.jpg': 'x', 'b.txt': 'y' }); write(down('package.json'), '{"name":"x"}'); write(down('data.zip'), 'not a zip'); write(down('app', 'package.json'), '{}'); write(down('conversations-002.zip.crdownload'), 'PK');
  const before = fs.readdirSync(down(), { recursive: true }).sort(), dates = before.map((n) => fs.statSync(down(n)).mtimeMs);
  await calm();
  assert.equal(await syncDownloads(), 0); assert.equal(chat('claude-export:dl1'), undefined);
  await setLooking(true); await syncDownloads();
  for (const id of ['dl1', 'dl2', 'dl3']) assert.ok(chat(`claude-export:${id}`), id);
  assert.ok(chat(`gemini-export:${iso(T)}`));
  assert.deepEqual(importHistory().map((i) => i.name).sort(), ['Takeout', 'conversations-000', 'conversations-001.zip', 'renamed.json']);
  assert.ok(importHistory().every((i) => i.ok.added === 1));
  assert.deepEqual(fs.readdirSync(down(), { recursive: true }).sort(), before); assert.deepEqual(before.map((n) => fs.statSync(down(n)).mtimeMs), dates);
  assert.equal(await syncDownloads(), 0, 'each file is read once');
  assert.ok(have().claude.chats > 160);
});
test('Downloads: Claude’s list of links leads to the parts with chats and projects, and goes away when they’re here', async () => {
  const link = (name, url) => ({ category: name.replace(/-\d+\.zip$/, ''), filename: name, export_url: url });
  write(down('manifest-1.json'), JSON.stringify({ created_at: iso(Date.now() - 30_000), total_files: 4, version: '1.0', data_files: [link('conversations-000.zip', 'https://claude.ai/export/1'), link('conversations-003.zip', 'https://claude.ai/export/2'), link('projects-000.zip', 'https://claude.ai/export/3'), link('conversations-004.zip', 'https://example.com/x')] }));
  await calm(); await syncDownloads();
  assert.deepEqual(openLinks().items.map((i) => i.name), ['conversations-003.zip', 'projects-000.zip'], 'the first part came in a moment ago, and strange addresses are left out');
  assert.equal(openLinks(Date.now() + 25 * 3_600_000).expired, true);
  zip(down('conversations-003.zip'), { 'conversations.json': [conversation('dl4', 'Last part', [msg('1', TOP, 'human', 'Last', T)], T)] });
  await calm(); await syncDownloads();
  assert.ok(chat('claude-export:dl4')); assert.deepEqual(openLinks().items.map((i) => i.name), ['projects-000.zip']);
  // This part has no chats at all, and that's fine.
  const uuid = (c) => `0c1f0000-0000-4000-8000-00000000000${c}`, emptied = (c, more) => ({ [`projects/${uuid(c)}.json`]: { uuid: uuid(c), name: '', description: '', is_private: true, is_starter_project: false, prompt_template: '', docs: [], ...more } });
  zip(down('projects-000.zip'), { [`projects/${uuid('a')}.json`]: { uuid: uuid('a'), name: 'Garden', prompt_template: '', docs: [] }, ...emptied('b'), ...emptied('c', { is_starter_project: true, docs: [{ uuid: 'f', filename: '', content: '' }] }) });
  await calm(); await syncDownloads();
  assert.equal(openLinks(), null); assert.deepEqual(importHistory()[0].ok, { chatgpt: 0, claude: 0, gemini: 0, grok: 0, added: 0, changed: 0, projects: 1 }, 'deleted ones don’t count');
  zip(at('gone.zip'), emptied('d')); assert.equal((await importFile(at('gone.zip'))).projects, 0, 'fine as well');
});
test('Downloads: changes worth a look', () => {
  for (const n of ['a.zip', 'conversations.json', 'conversations-000', 'Takeout/My Activity']) assert.ok(maybeExport(n), n);
  for (const n of ['a.pdf', 'x.zip.crdownload', 'x.download', 'p/node_modules/q/r']) assert.ok(!maybeExport(n), n);
});
