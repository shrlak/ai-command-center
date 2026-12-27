// Finds exports in the Downloads folder, so nobody has to move files around. It starts when the user presses the button, because
// macOS asks for permission at that moment. Files are only read: nothing is moved, changed or deleted.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.mjs';
import { kvGet, kvSet, q } from '../db.mjs';
import { emit } from '../events.mjs';
import { FOUND, NoChats, importFile, importFolder, looksLikeExport, remember, result } from './imports.mjs';

const SEC = 1000, MIN = 60 * SEC;
export const downloads = () => process.env.ACC_DOWNLOADS || path.join(HOME, 'Downloads');
const on = () => !!kvGet('downloads')?.on;
const DENIED = process.platform === 'darwin' ? 'macOS keeps the app out of Downloads. Open System Settings, Privacy & Security, Files & Folders, and allow Downloads for AI Command Center.' : 'The app can’t open the Downloads folder.';
let reading = null, error = null;

const list = async () => { try { return await fs.promises.readdir(downloads(), { withFileTypes: true }); } catch (e) { error = e.code === 'ENOENT' ? 'There’s no Downloads folder on this computer.' : DENIED; throw new Error(error); } };
/** The button in Settings. The first look is the moment macOS asks. */
export async function setLooking(yes) {
  if (yes) { error = null; try { await list(); } catch (e) { kvSet('downloads', { on: false }); emit('imports'); throw e; } }
  kvSet('downloads', { on: !!yes });
  if (!yes) error = null;
  emit('imports');
}
export const lookingState = () => ({ on: on(), reading, error });
export const downloadsFolder = () => (on() ? [downloads()] : []);

const PARTLY = /\.(download|crdownload|part|partial|tmp)$/i;
/** Which changes in the folder are worth a look. */
export const maybeExport = (n) => !PARTLY.test(n) && (/\.(zip|json)$/i.test(n) || (n.split('/').length <= 2 && !/\.[a-z\d]{2,5}$/i.test(n)));

const SIGNS = /"chat_messages"\s*:|"mapping"\s*:\s*\{|"data_files"\s*:|"Gemini Apps"|"conversation"\s*:\s*\{/;
async function peek(file) {
  const f = await fs.promises.open(file, 'r');
  try { const b = Buffer.alloc(64 * 1024), { bytesRead } = await f.read(b, 0, b.length, 0); return b.toString('utf8', 0, bytesRead); } finally { await f.close(); }
}
/** The files of an unpacked export, up to four folders deep. An export has many files but few folders, so anything else is left alone early. */
async function inside(dir) {
  const out = [];
  let folders = 200;
  const go = async (rel, depth) => {
    if (--folders < 0) return;
    for (const e of await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'prod-mc-asset-server' || PARTLY.test(e.name)) continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth) await go(p, depth - 1); } else out.push(p);
    }
  };
  await go('', 4);
  return folders < 0 ? [] : out;
}

/** Looks through Downloads. Returns how many exports it read. */
export async function syncDownloads() {
  if (!on()) return 0;
  let found = 0;
  error = null;
  for (const e of await list()) {
    if (e.name.startsWith('.') || PARTLY.test(e.name) || e.isSymbolicLink()) continue;
    const file = path.join(downloads(), e.name), key = FOUND + file, dir = e.isDirectory();
    if (!dir && !/\.(zip|json)$/i.test(e.name)) continue;
    let st;
    try { st = await fs.promises.stat(file); } catch { continue; }
    // An unpacked file keeps its old date, so what counts is when it changed on this disk.
    const touched = Math.floor(Math.max(st.mtimeMs, st.ctimeMs)), seen = q('SELECT size, mtime, state FROM files WHERE path = ?').get(key), size = dir ? 0 : st.size;
    if (seen && seen.size === size && seen.mtime === touched) continue;
    if (!dir && Date.now() - touched < 2 * SEC) continue; // still being saved
    let state = null;
    const read = async (fn) => { reading = e.name; emit('imports'); try { state = result(await fn()); found++; } finally { reading = null; } };
    try {
      if (dir) {
        const names = await inside(file), kind = looksLikeExport(names);
        // A folder can still be filling up, so a new one is looked at again for a while.
        if (!kind) { if (Date.now() - touched > 10 * MIN) remember(key, size, touched, {}); continue; }
        const stats = await Promise.all(names.filter((n) => /\.(json|zip)$/i.test(n)).map((n) => fs.promises.stat(path.join(file, n)).catch(() => null)));
        if (stats.some((s) => s && Date.now() - s.ctimeMs < 2 * SEC)) continue;
        await read(() => importFolder(file, names).catch((x) => { throw kind === 'maybe' ? new NoChats(x.message) : x; }));
      } else if (/\.zip$/i.test(e.name)) await read(() => importFile(file, { sure: true }));
      else if (/conversations|prod-grok-backend/i.test(e.name) || SIGNS.test(await peek(file))) await read(() => importFile(file));
    } catch (x) { state = x instanceof NoChats ? {} : { error: x.message }; }
    remember(key, size, touched, { ...state, at: Date.now() });
    emit('imports');
  }
  return found;
}
