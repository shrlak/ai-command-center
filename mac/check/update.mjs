// The way an installed app really gets a new version: from the last release to this one, back, and on to a later one. A small server here plays GitHub.
// It replaces the app in Applications and uses the real data folder, so it only runs on a build machine.
//   node update.mjs <zip of the last release> <zip of this version>
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (!process.env.CI) { console.error('This replaces the app in Applications, so it only runs on a build machine.'); process.exit(1); }
const [last, next] = process.argv.slice(2).map((f) => path.resolve(f)), ROOT = path.join(import.meta.dirname, '..', '..'), NAME = 'AI Command Center', APP = `/Applications/${NAME}.app`, HOME = os.homedir(), DATA = path.join(HOME, '.ai-command-center');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-update-')), wait = (ms) => new Promise((r) => setTimeout(r, ms)), versionOf = (zip) => /-(\d+\.\d+\.\d+)\.zip$/.exec(zip)[1];
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); }, yes = (v, what) => { if (!v) throw new Error(what); return v; };
const api = async (p, body) => { const r = await fetch(`http://127.0.0.1:4820/api/${p}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/json', 'x-command-center': '1' }, body: body && JSON.stringify(body) }), d = await r.json(); if (!r.ok) throw new Error(`${p}: ${d.error}`); return d; };
async function until(f, what, ms = 60e3) { const end = Date.now() + ms; let e; for (;;) { try { const r = await f(); if (r) return r; e = null; } catch (x) { e = x; } if (Date.now() > end) throw new Error(`Waited for ${what}. ${e?.message || ''}`); await wait(300); } }
const sh = (cmd, args, more = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...more }), plist = (k, at = APP) => sh('plutil', ['-extract', k, 'raw', '-o', '-', `${at}/Contents/Info.plist`]).trim();
const running = () => { try { return sh('pgrep', ['-f', `${APP}/Contents/MacOS/`]).trim().split('\n').length; } catch { return 0; } };
let step = 0; const done = (what) => console.log(`ok   ${++step}. ${what}`);

// ---- GitHub, played here ----
let offer = null;
const github = http.createServer((q, r) => {
  const say = (d, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(d)); };
  if (q.url === '/user') return say({ login: 'sample' });
  if (q.url === '/repos/shrlak/ai-command-center') return say({ full_name: 'shrlak/ai-command-center' });
  if (offer && q.url.endsWith('/releases/latest')) return say({ tag_name: `v${offer.version}`, body: '- Something new', published_at: new Date().toISOString(), assets: [{ id: 7, name: `ai-command-center-${offer.version}.zip`, size: offer.data.length, digest: `sha256:${createHash('sha256').update(offer.data).digest('hex')}` }] });
  if (offer && q.url.endsWith('/releases/assets/7')) { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': offer.data.length }); return r.end(offer.data); }
  say(/\?|repos$/.test(q.url) ? [] : { message: 'Not Found' }, /\?|repos$/.test(q.url) ? 200 : 404);
});
await new Promise((ok) => github.listen(0, '127.0.0.1', ok));
const env = { ...process.env, ACC_GITHUB_API: `http://127.0.0.1:${github.address().port}` }; for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'CI']) delete env[k];
/** Opened like by a click, but this copy asks the GitHub that's played here. After an update the next one is opened by macOS. */
const start = () => spawn(`${APP}/Contents/MacOS/${NAME}`, [], { env, detached: true, stdio: 'ignore' }).unref();
const unpack = (zip) => { const to = path.join(work, versionOf(zip)); fs.mkdirSync(to, { recursive: true }); sh('unzip', ['-q', '-o', zip, '-d', to]); return path.join(to, `ai-command-center-${versionOf(zip)}`); };
const quit = async () => { try { sh('pkill', ['-f', `${APP}/Contents/MacOS/`]); } catch { /* not open */ } await until(() => !running(), 'the end of the app'); await until(async () => { try { await api('live'); return false; } catch { return true; } }, 'the end of the engine'); };
/** Offers a version, lets the app get it, and presses the button that restarts it. */
async function update(zip) {
  const version = versionOf(zip); offer = { version, data: fs.readFileSync(zip) }; await api('updates/check', {});
  // It doesn't look for updates by itself here, so the download needs its button, too.
  let asked = false; const ready = await until(async () => { const { app } = await api('updates'); if (app.state === 'available' && !asked) { asked = true; await api('updates/download', {}); } if (/failed|missing/.test(app.state)) throw new Error(app.error); return app.state === 'ready' && app; }, `${version} to be ready`, 240e3); same(ready.next.version, version, 'what is ready');
  await api('updates/restart', {}); await until(async () => (await api('updates')).app.version === version, `${version} to run`, 120e3);
  const { app } = await api('updates'); yes(!app.error, app.error); same(plist('CFBundleShortVersionString'), version, 'the app in Applications'); sh('codesign', ['--verify', '--deep', '--strict', APP]); same(running(), 1, 'copies that run');
}

try {
  // The last release, with a chat, a setting and Claude Code's status line.
  const from = unpack(last), to = unpack(next), old = versionOf(last), now = versionOf(next), id = randomUUID(), folder = path.join(HOME, '.claude', 'projects', '-tmp-update'), title = 'Does the update keep this chat';
  sh('bash', [path.join(from, 'install.sh'), '--no-open'], { stdio: 'inherit' }); same(plist('CFBundleShortVersionString'), old, 'the version installed'); done(`${old} is installed`);
  fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ githubToken: 'sample', updates: { auto: false } }));
  fs.mkdirSync(folder, { recursive: true }); const line = (type, text, n) => JSON.stringify({ type, uuid: randomUUID(), parentUuid: null, isSidechain: false, userType: 'external', cwd: '/tmp/update', sessionId: id, version: '2.1.0', timestamp: new Date(Date.now() - n * 1000).toISOString(), message: type === 'user' ? { role: 'user', content: text } : { id: randomUUID(), role: 'assistant', model: 'claude-sample', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } } });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), `${line('user', title, 90)}\n${line('assistant', 'It does.', 60)}\n`);
  start(); await until(() => api('live'), 'the engine'); const kept = async () => { const c = (await api('chats?limit=50')).chats.find((x) => x.title.includes(title)); return c && [c.pinned, c.note]; };
  const c = await until(async () => (await api('chats?limit=50')).chats.find((x) => x.title.includes(title)), 'the chat'); await api('chat/mark', { id: c.id, pinned: true }); await api('settings', { ui: { appearance: 'dark', widget: false } }); await api('statusline', { on: true });
  const claude = path.join(HOME, '.claude', 'settings.json'), command = () => JSON.parse(fs.readFileSync(claude, 'utf8')).statusLine.command, was = command(); same(await kept(), [true, c.note], 'the pin'); done(`${old} runs, with a chat, settings and a status line`);

  await update(next); done(`${old} got ${now} by itself, and ${now} runs`);
  await until(kept, 'the chat'); same((await kept())[0], true, 'the pin'); const s = (await api('state')).settings; same([s.ui.appearance, s.ui.widget, s.hasGithubToken], ['dark', false, true], 'the settings'); done('chats, pins and settings are still there');
  // The app writes the new command when it starts. Until then the old one must not open anything. Since 3.0.0 the command is the same in every version.
  const used = (cmd, left) => new Promise((ok, no) => { const p = execFile('/bin/bash', ['-c', cmd], { timeout: 15e3 }, (e, out) => (e ? no(e) : ok(out))); p.stdin.end(JSON.stringify({ model: { display_name: 'Sample' }, rate_limits: { five_hour: { used_percentage: 100 - left, resets_at: Math.round(Date.now() / 1000) + 3600 } } })); });
  await until(() => !/ELECTRON/.test(command()), 'the new command'); for (const [cmd, left] of [[was, 41], [command(), 37]]) { yes((await used(cmd, left)).includes(`5-hour ${left}% left`), 'the status line'); same(JSON.parse(fs.readFileSync(path.join(DATA, 'claude-limits.json'), 'utf8')).rate_limits.five_hour.used_percentage, 100 - left, 'the reading'); } same(running(), 1, 'copies that run'); done('Claude Code’s status line works with the old and the new command');

  sh('bash', [path.join(to, 'install.sh'), '--back'], { stdio: 'inherit' }); await until(async () => (await api('updates')).app.version === old, `${old} to run again`, 120e3); await until(kept, 'the chat'); done(`back to ${old}, with everything`);
  await quit(); sh('bash', [path.join(to, 'install.sh'), '--no-open'], { stdio: 'inherit' }); same(plist('CFBundleShortVersionString'), now, 'the version installed'); done(`${now} installed by hand over ${old}`);

  // A later version of this app. Only its number is new.
  const later = now.replace(/\d+$/, (n) => +n + 1), top = path.join(work, 'later'), copy = path.join(work, 'copy', `${NAME}.app`); fs.cpSync(to, top, { recursive: true }); sh('ditto', [APP, copy]);
  for (const k of ['CFBundleShortVersionString']) sh('plutil', ['-replace', k, '-string', later, `${copy}/Contents/Info.plist`]);
  const pkg = path.join(copy, 'Contents/Resources/engine/package.json'), number = (f) => fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), version: later }, null, 2)); number(pkg); number(path.join(top, 'package.json'));
  sh('codesign', ['--force', '--sign', '-', copy]); fs.rmSync(path.join(top, 'app.zip')); sh('ditto', ['-c', '-k', '--keepParent', '--norsrc', copy, path.join(top, 'app.zip')]); fs.writeFileSync(path.join(top, 'CHANGELOG.md'), `# What’s new\n\n## ${later}\n\n- Only a number\n`);
  sh(process.execPath, [path.join(ROOT, 'tools', 'pack.mjs'), '--root', top, '--out', path.join(work, 'dist')]);
  start(); await until(async () => (await api('updates')).app.version === now, `${now} to run`); await update(path.join(work, 'dist', `ai-command-center-${later}.zip`)); await until(kept, 'the chat'); done(`${now} updates itself to ${later}`);
  same(plist('CFBundleShortVersionString', path.join(DATA, 'updates', 'previous', `${NAME}.app`)), now, 'the version kept'); await quit(); done('it quits, and its engine with it');
  console.log(`${step} steps, all right`); process.exit(0);
} catch (e) { console.log(`FAIL after step ${step}: ${e.message}`); try { console.log(JSON.stringify((await api('updates')).app)); } catch { /* it doesn't run */ } process.exit(1); }
