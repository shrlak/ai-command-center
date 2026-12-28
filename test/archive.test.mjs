// What's archived at claude.ai, as Claude Code itself says it: such chats are done at once, and come back when they're taken out of the archive.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { app, put, until } from './helper.mjs';

process.env.ACC_PACE = '1000'; // once it runs, the app looks a single time while this file is at it
const { calls, get, post } = await app(), FILE = process.env.ACC_FAKE_CLOUD;
const MIN = 60_000, HOUR = 60 * MIN, sid = (n) => `session_01Away${String(n).padStart(12, '0')}`, id = (n) => `claude-cloud:${sid(n)}`;
const chat = (n, title, age) => ({ id: sid(n), title, repo: null, lines: [{ by: 'you', text: `Question ${n}`, at: Date.now() - age - 1000 }, { by: 'claude', text: `Answer ${n}`, at: Date.now() - age }] });
let shelf;
const there = () => JSON.parse(fs.readFileSync(FILE, 'utf8')).chats, set = (chats) => put(FILE, { chats, shelf }), change = (n, fn) => { const all = there(); fn(all.find((c) => c.id === sid(n))); set(all); };
set([chat(1, 'Put away', 2 * HOUR), chat(2, 'Also away', 3 * HOUR), chat(3, 'Still open', 4 * HOUR)]);
const cloud = await import('../server/sources/claude-cloud.mjs'), { q } = await import('../server/db.mjs'), { getChat } = await import('../server/store.mjs');
const { SCRATCH_DIR } = await import('../server/config.mjs');
const { startBackground } = await import('../server/index.mjs');
const questions = () => calls().filter((c) => c.prompt === 'archive').length, done = () => [1, 2, 3].map((n) => getChat(id(n))?.chat.status === 'done');
const fetchAll = async () => { for (let n = 0; n < 20; n++) { const p = await until(() => cloud.nextLoad('main', 0.0001) || (q('SELECT COUNT(*) n FROM cloud WHERE gone < 2 AND (loaded_at IS NULL OR stale = 1)').get().n ? null : 'none')); if (p === 'none') return; await p; } };
const list = async () => { await cloud.syncClaudeCloud(); await cloud.syncClaudeCloud(); await fetchAll(); };

test('Claude Code is asked in a folder of the app, without any tools', async () => {
  await list(); assert.deepEqual(done(), [false, false, false]);
  assert.equal(await cloud.readShelf(), 0, 'nothing is archived yet');
  const { args, cwd } = calls().find((c) => c.prompt === 'archive');
  assert.deepEqual([args[args.indexOf('--tools') + 1], args.includes('--safe-mode'), args.includes('--strict-mcp-config'), args.includes('--no-session-persistence')], ['', true, true, true]);
  assert.equal(fs.realpathSync(cwd), fs.realpathSync(SCRATCH_DIR));
});

test('archived chats are done at once, though Claude Code still lists them', async () => {
  shelf = 1; for (const n of [1, 2]) change(n, (c) => { c.archived = c.listed = true; }); // one chat on a page
  const before = questions();
  assert.equal(await cloud.readShelf(), 2); assert.deepEqual(done(), [true, true, false]);
  assert.equal(questions() - before, 2, 'both pages were asked for');
  assert.equal(await cloud.readShelf(), 0, 'nothing new');
  change(1, (c) => c.lines.push({ by: 'claude', text: 'A late line.', at: Date.now() - 1000 })); await list();
  assert.deepEqual(done(), [true, true, false], 'whatever the list looks like');
  assert.equal(getChat(id(1)).messages.at(-1).text, 'A late line.', 'its last answer is here all the same');
  assert.equal((await get(`chat?id=${encodeURIComponent(id(1))}`)).cloud.gone, true);
});

test('a chat taken out of the archive comes back, and what you marked as done stays done', async () => {
  await post('chat/mark', { id: id(3), done: true });
  change(2, (c) => { c.archived = false; });
  assert.equal(await cloud.readShelf(), 1); assert.deepEqual(done(), [true, false, true]);
  await list(); assert.deepEqual(done(), [true, false, true]);
});

test('a message to a chat that has just been archived is refused, and the chat stays done', async () => {
  for (let n = 0; n < 5; n++) {
    change(1, (c) => { c.archived = false; }); assert.equal(await cloud.readShelf(), 1); assert.equal(done()[0], false);
    change(1, (c) => { c.archived = true; }); // the app doesn't know yet
    await post('chat/say', { id: id(1), text: `Hello ${n}?` });
    const t = await until(async () => { const x = (await get(`chat?id=${encodeURIComponent(id(1))}`)).turns.at(-1); return x?.state === 'failed' && x.text.includes(String(n)) && x; });
    assert.equal(t.gone, true); assert.equal(done()[0], true);
    await post('chat/drop', { id: id(1), turn: t.id });
  }
});

test('the app looks by itself, and right after it starts', async () => {
  change(2, (c) => { c.archived = true; }); startBackground();
  await until(() => done()[1]);
});

test('an answer that isn’t about the archive changes nothing, and isn’t asked for again right away', async () => {
  shelf = 'plain'; set(there()); const before = questions();
  for (let n = 0; n < 3; n++) assert.equal(await cloud.readShelf(), 0);
  assert.equal(questions() - before, 1); assert.deepEqual(done(), [true, true, true]);
});
