// New versions: the three tools through their own update command, and this app through the releases of its repository.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { APP, fakeMac, makeApp, packed, versionAt } from './mac.mjs';
import { app, put, tmp, until } from './helper.mjs';
import { KEY } from '../demo/fake-apis.mjs';
import { zip } from '../tools/zip.mjs';

const ROOT = path.join(import.meta.dirname, '..'), HERE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const NEXT = '98.2.0', TOP = `ai-command-center-${NEXT}`;
const mac = fakeMac(tmp()), place = path.join(tmp(), 'With spaces', 'Applications'), installed = path.join(place, APP);
process.env.PATH = mac.path;
process.env.HOME = tmp(); // the installer keeps its download there
process.env.ACC_BUNDLE = installed;
makeApp(installed, HERE);

const a = await app();
const { ASKED, FILES, PAGES } = await import('../demo/fake-apis.mjs');
const { appUpdate, checkApp, goesIn, newer, pendingInstall, restart, startAppUpdates, unpack, whileAway } = await import('../server/app-update.mjs');
const { hold, inUse, run } = await import('../server/cli.mjs');
const { tools, updateTool, updateTools } = await import('../server/updates.mjs');
const { listen } = await import('../server/events.mjs');
const { kvSet } = await import('../server/db.mjs');
const world = (w) => put(process.env.ACC_FAKE_WORLD, w);
const updates = path.join(process.env.ACC_HOME, 'updates');

// ---- The three tools ----
test('each tool runs its own update command, and the pane says what changed', async () => {
  world({ claude: { version: '2.1.337', update: { to: '2.1.358' } }, gemini: { version: '1.1.2', update: { to: '1.6.4' } } });
  await a.post('updates/check');
  const d = await until(async () => { const r = await a.get('updates'); return Object.values(r.tools).every((t) => t.at) && !r.app.checking && r; });
  assert.deepEqual(['claude', 'chatgpt', 'gemini'].map((id) => [d.tools[id].state, d.tools[id].version, d.tools[id].from]), [['current', '2.1.358', '2.1.337'], ['current', '0.180.0', null], ['current', '1.6.4', '1.1.2']]);
  assert.ok(Date.now() - d.tools.gemini.changedAt < 60_000);
  assert.equal(d.tools.chatgpt.changedAt, null);
  // A tool with a new version is asked again, so everything else knows about it.
  await until(async () => (await a.get('state')).providers.gemini.status.version === '1.6.4');
});

test('one that is writing a reply comes last and doesn’t hold up the others', async () => {
  world({ claude: { version: '2.1.337', update: { to: '2.1.358' } }, chatgpt: { version: '0.179.0', update: { to: '0.180.0' } } });
  const before = Date.now();
  process.env.ACC_FAKE_SPEED = '9';
  try {
    const { id } = await a.post('rooms', { seats: [{ provider: 'claude', role: 'planner' }], lead: 'claude', text: 'Pick a colour.' });
    await until(() => a.calls().some((c) => c.id === 'claude' && c.prompt?.includes('Pick a colour.'))); process.env.ACC_FAKE_SPEED = '0.01'; // only this reply takes long
    await a.post('updates/check');
    const d = await until(async () => { const r = await a.get('updates'); return r.tools.gemini.at > before && r.tools.chatgpt.at > before && r.tools.grok.at > before && r; });
    assert.equal(d.tools.claude.state, 'waiting'); await a.post('room/stop', { id });
    await until(async () => { const { claude } = (await a.get('updates')).tools; return claude.state === 'current' && claude.version === '2.1.358'; });
  } finally { process.env.ACC_FAKE_SPEED = '0.01'; world({}); }
});

test('a tool that is too old for the app is updated as soon as it is noticed', async () => {
  const gemini = async () => (await a.get('state')).providers.gemini.status;
  world({ gemini: { version: '1.1.2', update: { to: '1.6.4' } } });
  await a.post('settings', { updates: { auto: false } }); await a.post('limits/check', { provider: 'gemini' });
  assert.deepEqual([(await gemini()).state, (await gemini()).updating], ['outdated', false], 'switched off: it only says so');
  await a.post('settings', { updates: { auto: true } }); await a.post('limits/check', { provider: 'gemini' });
  await until(async () => { const s = await gemini(); return s.state === 'ready' && s.version === '1.6.4'; });
  world({});
});

test('updateTool tells what happened, and problems come in plain words', async () => {
  world({ claude: { version: '1.0.0', update: { to: '1.1.0' } }, chatgpt: { update: { fail: 'curl: (7) Failed to connect to 127.0.0.1 port 9' } }, gemini: { update: { fail: 'open /opt/agy: permission denied' } } });
  const [claude, again, codex, agy] = await Promise.all([updateTool('claude'), updateTool('claude'), updateTool('chatgpt'), updateTool('gemini')]);
  assert.deepEqual(claude, { ok: true, before: '1.0.0', after: '1.1.0', error: null });
  assert.equal(claude, again, 'the same update, not a second one');
  assert.deepEqual(codex, { ok: false, before: '0.180.0', after: '0.180.0', error: 'The server for Codex updates couldn’t be reached.' });
  assert.match(agy.error, /isn’t allowed to replace itself/);
  assert.equal(tools().chatgpt.state, 'failed');
  // It waits before the next try, unless someone asks.
  world({});
  await updateTools();
  assert.equal(tools().chatgpt.state, 'failed');
  await updateTools({ all: true });
  assert.equal(tools().chatgpt.state, 'current');
});

test('a tool that Homebrew looks after shows the command instead', async () => {
  world({ claude: { update: { says: 'Claude is managed by Homebrew.\nUpdate available: 2.1.337 → 2.1.352\n\nTo update, run:\n  brew upgrade claude-code\n\nTip: more' } } });
  const r = await updateTool('claude');
  assert.equal(r.ok, false); assert.equal(r.manual, 'brew upgrade claude-code');
  assert.equal(tools().claude.state, 'manual');
  world({});
});

test('an update waits for a reply in progress, and a new reply waits for the update', async () => {
  const dir = tmp(), tool = path.join(dir, 'tool.mjs'), log = path.join(dir, 'log');
  fs.writeFileSync(tool, `import fs from 'node:fs'; const w = process.argv[2]; if (w === '--version') console.log('1.0.0'); else { fs.appendFileSync(${JSON.stringify(log)}, w + ' starts\\n'); setTimeout(() => fs.appendFileSync(${JSON.stringify(log)}, w + ' ends\\n'), 400); }`);
  await a.post('settings', { binPaths: { claude: tool } });
  const reply = run(tool, ['first']);
  await until(() => fs.existsSync(log));
  assert.equal(inUse(tool), 1);
  const update = updateTool('claude');
  await until(() => tools().claude.state === 'waiting');
  await reply;
  await until(() => tools().claude.state === 'updating');
  await run(tool, ['second']);
  assert.equal((await update).ok, true);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['first starts', 'first ends', 'update starts', 'update ends', 'second starts', 'second ends']);
  assert.equal(inUse(tool), 0);
  // Stopping a reply that waits for an update works at once.
  const free = hold(tool), stop = new AbortController(), held = run(tool, ['third'], { signal: stop.signal });
  stop.abort();
  await assert.rejects(held, /Stopped/);
  free();
  await a.post('settings', { binPaths: { claude: '' } });
});

// ---- This app ----
const project = (version = NEXT, top = `ai-command-center-${version}`, more = {}) => {
  const files = { 'package.json': JSON.stringify({ name: 'ai-command-center', version }), 'install.sh': fs.readFileSync(path.join(ROOT, 'install.sh')), 'app.zip': packed(version), ...more };
  return Object.entries(files).filter(([, data]) => data !== null).map(([n, data]) => ({ name: `${top}/${n}`, data, mode: n === 'install.sh' ? 0o100755 : 0o100644 }));
};
const LATEST = '/repos/shrlak/ai-command-center/releases/latest', FILE = '/repos/shrlak/ai-command-center/releases/assets/7';
const sha = (d) => `sha256:${createHash('sha256').update(d).digest('hex')}`;
/** Publishes a release at the stand-in for GitHub. */
function publish(data, { version = NEXT, asset = {}, file = {}, ...release } = {}) {
  PAGES[LATEST] = { tag_name: `v${version}`, body: '- Something new', published_at: new Date().toISOString(), assets: [{ id: 7, name: `ai-command-center-${version}.zip`, size: data.length, digest: sha(data), ...asset }], ...release };
  FILES[FILE] = { data, ...file };
}
const look = async (opts) => { await checkApp(opts); return appUpdate(); };
const leftovers = () => (fs.existsSync(updates) ? fs.readdirSync(updates).filter((n) => /^\d/.test(n)) : []);

test('versions are compared as numbers', () => {
  assert.ok(newer('1.10.0', '1.9.9') && newer('2.0.0', '1.99.99') && !newer('1.1.0', '1.1.0') && !newer('1.1.0', '1.1.1'));
});

test('without a repository or a release, one sentence says what is missing, and nobody has to be signed in at GitHub', async () => {
  const before = PAGES[LATEST];
  delete PAGES[LATEST];
  let r = await look();
  assert.equal(r.missing, 'repo'); assert.match(r.error, /no repository shrlak\/ai-command-center/);
  PAGES['/repos/shrlak/ai-command-center'] = { full_name: 'shrlak/ai-command-center' };
  r = await look();
  assert.equal(r.missing, 'release'); assert.equal(r.error, 'shrlak/ai-command-center has no release yet.');
  PAGES[LATEST] = before;
  const path0 = process.env.PATH; process.env.PATH = '/nowhere'; // no gh either
  for (const githubToken of ['', 'an-old-token']) {
    await a.post('settings', { githubToken });
    r = await look();
    assert.deepEqual([r.state, r.missing, r.error], ['current', null, null], githubToken || 'not signed in');
  }
  process.env.PATH = path0;
  await a.post('settings', { githubToken: KEY });
  assert.equal((await look()).state, 'current');
});

test('the same or a lower version, and releases of something else, change nothing', async () => {
  publish(zip(project('0.9.0')), { version: '0.9.0' });
  assert.equal((await look()).state, 'current');
  for (const asset of [{ name: 'something-else.zip' }, { digest: null }, { digest: 'md5:1' }, { size: 5e9 }, { id: '7/../../x' }]) {
    publish(zip(project()), { asset });
    const r = await look();
    assert.deepEqual([r.state, r.missing], ['missing', 'other'], JSON.stringify(asset));
  }
  publish(zip(project()), { tag_name: 'latest' });
  assert.equal((await look()).missing, 'other');
  assert.equal(ASKED.length, 0, 'nothing was downloaded');
});

test('a tampered, cut or foreign download is thrown away', async () => {
  const good = zip(project());
  const wrong = Buffer.from(good); wrong[200] ^= 1;
  const cases = [
    [() => publish(wrong, { asset: { digest: sha(good) } }), /checksum/],
    [() => publish(good, { asset: { size: good.length - 10 } }), /larger than GitHub says/],
    [() => publish(good, { asset: { size: good.length + 10 } }), /stopped before the end/],
    [() => publish(good, { file: { stopAt: 1000 } }), /can’t be reached|stopped|aborted|terminated/i],
    [() => publish(Buffer.from('no zip at all')), /damaged/],
    [() => publish(zip(project('98.1.0', TOP))), /something else than the release says/],
    [() => publish(zip(project(NEXT, TOP, { 'package.json': '{"name":"other","version":"98.2.0"}' }))), /something else than the release says/],
    [() => publish(zip(project(NEXT, TOP, { 'app.zip': null }))), /incomplete/],
    [() => publish(zip(project(NEXT, TOP, { 'app.zip': packed('98.1.0') }))), /isn't the version it says/],
    [() => publish(zip(project(NEXT, TOP, { 'app.zip': packed(NEXT, 'com.example.other') }))), /isn't the version it says/],
  ];
  for (const [prepare, why] of cases) {
    prepare();
    const r = await look();
    assert.equal(r.state, 'failed'); assert.match(r.error, why);
    assert.deepEqual(leftovers(), []); assert.equal(pendingInstall(), null);
  }
  assert.equal(versionAt(installed), HERE);
});

test('a zip can’t write outside its folder, bring links or name a file twice', async () => {
  const dir = tmp(), file = path.join(dir, 'x.zip');
  const refuse = async (extra) => { const to = path.join(dir, 'out', String(Math.random())); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(file, zip([...project(), extra])); await assert.rejects(unpack(file, to, TOP), /isn’t a valid version/, extra.name); };
  for (const name of [`${TOP}/../../evil`, '../evil', '/tmp/acc-evil', 'other/evil', `${TOP}\\..\\evil`, `${TOP}/a\nb`, `${TOP}x/evil`]) await refuse({ name, data: 'x' });
  await refuse({ name: `${TOP}/link`, data: '/etc', mode: 0o120777 });
  await refuse({ name: `${TOP}/package.json`, data: '{}' });
  assert.ok(!fs.existsSync(path.join(dir, 'evil')) && !fs.existsSync(path.join(dir, 'out', 'evil')) && !fs.existsSync('/tmp/acc-evil'));
});

test('a new version is downloaded, unpacked and checked while the app keeps running', async () => {
  publish(zip(project()));
  ASKED.length = 0;
  const news = [];
  listen((type) => news.push(type));
  const r = await look();
  assert.equal(r.error, null);
  assert.deepEqual([r.state, r.next.version, r.next.notes, r.next.url], ['ready', NEXT, '- Something new', `https://github.com/shrlak/ai-command-center/releases/tag/v${NEXT}`]);
  assert.ok(ASKED.length === 1 && !ASKED[0].headers.authorization, 'the other server never sees the token');
  assert.ok(news.includes('settings'), 'the tab and the menu hear about it');
  assert.equal((await a.get('live')).update, NEXT);
  assert.deepEqual(leftovers(), [NEXT]);
  assert.deepEqual(fs.readdirSync(path.join(updates, NEXT)).sort(), [APP, 'install.sh', 'ready.json']);
  assert.equal(versionAt(path.join(updates, NEXT, APP)), NEXT);
  assert.equal(versionAt(installed), HERE);
  assert.ok(!mac.log().includes('open '));
  assert.ok(!mac.log().includes('curl '), 'everything it needs is in the release');
  assert.match(mac.log(), /codesign --verify --deep --strict /);
  // Looking again downloads nothing.
  await look();
  assert.equal(ASKED.length, 1);
});

/** Does what the Mac app does when it quits: starts the installer, then ends. */
const quit = async (reopen) => {
  const p = pendingInstall(), old = spawn('sleep', ['0.6']);
  const code = await new Promise((r) => execFile('/bin/bash', [p.script, '--swap'], { env: { PATH: process.env.PATH, HOME: a.dir, ...p.env, ACC_PID: String(old.pid), ACC_REOPEN: reopen || '' } }, (e) => r(e?.code || 0)));
  assert.notEqual(old.exitCode, null, 'the installer waited until the app was gone');
  return code;
};

test('restarting waits for a reply that is being written', async () => {
  let writing = true, asked = 0;
  listen((type) => { if (type === 'restart') asked++; });
  const go = restart(() => writing);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(asked, 0); assert.equal(appUpdate().restarting, true);
  writing = false; await go;
  assert.equal(asked, 1);
  await restart(() => true, false);
  assert.equal(appUpdate().restarting, false);
});

test('a finished version goes in by itself only while nobody is at the Mac and nothing is going on', () => {
  const now = { auto: true, version: NEXT, failed: null, tried: null, idle: 700, locked: false, busy: false };
  assert.equal(goesIn(now), true);
  assert.equal(goesIn({ ...now, idle: 0, locked: true }), true, 'a locked screen is enough');
  assert.equal(goesIn({ ...now, tried: '98.1.0' }), true, 'the version before had its own try');
  for (const [no, why] of [[{ idle: 599 }, 'somebody was just here'], [{ busy: true }, 'a reply, a question or an import'], [{ busy: true, locked: true }, 'also when the screen is locked'], [{ auto: false }, 'switched off'], [{ version: undefined }, 'nothing is ready'], [{ failed: 'macOS said no' }, 'it failed'], [{ tried: NEXT }, 'it had its try']]) assert.equal(goesIn({ ...now, ...no }), false, why);
});

test('while nobody is at the Mac it restarts once, quietly', async () => {
  const asked = [], hear = (type, data) => { if (type === 'restart') asked.push(data.quiet); };
  listen(hear);
  assert.equal((await a.get('updates')).app.alone, true);
  await whileAway({ idle: 5, locked: false }, () => false); await whileAway({ idle: 5000, locked: false }, () => true);
  assert.deepEqual(asked, []);
  await whileAway({ idle: 5000, locked: false }, () => false);
  assert.deepEqual(asked, [true]);
  await restart(() => true, false); // the restart didn't come about
  await whileAway({ idle: 5000, locked: true }, () => false);
  assert.deepEqual(asked, [true], 'no second time for the same version');
  await restart(() => false); await restart(() => true, false);
  assert.deepEqual(asked, [true, false], 'the button still works, and the app comes to the front');
  kvSet('app-update-tried', null);
});

test('a chat or group that goes on by itself once a limit has reset comes first', async () => {
  const { updateWhileAway } = await import('../server/index.mjs');
  let asked = 0;
  listen((type) => { asked += type === 'restart'; });
  const away = async (kind, more) => { kvSet('again', { x: { kind, id: 'x', out: { claude: { at: Date.now() + 3_600_000 } }, tries: 0, ...more } }); await updateWhileAway({ idle: 5000, locked: true }); return asked; };
  assert.deepEqual([await away('chat'), await away('room')], [0, 0]);
  assert.equal(await away('chat', { held: true }), 1, 'this one only waits for you');
  await restart(() => true, false); kvSet('again', null); kvSet('app-update-tried', null);
});

test('if macOS says no, the old version stays and the pane says what to do', async () => {
  for (const how of ['out', 'in']) {
    mac.deny(how); mac.clear();
    assert.equal(await quit('open'), 0);
    assert.equal(versionAt(installed), HERE, how);
    assert.equal(versionAt(path.join(updates, NEXT, APP)), NEXT, 'still there for another try');
    assert.match(mac.log(), /open .*AI Command Center\.app/, 'and the old one opens again');
    startAppUpdates();
    assert.match(appUpdate().error, /App Management/);
    assert.equal(pendingInstall().onQuit, false, 'not again at every quit');
    assert.equal(appUpdate().alone, false);
  }
  mac.clear(); await quit('quiet');
  assert.match(mac.log(), /open -g .*AI Command Center\.app/, 'after a quiet restart it comes back behind everything else');
  mac.deny(null);
  mac.breakSignature(true); await quit(); mac.breakSignature(false); startAppUpdates();
  assert.match(appUpdate().error, /damaged/);
  assert.equal(versionAt(installed), HERE);
  assert.deepEqual(fs.readdirSync(place), [APP]);
  kvSet('app-update-failed', null);
});

test('installs when the app quits and keeps the version before', async () => {
  assert.equal(pendingInstall().onQuit, true);
  await a.post('settings', { updates: { auto: false } });
  assert.equal(pendingInstall().onQuit, false);
  await a.post('settings', { updates: { auto: true } });
  mac.clear();
  // Somebody opens it again while the new version's signature is checked. It isn't taken away under their hands: the swap waits until it's closed.
  const plist = path.join(installed, 'Contents', 'Info.plist'), seen = path.join(tmp(), 'seen'); mac.whileSigning(`exec -a "${installed}/Contents/MacOS/AI Command Center" bash -c 'sleep 1.4; cat "${plist}" > "${seen}"; :'`);
  assert.equal(await quit(), 0);
  assert.ok(fs.readFileSync(seen, 'utf8').includes(HERE), 'the old one was still in place while it ran');
  assert.ok(!mac.log().includes('open '), 'nothing opens by itself after quitting');
  assert.equal(versionAt(installed), NEXT);
  assert.equal(versionAt(path.join(updates, 'previous', APP)), HERE);
  assert.deepEqual(fs.readdirSync(place), [APP]);
  assert.equal(fs.readFileSync(path.join(updates, 'result'), 'utf8'), `ok\n${NEXT}\n`);
});

test('a damaged app is never put in place', async () => {
  const home = tmp(), src = path.join(home, 'src'), out = path.join(home, 'out');
  for (const f of project('99.0.0', '')) { const at = path.join(src, f.name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, f.data); }
  fs.mkdirSync(out);
  const prepare = () => new Promise((ok) => execFile('/bin/bash', [path.join(src, 'install.sh'), '--prepare', out], { env: { PATH: process.env.PATH, HOME: home, TMPDIR: home } }, (e, so, se) => ok(e ? so + se : 'ready')));
  mac.breakSignature(true); assert.match(await prepare(), /damaged, so nothing was installed/); assert.deepEqual(fs.readdirSync(out), []);
  mac.breakSignature(false); assert.equal(await prepare(), 'ready'); assert.equal(versionAt(path.join(out, APP)), '99.0.0');
  assert.deepEqual(fs.readdirSync(home).filter((n) => n.startsWith('tmp.')), [], 'nothing is left behind');
});

test('a copy that can’t be exchanged where it is says so and downloads nothing', async () => {
  const away = `${place} away`;
  publish(zip(project('98.3.0')), { version: '98.3.0' });
  ASKED.length = 0;
  fs.renameSync(place, away); // as good as a disk image: nothing can be put there
  startAppUpdates();
  const r = await look();
  assert.deepEqual([r.state, r.missing, pendingInstall()], ['missing', 'place', null]); assert.match(r.error, /Move it to your Applications folder/);
  assert.equal(ASKED.length, 0);
  fs.renameSync(away, place);
  assert.equal((await look()).state, 'ready');
  assert.equal((await a.get('live')).update, '98.3.0', 'and back in Applications it goes on');
  fs.rmSync(path.join(updates, '98.3.0'), { recursive: true });
  await whileAway({ idle: 5000, locked: false }, () => false);
  assert.equal(appUpdate().state, 'idle', 'a version that was deleted by hand isn’t installed');
  startAppUpdates(); // or it would be fetched again in the middle of the next tests
  publish(zip(project()));
});

// The installer looks in /Applications first, so where the real app is installed this isn't rehearsed.
test('goes back one version by hand', { skip: fs.existsSync(`/Applications/${APP}`) && 'The app is installed on this Mac' }, async () => {
  const home = tmp(), own = path.join(home, 'Applications', APP), data = path.join(home, '.ai-command-center', 'updates');
  makeApp(own, '3.0.0'); makeApp(path.join(data, 'previous', APP), '2.9.0');
  const out = await new Promise((r) => execFile('/bin/bash', [path.join(ROOT, 'install.sh'), '--back'], { env: { PATH: process.env.PATH, HOME: home } }, (e, so, se) => r(so + se)));
  assert.match(out, /Back to version 2\.9\.0/);
  assert.deepEqual([versionAt(own), versionAt(path.join(data, 'previous', APP)), fs.readFileSync(path.join(data, 'skip'), 'utf8').trim()], ['2.9.0', '3.0.0', '3.0.0']);
});

test('the version that was left by hand isn’t offered again', async () => {
  fs.writeFileSync(path.join(updates, 'skip'), `${NEXT}\n`);
  startAppUpdates();
  assert.equal(pendingInstall(), null);
  assert.equal((await look()).state, 'current');
  // Unless you look for new versions yourself: then it's there, but still nothing happens without a click.
  const r = await look({ asked: true });
  assert.deepEqual([r.state, r.next.version], ['available', NEXT]); assert.deepEqual(leftovers(), []);
  assert.ok(fs.existsSync(path.join(updates, 'skip')));
  await a.post('updates/download');
  await until(async () => (await a.get('updates')).app.state === 'ready');
  assert.ok(!fs.existsSync(path.join(updates, 'skip')), 'asked for again, so it counts again');
  assert.equal(pendingInstall().version, NEXT);
  fs.rmSync(path.join(updates, NEXT), { recursive: true, force: true });
  startAppUpdates();
});

test('with automatic updates off, a new version waits for a click', async () => {
  await a.post('settings', { updates: { auto: false } });
  let r = await look();
  assert.deepEqual([r.state, r.next.version], ['available', NEXT]); assert.deepEqual(leftovers(), []);
  await a.post('updates/download');
  r = await until(async () => { const d = (await a.get('updates')).app; return d.state === 'ready' && d; });
  assert.equal(pendingInstall().onQuit, true, 'whoever asked for it gets it');
  await a.post('settings', { updates: { auto: true } });
});

test('a build that isn’t installed only says what is new', async () => {
  const code = `const { checkApp, appUpdate, pendingInstall } = await import(${JSON.stringify(path.join(ROOT, 'server', 'app-update.mjs'))}); await checkApp(); console.log(JSON.stringify([appUpdate(), pendingInstall()])); process.exit()`;
  const { ACC_BUNDLE, ...env } = process.env;
  const [r, p] = JSON.parse(await new Promise((ok, no) => execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env }, (e, out) => (e ? no(e) : ok(out)))));
  assert.deepEqual([r.state, r.self, r.next.version, p], ['available', false, NEXT, null]);
});

test('pack: the same files give the same zip, and private files or a wrong tag stop it', async () => {
  const dir = tmp(), root = path.join(dir, 'project');
  for (const f of project('4.5.6', '', { 'CHANGELOG.md': '# News\n\n## 4.5.6\n\n- Better\n\n## 4.5.5\n\n- Old\n', 'README.md': '', 'tools/build-dmg.sh': '', 'tools/dmg/background@2x.png': '', 'tools/dmg/old.log': 'z', 'server/secret.mjs': '' })) { const at = path.join(root, f.name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, f.data); }
  const pack = (...args) => new Promise((r) => execFile(process.execPath, [path.join(ROOT, 'tools', 'pack.mjs'), '--root', root, ...args], (e, out, err) => r({ code: e?.code || 0, text: out + err })));
  assert.equal((await pack('--tag', 'v4.5.6')).code, 0);
  const file = path.join(root, 'dist', 'ai-command-center-4.5.6.zip'), first = fs.readFileSync(file);
  assert.equal(fs.readFileSync(path.join(root, 'dist', 'notes.md'), 'utf8'), '- Better\n');
  await pack(); assert.ok(first.equals(fs.readFileSync(file)));
  const to = path.join(dir, 'out'); fs.mkdirSync(to);
  await unpack(file, to, 'ai-command-center-4.5.6');
  assert.ok(fs.statSync(path.join(to, 'ai-command-center-4.5.6', 'install.sh')).mode & 0o100);
  for (const f of ['build-dmg.sh', 'dmg/background@2x.png']) assert.ok(fs.existsSync(path.join(to, 'ai-command-center-4.5.6', 'tools', f)), `the disk image is made with ${f}`);
  const inside = (f) => path.join(to, 'ai-command-center-4.5.6', f);
  assert.ok(!fs.existsSync(inside('tools/dmg/old.log')) && !fs.existsSync(inside('server/secret.mjs')), 'only what installs the app');
  // Version 2 looks for these before it takes a new version.
  for (const f of ['install.sh', 'app/main.mjs', 'server/index.mjs', 'web/index.html', 'node_modules/htm/package.json']) assert.ok(fs.existsSync(inside(f)), f);
  assert.match((await pack('--tag', 'v4.5.7')).text, /package\.json says 4\.5\.6/);
  fs.writeFileSync(path.join(root, 'tools', 'dmg', '.env'), 'x'); assert.match((await pack()).text, /looks private/); fs.rmSync(path.join(root, 'tools', 'dmg', '.env'));
  fs.symlinkSync('/etc', path.join(root, 'tools', 'dmg', 'link')); assert.match((await pack()).text, /is a link/);
});
