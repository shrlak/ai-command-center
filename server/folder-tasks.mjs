// Folder tasks: when a new file lands in a folder you picked, a saved task starts with a copy of it. Only that folder is read, and nothing below it.
// What was there when you switched it on is old. What arrives while the app is closed counts as new the next time it's open.
import fs from 'node:fs';
import path from 'node:path';
import { q } from './db.mjs';
import { emit, listen } from './events.mjs';
import { NOBODY, freshen, waitFor } from './most.mjs';
import { attach, checkWatch, find, start } from './saved.mjs';
import { watchFolder } from './watch.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, SEC = 1000 * PACE;
/** A file is complete once its size stays the same for this long. What arrives within the next moment goes along. Then the task rests before it starts again. */
const STILL = 3 * SEC, TOGETHER = 30 * SEC, REST = 60 * SEC;
const MOST = 20, BYTES = 25 * 2 ** 20;

/** Hidden files, what an app keeps next to an open document, and downloads that aren't finished. */
const PASSING = /^\.|^~\$|\.(?:part|crdownload|download)$/i;
/** “*.csv”, or several with commas. Without a pattern every file counts. */
export function fits(pattern, name) {
  const list = String(pattern || '').split(',').map((p) => p.trim()).filter(Boolean);
  return !list.length || list.some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 'iu').test(name.normalize()));
}
/** Real files only. A link could lead somewhere you didn't pick. */
const namesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !PASSING.test(e.name)).map((e) => e.name);
const WAITS = 'New files are waiting. The task starts once there’s enough left of the plan.';
const GONE = 'This folder can’t be found. It may have been moved or renamed. Once it’s back, the task goes on.', BARRED = 'macOS doesn’t let the app read this folder. Allow it in System Settings, Privacy & Security, Files and Folders.';
const why = (e) => (e.code === 'EPERM' || e.code === 'EACCES' ? BARRED : GONE);

const row = (id) => q('SELECT * FROM watches WHERE id = ?').get(id);
const say = (r, error) => { if (r.error === error) return; q('UPDATE watches SET error = ? WHERE id = ?').run(error, r.id); r.error = error; emit('saved'); };

/** Which folder a saved task looks after. What's left out stays as it was, and null takes the folder away. */
export function setWatch({ id, folder, pattern, on }) {
  const t = find(id), was = t && row(t.id), dir = folder === undefined ? was?.folder : folder, only = String(pattern ?? was?.pattern ?? '').trim();
  if (!t) throw new Error('This saved task no longer exists.');
  if (folder !== null && (typeof dir !== 'string' || !path.isAbsolute(dir))) throw new Error('Pick a folder on this computer.');
  if (only.length > 100 || only.includes('/')) throw new Error('Write which files count like this: *.csv');
  if (folder === null) { q('DELETE FROM watches WHERE id = ?').run(t.id); drop(t.id); emit('saved'); return; }
  const at = path.resolve(dir), active = on === undefined ? !!was?.active : on === true;
  let seen = was?.seen || '[]';
  if (active) {
    checkWatch(t, at);
    // Another folder, or other files in it: from here on, only what's new counts.
    if (!was?.active || was.folder !== at || was.pattern !== only) try { seen = JSON.stringify(namesIn(at)); } catch (e) { throw new Error(why(e) === BARRED ? BARRED : 'This folder can’t be found. Pick it again.'); }
  }
  q(`INSERT INTO watches (id, folder, pattern, active, seen) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET folder = excluded.folder, pattern = excluded.pattern, active = excluded.active, seen = excluded.seen, error = NULL`).run(t.id, at, only, active ? 1 : 0, seen);
  drop(t.id);
  emit('saved');
  if (active) look(t.id);
}

// ---- Looking ----
const open = new Map(); // id → { stop, timer, files: name → { size, at, since, first }, gone: name → since when, busy }
function drop(id) { const w = open.get(id); if (!w) return; open.delete(id); clearTimeout(w.timer); w.stop?.(); }
/** Looks again after `ms`, or sooner if something asks for it. */
function again(id, w, ms) { const at = Date.now() + ms; if (w.timer && w.next <= at) return; clearTimeout(w.timer); w.next = at; w.timer = setTimeout(() => { w.timer = null; look(id); }, ms).unref(); }

function look(id) {
  const r = row(id);
  if (!r?.active || !started) return drop(id);
  const w = open.get(id) || open.set(id, { files: new Map(), gone: new Map() }).get(id), now = Date.now();
  if (w.busy) return;
  let names;
  try { names = namesIn(r.folder); } catch (e) { w.stop?.(); w.stop = null; w.files.clear(); say(r, why(e)); return again(id, w, REST); }
  if (r.error === GONE || r.error === BARRED) say(r, null);
  w.stop ??= watchFolder(r.folder, () => again(id, w, Math.min(200, SEC / 5)), { recursive: false, onEnd: () => { w.stop = null; } });
  const here = new Set(names), seen = new Set(JSON.parse(r.seen));
  // One that's gone and comes back later is new. An app that replaces a file on saving takes it away for a moment only.
  for (const n of seen) if (here.has(n)) w.gone.delete(n); else if (!w.gone.has(n)) w.gone.set(n, now); else if (now - w.gone.get(n) > 5 * SEC) { seen.delete(n); w.gone.delete(n); }
  if (seen.size !== JSON.parse(r.seen).length) q('UPDATE watches SET seen = ? WHERE id = ?').run(JSON.stringify([...seen]), id);
  for (const n of w.files.keys()) if (!here.has(n)) w.files.delete(n);
  for (const n of names) {
    if (seen.has(n) || !fits(r.pattern, n)) continue;
    try {
      const { size, mtimeMs } = fs.statSync(path.join(r.folder, n)), f = w.files.get(n);
      if (!f || f.size !== size || f.at !== mtimeMs) w.files.set(n, { size, at: mtimeMs, since: now, first: f?.first ?? now });
    } catch { w.files.delete(n); }
  }
  // An empty one hasn't got its content yet.
  const coming = [...w.files].filter(([, f]) => f.size > 0), whole = coming.filter(([, f]) => now - f.since >= STILL);
  if (!coming.length && [WAITS, NOBODY].includes(r.error)) say(r, null); // nothing is waiting any more
  if (!coming.length) return again(id, w, w.gone.size ? 6 * SEC : REST);
  const start_ = Math.max(Math.min(...coming.map(([, f]) => f.first)) + TOGETHER, (r.last_at || 0) + REST);
  if (!whole.length || now < start_) return again(id, w, whole.length === coming.length ? Math.max(start_ - now, 5) : Math.min(SEC, STILL));
  w.busy = true;
  begin(r, w, whole).catch((e) => { console.error('Folder task:', e); }).then((ms) => { w.busy = false; if (open.get(id) === w) again(id, w, ms || SEC); });
}

const mb = (n) => `${Math.ceil(n / 2 ** 20)} MB`;
/** Gives back when to look again, if that isn't soon. */
async function begin(r, w, whole) {
  const names = whole.map(([n]) => n), size = whole.reduce((n, [, f]) => n + f.size, 0);
  /** From here on they're old, whatever comes of it. Otherwise the same trouble would come back every minute. */
  const took = (error, at = r.last_at) => {
    const now = row(r.id);
    for (const n of names) w.files.delete(n);
    if (!now) return;
    q('UPDATE watches SET seen = ?, last_at = ?, error = ? WHERE id = ?').run(JSON.stringify([...new Set([...JSON.parse(now.seen), ...names])]), at, error, r.id);
    emit('saved');
  };
  if (names.length > MOST) { took(`${names.length} files arrived at once, so the task didn’t start. It takes ${MOST} at most.`); return 0; }
  if (size > BYTES) { took(names.length > 1 ? `The new files have ${mb(size)} together, so the task didn’t start. It takes ${mb(BYTES)} at most.` : `“${names[0]}” has ${mb(size)}, so the task didn’t start. It takes ${mb(BYTES)} at most.`); return 0; }
  await freshen();
  const t = find(r.id);
  if (!t || !row(r.id)?.active) return 0;
  const wait = waitFor(JSON.parse(t.setup));
  if (wait) { if (!wait.unsure) say(r, wait.nobody ? NOBODY : WAITS); return TOGETHER; }
  try {
    checkWatch(t, r.folder);
    const files = [];
    for (const n of names) try { files.push(await attach(fs.createReadStream(path.join(r.folder, n)), n)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!files.length) took(null);
    else if (row(r.id)?.active) { start(find(r.id), { files, self: true }); took(null, Date.now()); }
  } catch (e) { took(e.message); }
  return 0;
}

let started = false;
/** Opens what's new in the list and closes what's gone from it. */
const sync = () => { for (const { id } of q('SELECT id FROM watches WHERE active = 1').all()) if (!open.has(id)) look(id); };
export function startFolders() {
  if (started) return;
  started = true;
  listen((type) => { if (type === 'saved') { for (const id of open.keys()) if (!row(id)?.active) drop(id); sync(); } });
  sync();
}
