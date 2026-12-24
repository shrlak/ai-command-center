// Reads only what was added to a session file since last time.
import fs from 'node:fs';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { q, tx } from '../db.mjs';

const CHUNK = 4 * 1024 * 1024;

const sameAs = (saved, stat) => !!saved && saved.size === stat.size && saved.mtime === Math.floor(stat.mtimeMs);

const LARGEST = 1024 ** 3;
const unzstd = zlib.zstdDecompress && promisify(zlib.zstdDecompress);
/** The content of a compressed session file, or null when it was read before or can't be opened. */
export async function unpack(file, stat) {
  if (!unzstd || sameAs(q('SELECT size, mtime FROM files WHERE path = ?').get(file), stat)) return null;
  try { return await unzstd(await fs.promises.readFile(file), { maxOutputLength: LARGEST }); } catch { return null; }
}

/** Returns true when something new was read. A compressed file comes with its whole content in `unpacked`. */
export function readNew(file, stat, freshState, handle, unpacked = null) {
  const saved = q('SELECT offset, size, mtime, state FROM files WHERE path = ?').get(file);
  const mtime = Math.floor(stat.mtimeMs);
  if (sameAs(saved, stat)) return false;
  let offset = saved?.offset ?? 0;
  let state = saved?.state ? JSON.parse(saved.state) : null;
  const end = unpacked ? unpacked.length : stat.size;
  if (!state || unpacked || end < offset) { offset = 0; state = freshState(); }
  const fd = unpacked ? null : fs.openSync(file, 'r');
  try {
    tx(() => {
      let rest = Buffer.alloc(0);
      let pos = offset;
      const lines = [];
      while (pos < end) {
        const buf = unpacked ? unpacked.subarray(pos, pos + CHUNK) : Buffer.alloc(Math.min(CHUNK, end - pos));
        const n = unpacked ? buf.length : fs.readSync(fd, buf, 0, buf.length, pos);
        if (!n) break;
        pos += n;
        const data = rest.length ? Buffer.concat([rest, buf.subarray(0, n)]) : buf.subarray(0, n);
        let start = 0, i;
        while ((i = data.indexOf(10, start)) >= 0) {
          const at = offset;
          offset += i + 1 - start;
          if (i > start) {
            let d = null;
            try { d = JSON.parse(data.toString('utf8', start, i)); } catch { /* skip a damaged line */ }
            if (d) lines.push([d, at]);
          }
          start = i + 1;
        }
        rest = Buffer.from(data.subarray(start));
        handle(state, lines.splice(0));
      }
      // A half-written last line stays unread until it is complete.
      q(`INSERT INTO files (path, offset, size, mtime, state) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET offset = excluded.offset, size = excluded.size, mtime = excluded.mtime, state = excluded.state`)
        .run(file, offset, stat.size, mtime, JSON.stringify(state));
    });
  } finally { if (fd !== null) fs.closeSync(fd); }
  return true;
}

let paused = 0;
/** Called between two files. With many old chats the first look takes a moment, and the app has to answer meanwhile. */
export async function breathe() {
  if (performance.now() - paused < 20) return;
  await new Promise((go) => setImmediate(go));
  paused = performance.now();
}

/** The files named in `list` that still exist, in the same form as walk() returns them. */
export const named = (list) => list.flatMap((p) => { try { return [[p, fs.statSync(p)]]; } catch { return []; } });

export function walk(dir, depth, match, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1, match, out); }
    else if (match(e.name)) { try { out.push([p, fs.statSync(p)]); } catch { /* removed meanwhile */ } }
  }
  return out;
}
