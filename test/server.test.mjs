import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, WORK, app, put, until } from './helper.mjs';
import { KEY } from '../demo/fake-apis.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 8 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

test('only this app’s own page may talk to the server', async () => {
  const own = { 'x-command-center': '1' };
  const s = async (m, u, headers, body) => (await a.raw(m, u, { headers, body })).status;
  assert.equal(await s('GET', '/api/state', {}), 200);
  assert.equal(await s('GET', '/api/state', { host: 'evil.example' }), 403, 'DNS rebinding');
  assert.equal(await s('GET', '/api/state', { origin: 'https://evil.example' }), 403);
  assert.equal(await s('GET', '/api/state', { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await s('POST', '/api/settings', {}, '{}'), 403, 'a form on another site can’t send the header');
  assert.equal(await s('POST', '/api/settings', { ...own, origin: 'null' }, '{}'), 403);
  assert.equal(await s('GET', '/../server/config.mjs', {}), 404);
  assert.equal(await s('GET', '/%2e%2e/package.json', {}), 404);
  const page = await a.raw('GET', '/');
  assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'self'/);
});
test('tokens go in and never come back', async () => {
  await a.post('settings', { githubToken: KEY });
  const all = JSON.stringify([await a.get('state'), await a.post('settings', {})]);
  assert.ok(!/"(githubToken|cloudflareToken)"/.test(all));
  assert.match(all, /"hasGithubToken":true/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(a.dir, 'home', 'settings.json')).mode & 0o777, 0o600);
});
test('chats from all sources, with the right status', async () => {
  const { chats, counts } = await a.get('chats');
  assert.deepEqual(new Set(chats.map((c) => c.source)), new Set(['claude-code', 'codex', 'antigravity', 'chatgpt-export', 'claude-export', 'gemini-export', 'grok-export', 'cowork', 'grok']));
  assert.equal(counts.working, 1); assert.equal(counts.waiting, 5); assert.equal(counts.done, 2, 'one archived in Codex, one in ChatGPT');
  const w = chats.find((c) => c.status === 'working');
  assert.deepEqual(w.tasks, { done: 3, total: 5 });
  await a.post('chat/mark', { id: w.id, done: true });
  assert.equal((await a.get('chats')).counts.done, counts.done + 1);
  await a.post('chat/mark', { id: w.id, done: false });
  assert.equal((await a.get('chats')).counts.working, 1);
  // What came with an export never waits for you, however new it is.
  assert.deepEqual(new Set(chats.filter((c) => c.source.endsWith('-export')).map((c) => c.status)), new Set(['quiet', 'done']));
  const coding = await a.get('chats?kind=coding'), regular = await a.get('chats?kind=regular');
  assert.deepEqual(new Set(coding.chats.map((c) => c.source)), new Set(['claude-code', 'codex', 'antigravity', 'grok']));
  assert.equal(coding.counts.all + regular.counts.all, counts.all); assert.ok(regular.chats.some((c) => c.source === 'cowork'));
});
test('a chat is new until you’ve read it, and again with the next reply', async () => {
  const look = async () => { const [c, l] = await Promise.all([a.get('chats?limit=200'), a.get('live')]); assert.equal(l.waiting, c.counts.unread); assert.equal(c.chats.filter((x) => x.unread).length, c.counts.unread); return { n: c.counts.unread, of: (id) => c.chats.find((x) => x.id === id).unread }; };
  const { addMessages, summarize, upsertChat } = await import('../server/store.mjs');
  const at = await look(), { id, provider, source } = (await a.get('chats?status=waiting')).chats[0], set = (more) => upsertChat({ id, provider, source, nativeId: '-', ...more }); assert.equal(at.n, 5); assert.equal(at.of(id), true);
  await a.post('chat/read', { id, on: true }); assert.equal((await look()).of(id), false); assert.equal((await look()).n, 4); assert.equal((await a.get(`chat?id=${encodeURIComponent(id)}`)).chat.status, 'waiting', 'it’s still your turn');
  const reply = (mid, text, more) => { addMessages(id, [{ mid, role: 'assistant', text, ts: Date.now() }]); set({ turn: 'waiting', updatedAt: Date.now(), ...more }); summarize(id); };
  reply('new1', 'One'); assert.equal((await look()).of(id), false, 'you’re looking at it');
  await a.post('chat/read', { id, on: false }); set({ updatedAt: Date.now() + 5 }); assert.equal((await look()).of(id), false, 'nothing new was said');
  reply('new1', 'One, and a second half'); assert.equal((await look()).of(id), true, 'the reply went on after you left');
  await a.post('chat/read', { id, on: true }); await a.post('chat/read', { id, on: false }); reply('new2', 'Two', { turn: 'working' }); assert.equal((await look()).of(id), false, 'not while it’s still working');
  reply('new2', 'Two.'); assert.equal((await look()).of(id), true); await a.post('chat/mark', { id, done: true }); assert.equal((await look()).of(id), false); await a.post('chat/mark', { id, done: false });
  addMessages(id, [{ mid: 'mine', role: 'user', text: 'Thanks', ts: Date.now() }]); summarize(id); assert.equal((await look()).of(id), false, 'your own message isn’t new to you');
});
test('search looks inside messages and treats % literally', async () => {
  assert.deepEqual((await a.get('chats?search=buckles')).chats.map((c) => c.title), ['Compare beam cross-sections']);
  assert.deepEqual((await a.get('chats?search=%25')).chats.map((c) => c.title), ['Practice questions for statistics']);
});
test('the widget’s one number is the week once that stops you first', async () => {
  const { limitNow } = await import('../server/limit-store.mjs'), of = (short, long) => limitNow(short == null ? null : { left: short, resetsAt: 1 }, long == null ? null : { left: long, resetsAt: 2, week: true });
  const week = (...x) => !!of(...x)?.week;
  assert.deepEqual([week(64, 81), week(64, 15), week(10, 12), week(0, 3)], [false, false, false, false]);
  assert.deepEqual([week(64, 14), week(64, 0), week(0, 0), week(null, 80)], [true, true, true, true]);
  assert.equal(of(null, null), null); assert.equal(of(20, null).left, 20);
});
test('limits of all plans, and the widget’s summary', async () => {
  const l = await a.get('live');
  assert.deepEqual(Object.values(l.limits).map((x) => [x.name, x.short?.left, x.long.left, x.now.left]), [['Claude', 64, 81, 64], ['ChatGPT', 88, 42, 88], ['Gemini', 91, 74, 91], ['Grok', undefined, 69, 69]]);
  assert.equal(l.sessions[0].kind, 'chat');
  process.env.ACC_FAKE_SPEED = '1';
  const { id } = await a.post('rooms', { seats: SEATS, lead: 'claude', text: WORK });
  const g = await until(async () => { const s = (await a.get('live')).sessions[0]; return s.kind === 'group' && s.providers.length === 3 && s; });
  assert.equal(g.detail, 'First thoughts');
  await a.post('room/stop', { id }); process.env.ACC_FAKE_SPEED = '0.01';
});
test('projects: Git, GitHub and Cloudflare', async () => {
  const { projects } = await a.get('state');
  const p = await a.get(`project?id=${projects.find((x) => x.name === 'Robotics site').id}`);
  assert.equal(p.git.branch, 'main'); assert.equal(p.git.changed, 1);
  assert.equal(p.github.run.state, 'failure'); assert.equal(p.site.state, 'success');
  const s = await a.get(`project?id=${projects.find((x) => x.name === 'Sensor logger').id}`);
  assert.deepEqual([s.github.pulls.length, s.github.issues.length], [1, 1], 'a pull request isn’t counted as an issue');
  await a.post('settings', { githubToken: 'wrong' });
  assert.match((await a.get(`project?id=${s.id}`)).github.error, /token|credentials/i);
  await a.post('settings', { githubToken: KEY });
  await assert.rejects(a.post('projects', { path: path.join(a.dir, 'nope') }), /./);
});
test('settings: widget switches, bad values refused', async () => {
  const s = await a.post('settings', { ui: { widget: false } });
  assert.deepEqual(s.ui, { appearance: 'auto', widget: false, widgetTitles: true, widgetMac: true, menuBar: true, quick: 'Alt+Shift+Space' });
  assert.equal((await a.post('settings', { ui: { widgetMac: false } })).ui.widgetMac, false, 'memory and network can be hidden');
  assert.equal((await a.get('live')).ui.widgetMac, false, 'and the widget and the menu bar hear about it');
  await a.post('settings', { ui: { widgetMac: true } });
  await assert.rejects(a.post('settings', { ui: { appearance: 'pink' } }), /appearance/);
  await assert.rejects(a.post('settings', { plans: { claude: { price: -4 } } }), /./);
});
test('the Claude Code status line keeps the one you had', async () => {
  const file = path.join(a.dir, 'claude', 'settings.json');
  const mine = { theme: 'dark', statusLine: { type: 'command', command: 'echo mine' } };
  fs.writeFileSync(file, JSON.stringify(mine));
  await a.post('statusline', { on: true });
  const on = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(on.theme, 'dark'); assert.match(on.statusLine.command, /statusline\.mjs/);
  const { execSync } = await import('node:child_process');
  const at = Math.floor(Date.now() / 1000) + 3600;
  const out = execSync(on.statusLine.command, { input: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 70, resets_at: at } } }), encoding: 'utf8' });
  assert.equal(out.trim(), 'mine');
  // An older Claude Code can't report its limits by itself. That's what the status line is for.
  process.env.ACC_FAKE_WORLD = path.join(a.dir, 'old.json');
  put(process.env.ACC_FAKE_WORLD, { claude: { old: true } });
  assert.match((await a.post('limits/check', { provider: 'claude' })).limitsError, /Update it/);
  delete process.env.ACC_FAKE_WORLD;
  assert.equal((await a.get('live')).limits.claude.short.left, 30);
  await a.post('statusline', { on: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), mine);
  fs.writeFileSync(file, '{ broken');
  await assert.rejects(a.post('statusline', { on: true }), /left alone/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
});
test('after the app was moved, the status line names its new place', async () => {
  const { mendStatusLine } = await import('../server/limits.mjs'), file = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, '{}');
  await a.post('statusline', { on: true });
  const good = read(), gone = { ...good, theme: 'dark', statusLine: { ...good.statusLine, command: 'ELECTRON_RUN_AS_NODE=1 "/Volumes/AI Command Center/x" "/Volumes/AI Command Center/bin/statusline.mjs"' } }, other = { statusLine: { type: 'command', command: '"/nowhere/my-line.sh"' } };
  fs.writeFileSync(file, JSON.stringify(gone)); mendStatusLine();
  assert.deepEqual(read(), { ...good, theme: 'dark' });
  fs.writeFileSync(file, JSON.stringify(other)); mendStatusLine();
  assert.deepEqual(read(), other, 'somebody’s own line is left alone');
  fs.rmSync(file); mendStatusLine(); assert.ok(!fs.existsSync(file));
});
test('a signed-out tool says so in the group instead of failing silently', async () => {
  process.env.ACC_FAKE_SIGNED_OUT = 'gemini';
  await a.post('limits/check', { provider: 'gemini' });
  const r = await a.idle((await a.post('rooms', { seats: SEATS, lead: 'claude', text: WORK })).id);
  delete process.env.ACC_FAKE_SIGNED_OUT;
  assert.match(r.messages.find((m) => m.author === 'gemini').error, /isn’t signed in/);
});
test('ChatGPT can’t confirm the account for a moment: that isn’t the same as being signed out', async () => {
  const { checkProvider, readyOrWhy } = await import('../server/limits.mjs'), old = process.env.ACC_FAKE_WORLD, world = (w) => put(process.env.ACC_FAKE_WORLD, w);
  process.env.ACC_FAKE_WORLD = path.join(a.dir, 'account.json');
  const good = await checkProvider('chatgpt');
  world({ chatgpt: { unconfirmed: 'account' } });
  let s = await checkProvider('chatgpt'); assert.deepEqual([s.state, s.account, s.plan, s.limitsError], ['ready', good.account, 'ChatGPT Plus', null]);
  world({ chatgpt: { unconfirmed: 'all' } });
  s = await checkProvider('chatgpt'); assert.deepEqual([s.state, s.account, s.plan], ['ready', good.account, 'ChatGPT Plus']); assert.match(s.limitsError, /can’t be reached right now/);
  assert.equal(await readyOrWhy('chatgpt'), null, 'groups and chats still ask it');
  world({}); process.env.ACC_FAKE_SIGNED_OUT = 'chatgpt'; assert.equal((await checkProvider('chatgpt')).state, 'signed-out');
  delete process.env.ACC_FAKE_SIGNED_OUT; process.env.ACC_FAKE_WORLD = old; assert.equal((await checkProvider('chatgpt')).state, 'ready');
});
test('two samples open at once stay apart, and folders of ended runs are removed', async () => {
  const os = await import('node:os');
  const { execFileSync } = await import('node:child_process');
  const run = () => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const { prepare } = await import(${JSON.stringify(new URL('../demo/setup.mjs', import.meta.url).href)}); const r = await prepare({ live: false }); console.log(r.dir); process.exit(0)`], { encoding: 'utf8' }).trim();
  const one = run(), two = run();
  assert.notEqual(one, two);
  assert.ok(!fs.existsSync(one), 'the first run has ended, so the second one cleaned up after it');
  assert.ok(two.startsWith(os.tmpdir()));
  fs.rmSync(two, { recursive: true, force: true });
});

test('ChatGPT’s seat offers only ChatGPT’s models', async () => {
  await a.post('limits/check', { provider: 'chatgpt' });
  assert.deepEqual((await a.get('state')).providers.chatgpt.status.models.map((m) => m.id), ['gpt-9.6', 'gpt-9.6-mini', 'gpt-9.4']);
});

test('every place names the same version', async () => {
  const read = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', f), 'utf8'), { version } = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version, /version: '([\d.]+)'/.exec(read('connector/worker.mjs'))[1], /ai-command-center-([\d.]+)\/install\.sh/.exec(read('README.md'))[1], /AI-Command-Center-([\d.]+)\.dmg/.exec(read('README.md'))[1], /^## (\S+)/m.exec(read('CHANGELOG.md'))[1]], Array(6).fill(version));
});
