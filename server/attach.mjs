// Files and pictures you add to a message. They're copied into the app's own folder, and the message names them at its end. All four AIs open files by their
// path, and Codex also gets pictures handed over directly. On a Mac, a PDF's text is put next to it for the AIs that can't open a PDF, and photos from an
// iPhone become JPEGs, which every AI can read.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR } from './config.mjs';

export const FILES = path.join(DATA_DIR, 'attachments');
const MOST = 100 * 2 ** 20; // bytes
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const HEAD = 'Attached files:';

const tool = (cmd, args) => new Promise((done) => execFile(cmd, args, { timeout: 30_000, maxBuffer: 64 * 2 ** 20 }, (e, out) => done(e ? null : out)));
const PDF_TEXT = "ObjC.import('PDFKit'); function run(a) { const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])); return d.isNil() ? '' : (d.string.js || ''); }";
const mac = process.platform === 'darwin';

const within = (p) => typeof p === 'string' && path.resolve(p) === p && p.startsWith(FILES + path.sep) && p.slice(FILES.length + 1).split(path.sep).length === 2;
/** What the page needs to draw one: its name, and whether it can be shown. */
export const about = (p) => ({ path: p, name: path.basename(p), image: Object.hasOwn(IMAGE, path.extname(p).toLowerCase()) });

export async function receive(req, given) {
  // A name can hold nearly anything, but not what would end the line or leave the folder.
  let name = given.replace(/[\u0000-\u001f\u007f/\\:]/g, '_').replace(/^\.+/, '').trim().slice(-120) || 'file';
  if (isPicture(name) || /\.hei[cf]$/i.test(name)) name = name.replaceAll(',', '_'); // Codex takes a comma for the start of the next picture.
  if (Number(req.headers['content-length']) > MOST) throw new Error('That file is larger than 100 MB.');
  const dir = path.join(FILES, randomBytes(4).toString('hex'));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let file = path.join(dir, name), size = 0;
  try {
    await pipeline(req, async function* count(from) { for await (const c of from) { size += c.length; if (size > MOST) throw new Error('That file is larger than 100 MB.'); yield c; } }, fs.createWriteStream(file, { mode: 0o600 }));
    if (!size) throw new Error('That file is empty.');
    if (mac && /\.hei[cf]$/i.test(name)) { const jpg = file.replace(/\.hei[cf]$/i, '.jpg'); if (await tool('/usr/bin/sips', ['-s', 'format', 'jpeg', file, '--out', jpg]) != null && fs.existsSync(jpg)) { fs.rmSync(file); file = jpg; } }
    if (mac && /\.pdf$/i.test(name)) { const text = await tool('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PDF_TEXT, file]); if (text?.trim()) fs.writeFileSync(`${file}.txt`, text, { mode: 0o600 }); }
    return { ...about(file), size };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
/** You took it out again before sending. */
export function drop(p) { if (within(p)) fs.rmSync(path.dirname(p), { recursive: true, force: true }); }

/** Your message with the files at its end. */
export function withFiles(text, files) {
  const list = (Array.isArray(files) ? files : []).slice(0, 20), t = String(text || '').trim();
  if (!list.length) return t;
  for (const p of list) if (!within(p) || !fs.existsSync(p)) throw new Error('One of the files is no longer there. Add it again.');
  return `${t || 'Have a look at this.'}\n\n${HEAD}\n${list.map((p) => `- ${p}${fs.existsSync(`${p}.txt`) ? ` (only its text: ${p}.txt)` : ''}`).join('\n')}`;
}
/** A message without the list of its files, for titles and previews. */
export const bare = (text) => String(text || '').replace(/\n\nAttached files:\n(?:- .+\n?)+\s*$/, '');
/** The files that a text names, if they're this app's own. */
export function filesIn(text) {
  const out = new Set();
  for (const [, p] of String(text || '').matchAll(/^- (.+?)(?: \(only its text: .+\))?$/gm)) if (within(p) && fs.existsSync(p)) out.add(p);
  return [...out];
}
export const isPicture = (p) => about(p).image;
/** For the page: a picture as it is. Everything else is only named. */
export function picture(p) { return within(p) && isPicture(p) && fs.existsSync(p) ? { file: p, type: IMAGE[path.extname(p).toLowerCase()] } : null; }
