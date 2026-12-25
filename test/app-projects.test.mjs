// Projects from the AI apps on this computer: Codex, Antigravity and Cowork. All names, folders and chats are made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { app, until } from './helper.mjs';

const a = await app(), dir = path.join(a.dir, 'me');
process.env.ACC_FAKE_WORLD = path.join(a.dir, 'world.json');
after(() => { delete process.env.ACC_FAKE_WORLD; });
const { kvGet, q } = await import('../server/db.mjs');
const { chatsByPlace, find, noteApp } = await import('../server/found.mjs');
const { looked } = await import('../server/repos.mjs');
const { noteCodexProjects } = await import('../server/sources/app-projects.mjs');
const { syncAntigravity } = await import('../server/sources/antigravity.mjs');
const { syncCowork } = await import('../server/sources/claude-app.mjs');
const { addMessages, getChat, seen, summarize, upsertChat } = await import('../server/store.mjs');
for (const t of ['chats', 'messages', 'projects', 'files']) q(`DELETE FROM ${t}`).run(); // only what's made here counts

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)); return file; };
const made = (name) => { fs.mkdirSync(path.join(dir, name), { recursive: true }); return path.join(dir, name); };
const thesis = made('thesis'), garden = made('garden'), site = made('site-copy'), sub = made('site-copy/docs');
write(path.join(site, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example/site.git\n'); write(path.join(site, '.git', 'HEAD'), 'ref: refs/heads/main\n');
let t = Date.now() - 1e6;
const PROVIDER = { codex: 'chatgpt', antigravity: 'gemini', cowork: 'claude', 'claude-code': 'claude', 'chatgpt-export': 'chatgpt' };
const chat = (source, nativeId, more) => { const id = `${source}:${nativeId}`; upsertChat({ id, provider: PROVIDER[source], source, nativeId, title: nativeId, updatedAt: ++t, ...more }); addMessages(id, [{ mid: '1', role: 'user', text: nativeId, ts: t }]); summarize(id); return id; };
const project = (id, name, folders = [], used = 1) => ({ id, name, roots: folders.map((p) => ({ path: p })), metadata: {}, createdAt: 1, updatedAt: 1, recencyAt: used });
const never = () => assert.fail('nothing to ask for');
/** Every project: its kind, its name, how many chats it has. */
const shown = async () => { find(); await looked(); return find().map((p) => `${p.kind} ${p.name} ${p.chats}`).sort(); };
const one = (name) => find().find((p) => p.name === name);

test('a Codex project with one folder is that folder, under the name it has there', async () => {
  chat('codex', 'c1', { cwd: thesis }); chat('claude-code', 's1', { cwd: thesis });
  assert.deepEqual(await shown(), ['folder thesis 2']);
  await noteCodexProjects({ data: [project('p1', 'My thesis', [thesis]), project('p2', 'The site', [sub], null), project('p3', 'Gone', [path.join(dir, 'gone')]), project('p4', '', [garden])], nextCursor: null }, never);
  assert.deepEqual(await shown(), ['folder My thesis 2', 'folder garden 0', 'repo site 0'], 'a repository keeps its name, and a folder that’s gone isn’t shown');
  assert.deepEqual([one('My thesis').path, one('site').repo, one('site').path, one('site').url], [thesis, 'example/site', site, null]);
  assert.equal(chatsByPlace({}).groups[0].name, 'My thesis');
  const { id } = one('My thesis');
  await noteCodexProjects({ data: [project('p1', 'Thesis, final', [thesis])] }, never);
  assert.deepEqual(await shown(), ['folder Thesis, final 2']); assert.equal(one('Thesis, final').id, id, 'the same project under a new name');
});

test('one without a folder, or with several, stands for itself and has its chats', async () => {
  const asked = [], threads = { p5: ['c2', 'c3', 'elsewhere'], p6: ['c4', 'c5'] };
  const ask = async (calls) => { asked.push(...calls.map((c) => `${c.method} ${c.params.projectId}`)); return Object.fromEntries(calls.map((c) => [c.as, { data: threads[c.as].map((id) => ({ id })) }])); };
  chat('codex', 'c2', { cwd: made('Codex/2030-01-01') }); chat('codex', 'c3', { cwd: site, repo: 'example/site' }); chat('codex', 'c4', { cwd: garden }); chat('codex', 'c5', { cwd: garden });
  const all = () => [project('p5', 'Season plan', [], 5), project('p6', 'House', [garden, made('attic')], 6), project('p7', 'Never used', [], null)];
  await noteCodexProjects({ data: all() }, ask);
  assert.deepEqual(asked, ['thread/list p5', 'thread/list p6']);
  assert.deepEqual(await shown(), ['chatgpt House 2', 'chatgpt Never used 0', 'chatgpt Season plan 1', 'folder thesis 2', 'repo site 1'], 'what is in a repository stays there');
  const seen = await a.get(`project?id=${one('Season plan').id}`);
  assert.deepEqual([seen.app, seen.web, seen.url, seen.kind], ['Codex', null, null, 'chatgpt']);
  assert.deepEqual((await a.get(`chats?project=${seen.id}`)).chats.map((c) => c.id), ['codex:c2']);
  await noteCodexProjects({ data: all() }, never);
  threads.p6 = ['c5'];
  await noteCodexProjects({ data: [all()[0], project('p6', 'House', [garden, made('attic')], 7), all()[2]] }, ask);
  assert.deepEqual((await shown()).filter((x) => /House|garden/.test(x)), ['chatgpt House 1', 'folder garden 1'], 'a chat that left the project');
});

test('long lists come in pages, and a Codex without projects changes nothing', async () => {
  const names = Array.from({ length: 5 }, (_, i) => project(`n${i}`, `Idea ${i}`, [], null));
  const ask = async ([c]) => { const from = +c.params.cursor; return { [c.method]: { data: names.slice(from, from + 2), nextCursor: from + 2 < 5 ? String(from + 2) : null } }; };
  await noteCodexProjects({ data: names.slice(0, 1), nextCursor: '1' }, ask);
  const now = await shown(); assert.equal(now.filter((x) => x.startsWith('chatgpt Idea')).length, 5);
  for (const old of [undefined, { error: 'unknown variant `project/list`' }]) await noteCodexProjects(old, never);
  await noteCodexProjects({ data: [], nextCursor: '1' }, async () => ({ 'project/list': { error: 'busy' } }));
  assert.deepEqual(await shown(), now);
  await noteCodexProjects({ data: [] }, never);
  assert.ok(!(await shown()).some((x) => x.startsWith('chatgpt')), 'deleted in Codex, gone here');
});

test('the app itself asks Codex for them', async () => {
  fs.writeFileSync(process.env.ACC_FAKE_WORLD, JSON.stringify({ chatgpt: { projects: [project('w1', 'From the app', [], 3), project('w2', 'Second'), project('w3', 'Third')], threads: { w1: ['c2'] } } }));
  const { status } = await a.post('limits/check', { provider: 'chatgpt' }); assert.equal((status || (await a.get('state')).providers.chatgpt.status).state, 'ready');
  await until(() => one('Third'));
  assert.equal(one('From the app').chats, 1);
});

test('Antigravity keeps a file for each project, and its list says which chat is in which', async () => {
  const at = (...p) => path.join(a.dir, ...p), uri = (p) => `file://${p}`, agy = new DatabaseSync(at('antigravity', 'conversation_summaries.db')), id = randomUUID();
  agy.exec("DELETE FROM conversation_summaries; ALTER TABLE conversation_summaries ADD COLUMN project_id TEXT NOT NULL DEFAULT ''");
  const file = (name, o) => write(at('config', 'projects', `${name}.json`), o);
  file('default-cli-project', { id: 'default-cli-project', name: 'CLI Project', projectResources: {} });
  file(id, { id, name: 'Photo ideas', projectResources: {}, updatedAt: '2030-01-01T00:00:00Z' });
  file('x1', { id: 'x1', name: 'Attic', projectResources: { resources: [{ gitFolder: { folderUri: uri(made('attic')), defaultBranch: 'main' } }] } });
  file('broken', '{'); write(at('config', 'projects', 'notes.txt'), 'no');
  const add = (cid, folder, pid) => agy.prepare("INSERT INTO conversation_summaries VALUES (?, ?, 'Hello', ?, ?, ?, 0, '', ?)").run(cid, cid, new Date(++t).toISOString(), new Date(t).toISOString(), JSON.stringify(folder ? [uri(folder)] : []), pid);
  add('g1', null, id); add('g2', path.join(dir, 'attic'), 'x1'); add('g3', null, 'default-cli-project'); add('g4', null, 'deleted');
  assert.equal(syncAntigravity(), 4);
  assert.deepEqual((await shown()).filter((x) => /Photo|Attic|CLI/.test(x)), ['folder Attic 1', 'gemini Photo ideas 1']);
  assert.equal((await a.get(`project?id=${one('Photo ideas').id}`)).app, 'Antigravity');
  assert.equal(syncAntigravity(), 0, 'nothing new, nothing to do');
  agy.prepare("UPDATE conversation_summaries SET project_id = ? WHERE conversation_id = 'g3'").run(id); agy.close();
  assert.equal(syncAntigravity(), 1); assert.equal(one('Photo ideas').chats, 2);
});

test('Cowork keeps one list, and every chat says its project', async () => {
  const at = (...p) => path.join(a.dir, 'claude-app', 'local-agent-mode-sessions', 'me', 'org', ...p), line = (role, text) => `${JSON.stringify({ type: role, uuid: randomUUID(), timestamp: new Date(++t).toISOString(), message: { role, content: role === 'user' ? text : [{ type: 'text', text }], stop_reason: 'end_turn' } })}\n`;
  const said = (id, more) => { write(at(`local_${id}.json`), { cliSessionId: id, title: id, createdAt: t, isArchived: false, ...more }); write(at(`local_${id}`, '.claude', 'projects', '-x', `${id}.jsonl`), line('user', 'Hi') + line('assistant', 'Hello')); };
  write(at('spaces.json'), { spaces: [{ id: 'sp1', name: 'Taxes', folders: [], instructions: 'Be exact.' }, { id: 'sp2', name: 'Moving', folders: [{ path: made('moving') }] }, { id: 'sp3', folders: [] }] });
  said('k1', { spaceId: 'sp1' }); said('k2', { spaceId: 'sp2' }); said('k3', {});
  await syncCowork();
  assert.deepEqual((await shown()).filter((x) => /Taxes|Moving|claude/.test(x)), ['claude Taxes 1', 'folder Moving 1'], 'a chat without a folder of its own is in the folder of its project');
  const p = await a.get(`project?id=${one('Taxes').id}`); assert.deepEqual([p.app, p.text.instructions], ['Cowork', 'Be exact.']);
  // Someone who had the app before: what's new about a chat comes in once, and what you marked stays.
  q("UPDATE chats SET project_key = NULL, note = 'mine', pinned = 1 WHERE id = 'cowork:k1'").run(); q("DELETE FROM messages WHERE chat_id = 'cowork:k1' AND role = 'user'").run(); q("DELETE FROM kv WHERE key = 'reader:cowork'").run();
  seen('cowork:k1'); const unread = () => ['k1', 'k2'].map((x) => getChat(`cowork:${x}`).chat.unread); assert.deepEqual(unread(), [false, true]);
  await syncCowork([at('local_k3.json')]);
  const now = q("SELECT project_key, note, pinned, message_count, done_at FROM chats WHERE id = 'cowork:k1'").get();
  assert.deepEqual({ ...now }, { project_key: 'claude:sp1', note: 'mine', pinned: 1, message_count: 2, done_at: null });
  assert.deepEqual(unread(), [false, true], 'what you had read stays read, and the rest stays new');
  fs.appendFileSync(at('local_k1', '.claude', 'projects', '-x', 'k1.jsonl'), line('assistant', 'One more thing')); await syncCowork(); assert.deepEqual(unread(), [true, true]);
  seen('cowork:k1'); assert.deepEqual(unread(), [false, true]);
  assert.equal(await syncCowork(), 0); assert.equal(kvGet('reader:cowork'), 1);
});

test('what you add, change or remove is yours', async () => {
  noteApp('codex', [{ key: 'chatgpt:q1', name: 'Loose', folders: [], chats: ['codex:c2'] }, { key: 'chatgpt:q2', name: 'Named in Codex', folders: [thesis] }]);
  await a.post('projects', { path: thesis, name: 'Mine' });
  assert.ok(!(await shown()).some((x) => /Named in Codex/.test(x))); assert.equal(one('Mine').chats, 2);
  const { id } = one('Loose'); await a.post('projects', { id, name: 'Loose ends' });
  noteApp('codex', [{ key: 'chatgpt:q1', name: 'Loose again', folders: [], chats: ['codex:c2'] }]);
  assert.deepEqual((await shown()).filter((x) => /Loose/.test(x)), ['chatgpt Loose ends 1']);
  await a.post('project/delete', { id });
  assert.ok(!(await shown()).some((x) => /Loose/.test(x)));
});
