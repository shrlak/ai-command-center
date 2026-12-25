// A database that version 1.3.1 made starts, keeps everything, and fills in repositories and projects by itself. All names are made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { empty } from './helper.mjs';

const dir = empty(), code = path.join(dir, 'code'), T = Date.now() - 86_400_000;
Object.assign(process.env, { HOME: path.join(dir, 'me'), ACC_PACE: '0.001' });
for (const f of ['me', 'home', 'code/logger/.git', 'code/logger/src', 'code/pump/.git', 'code/tables']) fs.mkdirSync(path.join(dir, f), { recursive: true });
for (const n of ['logger', 'pump']) fs.writeFileSync(path.join(code, n, '.git', 'config'), `[remote "origin"]\n\turl = git@github.com:sample/${n}.git\n`);

// The tables of 1.3.1 that repositories and projects touch, word for word.
const old = new DatabaseSync(path.join(dir, 'home', 'data.db'));
old.exec(`
CREATE TABLE chats (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, source TEXT NOT NULL, native_id TEXT NOT NULL,
  title TEXT, first_text TEXT, last_text TEXT, last_role TEXT, cwd TEXT, branch TEXT, model TEXT, url TEXT,
  created_at INTEGER, updated_at INTEGER, message_count INTEGER DEFAULT 0,
  turn TEXT, tasks_done INTEGER, tasks_total INTEGER,
  done_at INTEGER, pinned INTEGER DEFAULT 0, note TEXT
);
ALTER TABLE chats ADD COLUMN project TEXT; ALTER TABLE chats ADD COLUMN exported_at INTEGER; ALTER TABLE chats ADD COLUMN archived INTEGER; ALTER TABLE chats ADD COLUMN read_to TEXT;
CREATE TABLE messages (
  chat_id TEXT NOT NULL, mid TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER,
  PRIMARY KEY (chat_id, mid)
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, repo TEXT, cf_account TEXT, cf_kind TEXT, cf_name TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE rooms (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT, seats TEXT NOT NULL, rounds INTEGER NOT NULL, lead TEXT NOT NULL,
  context_chats TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, stage TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT);`);
let minute = 0;
const chat = (source, id, cwd, project) => {
  const full = `${source}:${id}`, at = T - minute++ * 60_000;
  old.prepare("INSERT INTO chats (id, provider, source, native_id, title, first_text, last_text, last_role, cwd, project, created_at, updated_at, message_count, turn) VALUES (?, ?, ?, ?, ?, 'Hello', 'Yes', 'assistant', ?, ?, ?, ?, 2, 'done')").run(full, source === 'codex' ? 'chatgpt' : 'claude', source, id, id, cwd, project ?? null, at, at);
  for (const [seq, role] of [[1, 'user'], [2, 'assistant']]) old.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)').run(full, String(seq), seq, role, `${role} ${id}`, at);
};
chat('claude-code', 'mine', path.join(code, 'logger')); chat('codex', 'inside', path.join(code, 'logger', 'src')); chat('claude-code', 'pump', path.join(code, 'pump')); chat('claude-code', 'sheet', path.join(code, 'tables'));
chat('claude-export', 'outline', null, 'Thesis'); chat('claude-export', 'nameless', null, 'project-id:p-3'); chat('claude-export', 'alone', null);
old.prepare('INSERT INTO projects VALUES (?, ?, ?, NULL, NULL, NULL, NULL, ?)').run('own', 'My logger', path.join(code, 'logger'), T);
old.prepare("INSERT INTO rooms VALUES ('room', 'Which filter', 'own', '[]', 3, 'claude', '[]', 'idle', NULL, ?, ?)").run(T, T);
old.prepare('INSERT INTO kv VALUES (?, ?)').run('claude-projects', JSON.stringify({ 'p-1': 'Thesis', 'p-2': 'Study plan' }));
old.close();

const { createServer } = await import('../server/index.mjs'), { looked, startRepos } = await import('../server/repos.mjs');
const server = createServer(0); after(() => { server.closeAllConnections(); server.close(); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const get = (p) => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port: server.address().port, path: `/api/${p}`, headers: { host: 'localhost:0' } }, (r) => { let s = ''; r.on('data', (d) => (s += d)).on('end', () => (r.statusCode === 200 ? resolve(JSON.parse(s)) : reject(new Error(s)))); }).on('error', reject); });

test('a database of version 1.3.1 fills itself', async () => {
  await startRepos(); await looked();
  const { projects } = await get('state'), said = Object.fromEntries(projects.map((p) => [p.name, [p.kind, p.chats, p.auto]]));
  assert.deepEqual(said, { 'My logger': ['repo', 2, false], pump: ['repo', 1, true], tables: ['folder', 1, true], Thesis: ['claude', 1, true], 'Study plan': ['claude', 0, true], 'Claude project': ['claude', 1, true] });
  assert.equal(projects.find((p) => p.name === 'My logger').id, 'own');
  assert.deepEqual((await get('room?id=room')).project, { id: 'own', name: 'My logger', path: path.join(code, 'logger') });
  assert.equal(projects.find((p) => p.name === 'Thesis').url, 'https://claude.ai/project/p-1');
});
test('its chats are arranged, and none is lost', async () => {
  const { groups, counts } = await get('chats?by=repo');
  assert.deepEqual(groups.map((g) => [g.name || null, g.chats.map((c) => c.title)]), [['My logger', ['mine', 'inside']], ['pump', ['pump']], ['tables', ['sheet']], ['Thesis', ['outline']], ['Claude project', ['nameless']], [null, ['alone']]]);
  assert.equal(counts.all, 7);
  assert.deepEqual((await get('chats?project=own')).chats.map((c) => c.title), ['mine', 'inside']);
});
