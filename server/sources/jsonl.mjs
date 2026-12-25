// Reads only what was added to a session file since last time.
import fs from 'node:fs';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { q, tx } from '../db.mjs';

const CHUNK = 4 * 1024 * 1024;

/** Is this file as it was when it was last read? */
export const same = (old, stat) => !!old && old.size === stat.size && old.mtime === Math.floor(stat.mtimeMs);
/** What's kept about a file that is read as a whole. */
export const saved = (file) => { const r = q('SELECT size, mtime, state FROM files WHERE path = ?').get(file); return r && { ...r, state: JSON.parse(r.state || '{}') }; };
export const remember = (file, stat, state) => q('INSERT INTO files (path, offset, size, mtime, state) VALUES (?, 0, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state').run(file, stat.size, Math.floor(stat.mtimeMs), JSON.stringify(state));

const LARGEST = 1024 ** 3;
const unzstd = zlib.zstdDecompress && promisify(zlib.zstdDecompress);
/** The content of a compressed session file, or null when it was read before or can't be opened. */
export async function unpack(file, stat) {
  if (!unzstd || same(q('SELECT size, mtime FROM files WHERE path = ?').get(file), stat)) return null;
  try { return await unzstd(await fs.promises.readFile(file), { maxOutputLength: LARGEST }); } catch { return null; }
}

/** Returns true when something new was read. A compressed file comes with its whole content in `unpacked`. */
export function readNew(file, stat, freshState, handle, unpacked = null) {
  const was = q('SELECT offset, size, mtime, state FROM files WHERE path = ?').get(file);
  const mtime = Math.floor(stat.mtimeMs);
  if (same(was, stat)) return false;
  let offset = was?.offset ?? 0;
  let state = was?.state ? JSON.parse(was.state) : null;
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

const line = (s) => { try { return JSON.parse(s); } catch { return null; } };
/** The first line of a session file, also of a compressed one. */
export async function firstLine(file) {
  let s = '';
  try {
    const from = fs.createReadStream(file);
    for await (const d of file.endsWith('.zst') ? pipeline(from, zlib.createZstdDecompress(), () => {}) : from) {
      s += d.toString('latin1');
      if (d.includes(10) || s.length > CHUNK) break;
    }
  } catch { /* gone, or damaged */ }
  return line(Buffer.from(s.split('\n', 1)[0], 'latin1').toString());
}
/** What stands at the end of a session file, without reading all of it. */
export async function lastLines(file, size = 64 * 1024) {
  let f;
  try {
    f = await fs.promises.open(file);
    const { size: end } = await f.stat(), from = Math.max(0, end - size), { buffer, bytesRead } = await f.read(Buffer.alloc(end - from), 0, end - from, from);
    return buffer.toString('utf8', 0, bytesRead).split('\n').map(line).filter(Boolean);
  } catch { return []; } finally { await f?.close(); }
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
