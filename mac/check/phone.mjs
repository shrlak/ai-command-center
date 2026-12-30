// Runs the iPhone app in a simulator against the engine with sample data: it adds itself with a code like a real phone, opens every page, and a picture of each is taken.
// node mac/check/phone.mjs [page …]   Needs Xcode with an iOS simulator. DEVICE="iPhone SE" picks another one, NO_BUILD=1 takes the app that's there, OUT=folder says where the pictures go. ONLY=build and ONLY=boot stop after the app is built or the simulator has started, which then stays on.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOT = path.join(import.meta.dirname, '..', '..'), BUILD = path.join(ROOT, 'mac/build/phone'), ID = 'local.ai-command-center.phone';
const APP = path.join(BUILD, 'Build/Products/Debug-iphonesimulator/AI Command Center.app');
const OUT = process.env.OUT || mkdtempSync(path.join(tmpdir(), 'acc-phone-')); mkdirSync(OUT, { recursive: true });
const ALL = ['now', 'chats', 'chat', 'groups', 'group', 'new', 'mac'], asked = process.argv.slice(2), pages = asked.length ? asked : ALL;
for (const p of pages) if (!ALL.includes(p)) throw new Error(`There’s no page “${p}”. There are ${ALL.join(', ')}.`);
// A new simulator needs minutes for its first start. Everything else is quick, or it hangs.
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, killSignal: 'SIGKILL', timeout: args[0] === 'bootstatus' ? 480e3 : args[0] === 'install' ? 240e3 : 90e3 });
const start = Date.now(), say = (s) => console.log(`${String(Math.round((Date.now() - start) / 1000)).padStart(4)} s  ${s}`);
async function until(f, what, ms = 60e3) { const end = Date.now() + ms; for (;;) { const r = await f(); if (r) return r; if (Date.now() > end) throw new Error(`Waited for ${what}.`); await wait(300); } }

// ---- The simulator ----
/** The one you named, one that's running, or the newest. */
function device() {
  const all = Object.entries(JSON.parse(sim('list', 'devices', 'available', '--json')).devices).filter(([os]) => /iOS-(1[89]|[2-9]\d)/.test(os)).flatMap(([os, list]) => list.map((d) => ({ ...d, os: Number(/iOS-(\d+)/.exec(os)[1]) }))).filter((d) => /^iPhone/.test(d.name));
  const want = process.env.DEVICE, fits = want ? all.filter((d) => d.name.startsWith(want)) : all;
  if (!fits.length) throw new Error(want ? `There’s no simulator “${want}” with iOS 18 or newer.` : 'There’s no iPhone simulator with iOS 18 or newer. Add one in Xcode, Settings, Components.');
  return fits.find((d) => d.state === 'Booted') ?? fits.sort((a, b) => b.os - a.os)[0];
}
const phone = device(), own = phone.state !== 'Booted'; // One that was running already stays on.
console.log(`${phone.name}, iOS ${phone.os}. Pictures: ${OUT}`);

const only = process.env.ONLY;
if (only === 'boot') { say('Starting the simulator'); if (own) sim('boot', phone.udid); sim('bootstatus', phone.udid, '-b'); say('It’s on.'); process.exit(0); }
if (!process.env.NO_BUILD) {
  say('Building');
  try { execFileSync('xcodebuild', ['-project', path.join(ROOT, 'mac/AI Command Center.xcodeproj'), '-scheme', 'AI Command Center for iPhone', '-configuration', 'Debug', '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', `ARCHS=${process.arch === 'x64' ? 'x86_64' : 'arm64'}`, '-derivedDataPath', BUILD, 'CODE_SIGNING_ALLOWED=NO', 'build'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); }
  catch (e) { const log = `${e.stdout ?? ''}${e.stderr ?? ''}`, bad = [...new Set(log.split('\n').filter((l) => /error:/.test(l)))]; console.error(bad.length ? bad.join('\n') : log.slice(-4000)); process.exit(1); }
  say('Built');
}
if (only === 'build') process.exit(0);

// ---- The Mac's side ----
const engine = spawn(process.execPath, [path.join(ROOT, 'bin/engine.mjs')], { env: { ...process.env, ACC_DEMO_APP: '1', ACC_PHONE_HOST: '127.0.0.1' }, stdio: ['pipe', 'pipe', 'inherit'] });
let failed = 0;
try {
  const port = await new Promise((yes, no) => { engine.on('exit', () => no(new Error('The engine quit.'))); readline.createInterface({ input: engine.stdout }).on('line', (l) => { try { const d = JSON.parse(l); if (d.port) yes(d.port); } catch { /* something else it said */ } }); });
  const api = async (p, body) => {
    // While the simulator starts, this waits for minutes, and the connection from before is gone. Then it takes a new one.
    const ask = () => fetch(`http://127.0.0.1:${port}/api/${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-command-center': '1' }, body: body && JSON.stringify(body) }), r = await ask().catch(ask), d = await r.json();
    if (!r.ok) throw new Error(`${p}: ${d.error}`);
    return d;
  };
  const here = async () => (await api('phone')).phones.find((p) => p.here);
  const shot = (name) => sim('io', phone.udid, 'screenshot', path.join(OUT, `${name}.png`));
  // What doesn't work leaves a picture and what the app had to say about it. If nothing works at all, the rest isn't tried.
  let inRow = 0, took = 0;
  const check = async (what, f) => {
    if (inRow > 2) return;
    try { took = 0; await f(); inRow = 0; say(`ok   ${what}${took ? ` (connected after ${(took / 1000).toFixed(1)} s)` : ''}`); } catch (e) {
      failed++; inRow++;
      const added = await api('phone').then((d) => d.phones, () => []);
      say(`BAD  ${what}\n     ${e.message.slice(0, 1500)} ${added.length ? `The phone was added${added.some((p) => p.here) ? ' and listens' : ', but it doesn’t listen'}.` : 'The phone wasn’t added.'}`);
      try { shot(`bad-${what.replace(/\W+/g, '-')}`); } catch { /* It doesn't even take a picture. */ }
      if (failed < 3) try { console.log(sim('spawn', phone.udid, 'log', 'show', '--last', '2m', '--style', 'compact', '--predicate', 'process == "AI Command Center" AND (messageType == error OR messageType == fault OR subsystem == "com.apple.network" OR subsystem == "com.apple.CFNetwork")').split('\n').slice(-60).map((l) => `     ${l.slice(0, 300)}`).join('\n')); } catch { /* no log */ }
      if (inRow > 2) say('Three in a row didn’t work, so the rest isn’t tried.');
    }
  };
  const open = (link, page) => sim('launch', '--terminate-running-process', phone.udid, ID, '--demo', link, ...(page ? ['--page', page] : []));
  const close = () => { try { sim('terminate', phone.udid, ID); } catch { /* It wasn't running. */ } };
  const forget = async () => { for (const p of (await api('phone')).phones) await api('phone/remove', { id: p.id }); };
  const code = async () => (await api('phone/pair', {})).pairing.link;

  const door = await api('phone', { on: true });
  if (door.error || !door.on) throw new Error(`The door doesn’t open: ${door.error}`);
  await until(async () => (await api('live')).sessions.length && (await api('rooms')).length, 'the sample chats');

  say('Starting the simulator');
  if (own) sim('boot', phone.udid);
  sim('bootstatus', phone.udid, '-b');
  say('Installing the app');
  sim('install', phone.udid, APP);
  sim('status_bar', phone.udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3');

  for (const look of ['light', 'dark']) {
    sim('ui', phone.udid, 'appearance', look);
    for (const page of pages) await check(`${page}, ${look}`, async () => {
      open(await code(), page);
      // Right after its first start a simulator keeps the whole computer busy, and then this can take a minute. How long it took stands in the list.
      const from = Date.now(), p = await until(here, 'the phone to be added and to listen', 120e3); took = Date.now() - from;
      if (!p.name) throw new Error('The phone has no name.');
      await wait(3000); // until the page is there and has stopped moving
      shot(`${page}-${look}`);
      if (!(await here())) throw new Error('It was connected, but it isn’t any more.');
      close();
      await until(async () => !(await here()), 'the phone to be gone');
      await forget();
    });
    close(); await forget();
  }
  sim('ui', phone.udid, 'appearance', 'light');

  if (!asked.length) {
    await check('the first page', async () => { sim('launch', '--terminate-running-process', phone.udid, ID); await wait(3000); shot('welcome-light'); });
    // Somebody else at the same address, with another key: the phone must not tell them the code.
    await check('another key gets nothing', async () => {
      const link = await code(), f = /([?&]f=)(.)/.exec(link);
      open(link.replace(f[0], f[1] + (f[2] === 'A' ? 'B' : 'A')));
      await wait(10e3);
      if ((await api('phone')).phones.length) throw new Error('The phone added itself although the key is wrong.');
      shot('wrong-key');
      open(link); // The same code with the right key still works, so it hasn't been used up.
      await until(here, 'the phone to be added with the right key');
    });
    // More than once, and for a short and a long while: an attempt that gets stuck must not hold up the next ones.
    for (const [n, ms] of [9000, 1500, 20e3].entries()) await check(`the line breaks and comes back, ${n + 1}`, async () => {
      await api('phone', { on: false });
      await wait(ms); if (!n) shot('away');
      await api('phone', { on: true });
      await until(here, 'the phone to come back by itself');
    });
    await check('removed on the Mac', async () => {
      await forget();
      await wait(4000); shot('removed');
      if ((await api('phone')).phones.length) throw new Error('It’s still there.');
    });
  }
  close();
} catch (e) { failed++; console.error(e.message); } finally {
  engine.stdin.end();
  if (own) try { sim('shutdown', phone.udid); } catch { /* It wasn't started yet. */ }
}
console.log(failed ? `${failed} didn’t work.` : `Everything works. Look at the pictures in ${OUT}.`);
process.exit(failed ? 1 : 0);
