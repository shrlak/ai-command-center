// New versions of this app. They come as releases of a repository in the user's own GitHub account and nowhere else.
// A download counts only if it matches the checksum GitHub publishes and holds this app in a higher version.
// The Mac app builds the new version next to the running one, so all that's left for the restart is to swap the two.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import yauzl from 'yauzl';
import { lastLine, run } from './cli.mjs';
import { DATA_DIR, VERSION, settings } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';
import { emit, listen } from './events.mjs';
import { github, githubFile, githubStatus } from './places.mjs';
import { online } from './updates.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = PKG.name, APP = `${PKG.productName}.app`;
const DIR = path.join(DATA_DIR, 'updates');
/** Where the running Mac app is. In the browser version there's nothing to replace, so it only says what's new. */
const BUNDLE = process.env.ACC_BUNDLE || null;
/** An app on a disk image, or one that macOS runs from a hidden place because it was never moved, can't be exchanged. */
const fixed = () => { try { fs.accessSync(path.dirname(BUNDLE), fs.constants.W_OK); return false; } catch { return true; } };

const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, MB = 2 ** 20;
const MAX_ZIP = 200 * MB, MAX_FILES = 20_000, MAX_UNPACKED = 600 * MB, ROOM = 900 * MB;

const plain = (s) => /^\d+\.\d+\.\d+$/.test(s || '');
export const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (const i of [0, 1, 2]) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** Not an error: something the user can set up. */
class Missing extends Error { constructor(what, message) { super(message); this.what = what; } }

// ---- Finding a new version ----
async function newest(asked) {
  const who = await githubStatus(true);
  if (!who.connected) { if (who.error) throw new Error(who.error); throw new Missing('github', 'Connect GitHub, so the app can look for new versions in your own account.'); }
  const repo = PKG.updates?.repo || `${who.login}/${NAME}`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('The address for updates in this version isn’t valid.');
  kvSet('app-update-repo', repo);
  let r;
  try { r = await github(`/repos/${repo}/releases/latest`); } catch (e) {
    if (e.status !== 404) throw e;
    try { await github(`/repos/${repo}`); } catch (x) { if (x.status !== 404) throw x; throw new Missing('repo', `There’s no repository ${repo} on GitHub yet, or the app isn’t allowed to see it.`); }
    throw new Missing('release', `${repo} has no release yet.`);
  }
  const version = String(r.tag_name || '').replace(/^v/, '');
  if (plain(version) && !newer(version, VERSION)) return null;
  const file = plain(version) && (r.assets || []).find((a) => a.name === `${NAME}-${version}.zip`);
  const sum = /^sha256:([0-9a-f]{64})$/.exec(file?.digest || '')?.[1];
  if (!sum || !Number.isInteger(file.id) || !(file.size > 0 && file.size <= MAX_ZIP)) throw new Missing('other', `The newest release in ${repo} doesn’t hold this app, so nothing was changed.`);
  if (version === skipped() && !asked) return null;
  return { version, sum, size: file.size, file: `/repos/${repo}/releases/assets/${file.id}`, repo, notes: String(r.body || '').trim().slice(0, 6000), url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(r.tag_name)}`, at: Date.parse(r.published_at) || null };
}
/** After going back one version by hand, the one that was left isn't offered again, unless you look for new versions yourself. */
const skipped = () => { try { return fs.readFileSync(path.join(DIR, 'skip'), 'utf8').trim(); } catch { return null; } };

// ---- Getting it ----
/** Writes the file only if every byte arrived and the checksum is right. */
export async function download(next, to) {
  const quiet = new AbortController();
  let seen = 0, timer;
  // After sleep a connection can be dead without saying so.
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(new Error('The download stopped.')), MIN); };
  const hash = createHash('sha256');
  try {
    alive();
    const r = await githubFile(next.file, quiet.signal);
    await pipeline(Readable.fromWeb(r.body), new Transform({ transform(d, _e, done) { alive(); seen += d.length; if (seen > next.size) return done(new Error('The download is larger than GitHub says.')); hash.update(d); done(null, d); } }), fs.createWriteStream(to, { mode: 0o600, flush: true }), { signal: quiet.signal });
    if (seen !== next.size) throw new Error('The download stopped before the end.');
    if (hash.digest('hex') !== next.sum) throw new Error('The download didn’t match its checksum, so it was thrown away.');
  } catch (e) { fs.rmSync(to, { force: true }); throw e.name === 'AbortError' && quiet.signal.reason instanceof Error ? quiet.signal.reason : e; } finally { clearTimeout(timer); }
}

/** Unpacks only plain files and folders below `top`. Anything else means that this isn't our zip, and all of it is refused. */
export function unpack(file, to, top) {
  const base = path.join(to, top), bad = (why) => new Error(`The download isn’t a valid version of this app: ${why}.`);
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, strictFileNames: true }, (err, zip) => {
      if (err) return reject(bad('the zip file is damaged'));
      let files = 0, bytes = 0;
      const stop = (e) => { zip.close(); reject(e); };
      zip.on('error', () => stop(bad('the zip file is damaged')));
      zip.on('end', () => resolve(files));
      zip.on('entry', (e) => {
        const kind = (e.externalFileAttributes >>> 16) & 0o170000, name = e.fileName, at = path.resolve(to, name);
        if (!name.startsWith(`${top}/`) || (at !== base && !at.startsWith(base + path.sep)) || /[\0-\x1f]/.test(name)) return stop(bad('it has files outside its folder'));
        if (kind && kind !== 0o100000 && kind !== 0o040000) return stop(bad('it has a link in it'));
        files += 1; bytes += e.uncompressedSize;
        if (files > MAX_FILES || bytes > MAX_UNPACKED) return stop(bad('it’s far too large'));
        try { fs.mkdirSync(name.endsWith('/') ? at : path.dirname(at), { recursive: true, mode: 0o700 }); } catch (x) { return stop(x); }
        if (name.endsWith('/')) return zip.readEntry();
        zip.openReadStream(e, (x, s) => {
          if (x) return stop(bad('the zip file is damaged'));
          // wx: the same name twice is refused too.
          pipeline(s, fs.createWriteStream(at, { flags: 'wx', mode: name === `${top}/install.sh` ? 0o755 : 0o644 })).then(() => zip.readEntry(), (y) => stop(y.code === 'ENOSPC' ? y : bad('a file in it can’t be read')));
        });
      });
      zip.readEntry();
    });
  });
}

/** Looks inside: is it this app, in the version the release promised? */
export function inspect(folder, version) {
  const p = readJson(path.join(folder, 'package.json'));
  if (p?.name !== NAME || p.version !== version || !newer(p.version, VERSION)) throw new Error('The download holds something else than the release says, so it was thrown away.');
  for (const part of ['install.sh', 'app/main.mjs', 'server/index.mjs', 'web/index.html', 'node_modules/htm/package.json']) if (!fs.existsSync(path.join(folder, part))) throw new Error(`The download is incomplete: ${part} is missing.`);
}

const words = (e) => (e.code === 'ENOSPC' ? 'There isn’t enough free space on this computer.' : e.message === 'fetch failed' || e.message === 'terminated' || e.name === 'AbortError' ? 'GitHub can’t be reached right now.' : e.message);

/** Downloads, checks and builds in a folder of its own. Only the finished whole gets the version's name. */
async function get(next) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const { bavail, bsize } = fs.statfsSync(DIR);
  if (bavail * bsize < ROOM) throw new Error('The update needs about 900 MB of free space for a moment.');
  const work = path.join(DIR, `${next.version}.part`), zip = path.join(work, 'download.zip'), top = `${NAME}-${next.version}`;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { mode: 0o700 });
  try {
    await download(next, zip);
    await unpack(zip, work, top);
    fs.rmSync(zip);
    inspect(path.join(work, top), next.version);
    set({ state: 'preparing', next });
    const r = await run('/bin/bash', [path.join(work, top, 'install.sh'), '--prepare', work], { cwd: work, timeout: 30 * MIN });
    if (r.code !== 0 || !fs.existsSync(path.join(work, APP))) throw new Error(`The new version couldn’t be built. ${lastLine(r.stderr) || lastLine(r.stdout)}`.trim());
    fs.renameSync(path.join(work, top, 'install.sh'), path.join(work, 'install.sh'));
    fs.rmSync(path.join(work, top), { recursive: true, force: true });
    fs.writeFileSync(path.join(work, 'ready.json'), JSON.stringify({ version: next.version, notes: next.notes, url: next.url, asked: !!next.asked }));
    const home = path.join(DIR, next.version);
    fs.rmSync(home, { recursive: true, force: true });
    fs.renameSync(work, home);
  } catch (e) { fs.rmSync(work, { recursive: true, force: true }); throw e; }
}

// ---- What is waiting to be installed ----
let ready = null, restarting = false;
function findReady() {
  ready = null;
  if (!BUNDLE || fixed()) return;
  let names = [];
  try { names = fs.readdirSync(DIR); } catch { return; }
  for (const n of names) {
    const at = path.join(DIR, n), r = plain(n) && newer(n, VERSION) && n !== skipped() ? readJson(path.join(at, 'ready.json')) : null;
    const whole = r?.version === n && fs.existsSync(path.join(at, APP)) && fs.existsSync(path.join(at, 'install.sh'));
    if (whole && (!ready || newer(n, ready.version))) ready = { ...r, folder: at };
  }
  // Whatever isn't the next version is left over from an earlier one or from a stopped download.
  for (const n of names) if (plain(n.replace(/\.part$/, '')) && n !== ready?.version && !(job && n.endsWith('.part'))) fs.rmSync(path.join(DIR, n), { recursive: true, force: true });
}
/** What the installer wrote down last time. */
function readResult() {
  const f = path.join(DIR, 'result');
  let lines;
  try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { return; }
  fs.rmSync(f, { force: true });
  if (lines[0] === 'ok') kvSet('app-update-last', { version: lines[1], at: Date.now() });
  else kvSet('app-update-failed', { version: lines[1], error: lines[2] || 'The new version couldn’t be put in place.' });
}
const failure = () => { const f = kvGet('app-update-failed'); return f && f.version === ready?.version ? f.error : null; };

/** For the Mac app's shell, which starts the installer once the app is about to quit. */
export const pendingInstall = () => ready && {
  version: ready.version, script: path.join(ready.folder, 'install.sh'),
  env: { ACC_NEW: path.join(ready.folder, APP), ACC_VERSION: ready.version, ACC_TARGET: BUNDLE, ACC_KEEP: path.join(DIR, 'previous'), ACC_RESULT: path.join(DIR, 'result') },
  // After a failed try only the button tries again.
  onQuit: (settings().updates.auto || !!ready.asked) && !failure(),
};
/** Restarts as soon as no reply is being written. on: false takes that back. quiet: nobody is watching, so nothing comes to the front. */
export async function restart(busy, on = true, quiet = false) {
  if (!on) { restarting = false; return emit('updates'); }
  if (!ready) throw new Error('No new version is ready.');
  if (restarting) return;
  restarting = true;
  kvSet('app-update-failed', null);
  emit('updates');
  while (restarting && busy()) await new Promise((r) => setTimeout(r, 500));
  if (restarting) emit('restart', { quiet });
}
/** Whether a finished version goes in by itself now: updates are automatic, nobody has touched the Mac for ten minutes or its screen
 *  is locked, and nothing is going on here. Each version gets one such try. If it fails, the button is left. */
export const goesIn = ({ auto, version, failed, tried, idle, locked, busy }) => !!(auto && version && !failed && tried !== version && (locked || idle >= 600) && !busy);
/** The Mac app calls this about once a minute. idle: seconds since the last key or movement. */
export async function whileAway({ idle, locked }, busy) {
  findReady();
  if (!ready) { due = 0; return set({ state: 'idle', next: null }); } // deleted by hand, so it's fetched again
  if (!goesIn({ auto: settings().updates.auto, version: ready?.version, failed: failure(), tried: kvGet('app-update-tried'), idle, locked, busy: !!job || busy() })) return;
  kvSet('app-update-tried', ready.version);
  await restart(busy, true, true);
}

// ---- State ----
let now = { state: 'idle', next: null, error: null, missing: null }, job = null, due = 0, fails = 0;
function set(patch) { const was = announced(); now = { ...now, ...patch }; emit('updates'); if (was !== announced()) emit('settings'); }
/** The version to mention outside of Settings: only one that the user can do something with. */
export const announced = () => ready?.version || (now.state === 'available' ? now.next.version : null);

/** asked: you looked for it yourself. fetchIt: download it too, whatever the switch says. */
export function checkApp({ asked, fetchIt } = {}) {
  return (job ??= (async () => {
    set({ state: now.state === 'available' ? 'available' : 'checking', error: null, missing: null });
    try {
      if (BUNDLE && fixed()) throw new Missing('place', 'The app can’t update itself from where it is now. Move it to your Applications folder.');
      const found = await newest(asked || fetchIt), left = found?.version === skipped();
      kvSet('app-update-checked', Date.now());
      if (!found) set({ state: 'current', next: null });
      else if (ready?.version === found.version) set({ state: 'ready', next: null });
      else if (!BUNDLE || !(fetchIt || (settings().updates.auto && !left))) set({ state: 'available', next: found });
      else {
        if (left) fs.rmSync(path.join(DIR, 'skip'), { force: true });
        set({ state: 'downloading', next: found });
        await get({ ...found, asked: fetchIt });
        const before = announced();
        findReady();
        now = { ...now, state: 'ready', next: null };
        emit('updates'); if (before !== announced()) emit('settings');
      }
      fails = 0;
    } catch (e) {
      if (e instanceof Missing) { kvSet('app-update-checked', Date.now()); fails = 0; set({ state: 'missing', missing: e.what, error: e.message, next: null }); }
      else { fails += 1; set({ state: 'failed', error: words(e), next: null }); }
    }
    due = Date.now() + (fails ? Math.min(4 * HOUR, 10 * MIN * 2 ** (fails - 1)) : 4 * HOUR) * PACE;
  })().finally(() => { job = null; }));
}

/** The command for the browser version, which can't replace itself. */
const command = (n) => (fs.existsSync(path.join(ROOT, '.git')) ? `cd ${JSON.stringify(ROOT)} && git pull && npm install` : `cd ~/Downloads && gh release download v${n.version} --repo ${n.repo} --pattern '*.zip' && unzip ${NAME}-${n.version}.zip`);

export function appUpdate() {
  const last = kvGet('app-update-last'), n = ready || now.next, state = ready ? 'ready' : now.state;
  return {
    state, version: VERSION, self: !!BUNDLE, checking: !!job, checkedAt: kvGet('app-update-checked') || null, repo: kvGet('app-update-repo') || null,
    next: n ? { version: n.version, notes: n.notes, url: n.url } : null, command: state === 'available' && !BUNDLE ? command(n) : null,
    error: ready ? failure() : now.error, missing: ready ? null : now.missing, restarting, onQuit: !!pendingInstall()?.onQuit, alone: !!ready && settings().updates.auto && !failure(),
    updatedAt: last?.version === VERSION ? last.at : null,
  };
}

export function startAppUpdates() {
  readResult(); findReady();
  if (ready) set({ state: 'ready' });
  due = Date.now() + 45 * SEC * PACE;
  setInterval(() => { if (settings().updates.auto && Date.now() >= due && !job && online()) checkApp(); }, 5 * SEC * PACE).unref();
  listen((type) => {
    if (type !== 'settings' || job) return;
    // GitHub was just connected, or updates were just switched on: no need to wait for the next turn.
    if (now.missing === 'github') githubStatus().then((s) => { if (s.connected) due = 0; });
    else if (BUNDLE && now.state === 'available' && now.next.version !== skipped() && settings().updates.auto) due = 0;
  });
}
