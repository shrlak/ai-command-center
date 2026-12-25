// tools/check.mjs: does it really notice when something of a chat is missing here?
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { app, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs'), { q } = await import('../server/db.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 8);
const check = (...options) => new Promise((done) => {
  const c = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'tools', 'check.mjs'), ...options], { env: { ...process.env, PORT: a.port } }); let out = '';
  for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  c.on('close', (code) => done({ code, out }));
});

test('it says when everything is here, and when something is missing', async () => {
  const fine = await check();
  assert.equal(fine.code, 0, fine.out); assert.match(fine.out, /Every stored chat is in the app with every message\./);
  assert.match(fine.out, /Claude Code: (\d+) of \1 chats complete/); assert.match(fine.out, /Codex: (\d+) of \1 chats complete/);
  const chat = q("SELECT chat_id id FROM messages WHERE chat_id LIKE 'claude-code:%' AND role = 'assistant' GROUP BY chat_id ORDER BY COUNT(*) DESC LIMIT 1").get().id;
  const row = q("SELECT * FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY seq LIMIT 1").get(chat);
  q('UPDATE messages SET text = ? WHERE chat_id = ? AND seq = ?').run(row.text.slice(0, row.text.length / 2), chat, row.seq);
  const half = await check(); assert.equal(half.code, 1); assert.match(half.out, /Not the same: 1\n.*"source":"Claude Code","what":"not the same".*"missing":0,"different":1/);
  q('DELETE FROM messages WHERE chat_id = ? AND seq = ?').run(chat, row.seq);
  assert.match((await check()).out, /Not the same: 1\n.*"missing":1,"different":0/);
  q("DELETE FROM chats WHERE id = ?").run(chat);
  assert.match((await check()).out, /"what":"not in the app"/);
  assert.ok(!fine.out.includes(row.text.slice(0, 20)) && !half.out.includes(row.text.slice(0, 20)), 'never a text');
});
test('a new version can be tried on a copy: it reads again what’s missing, and your data stays as it is', async () => {
  const before = q('SELECT COUNT(*) n FROM chats').get().n, projects = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'), folders = () => fs.readdirSync(projects).length, had = folders();
  q("DELETE FROM kv WHERE key = 'reader:claude-code'").run(); // what a new version does if it reads more than the last one
  const r = await check('--copy', '--port', '4897', '--seconds', '25');
  assert.equal(r.code, 0, r.out); assert.match(r.out, /The copy is gone: true Claude Code’s settings are as before: true Folders left at Claude Code: 0/);
  assert.equal(q('SELECT COUNT(*) n FROM chats').get().n, before); assert.equal(folders(), had);
});
