// Starts the real server on sample data in a temporary folder. The AIs are stand-ins that speak the real tools' formats.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { crc32 } from 'node:zlib';
export { put } from '../demo/fakes/script.mjs';

process.env.ACC_FAKE_SPEED ??= '0.01';
process.env.ACC_OFFLINE_LIMIT ??= '400';
const warn = process.emitWarning;
process.emitWarning = (w, ...a) => { if (!/SQLite/i.test(String(w?.message || w))) warn.call(process, w, ...a); };

export const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-')); after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); return d; }; // a stand-in may still be writing
/** An empty data folder, for tests that need no server. */
export function empty() { const dir = tmp(); Object.assign(process.env, { ACC_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), CODEX_HOME: path.join(dir, 'codex'), ACC_AGY_DIR: path.join(dir, 'agy'), GROK_HOME: path.join(dir, 'grok'), ACC_CLAUDE_APP_DIR: path.join(dir, 'claude-app'), ACC_DOWNLOADS: path.join(dir, 'downloads') }); return dir; }
/** Writes a zip with nothing squeezed. entries: { name: text, bytes or data } */
export function zip(file, entries) {
  const parts = [], list = []; let at = 0;
  for (const [name, v] of Object.entries(entries)) {
    const n = Buffer.from(name), d = Buffer.isBuffer(v) ? v : Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc32(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc32(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); list.push(c, n); at += 30 + n.length + d.length;
  }
  const end = Buffer.alloc(22), n = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(list.reduce((s, b) => s + b.length, 0), 12); end.writeUInt32LE(at, 16);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([...parts, ...list, end]));
  return file;
}
/** Writes down every path that this program asks the disk about from now on. */
export function watchDisk() {
  const list = [];
  for (const [on, names] of [[fs, ['existsSync', 'statSync', 'lstatSync', 'readFileSync', 'readdirSync', 'openSync', 'readlinkSync', 'realpathSync', 'accessSync', 'createReadStream']], [fs.promises, ['stat', 'lstat', 'readFile', 'readdir', 'open', 'readlink', 'realpath', 'access']]]) for (const n of names) {
    const real = on[n];
    on[n] = Object.assign(function ask(p, ...rest) { list.push(String(p)); return real.call(this, p, ...rest); }, real);
  }
  return list;
}
/** GitHub's machine is small and does four things at once. What has to be quick on your Mac only has to arrive there. */
export const SLOW = process.env.CI ? 4 : 1;
export const until = async (fn, ms = 15_000) => { const end = Date.now() + ms * SLOW; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`Waited ${ms} ms for: ${fn}`); await new Promise((r) => setTimeout(r, 25)); } };

/** The AIs asked while fn runs stay at work until it's over, however fast this computer is. */
export async function held(fn) {
  const file = path.join(tmp(), 'hold'); process.env.ACC_FAKE_HOLD = file; fs.writeFileSync(file, '');
  try { return await fn(); } finally { fs.rmSync(file, { force: true }); }
}

export async function freePort() {
  const probe = http.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const { port } = probe.address(); await new Promise((r) => probe.close(r)); return port;
}

export async function app() {
  const dir = path.join(tmp(), 'sample');
  process.env.ACC_FAKE_LOG = path.join(dir, 'calls.jsonl');
  const { prepare } = await import('../demo/setup.mjs');
  const { close } = await prepare({ dir, live: false });
  const { createServer } = await import('../server/index.mjs');
  const port = await freePort();
  const server = createServer(port); await new Promise((r) => server.listen(port, '127.0.0.1', r));
  after(() => { server.closeAllConnections(); server.close(); close(); });
  const raw = (method, url, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    // A connection of its own: one that waited while a test kept this process busy may be closed by now.
    const req = http.request({ agent: false, host: '127.0.0.1', port, path: url, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => { let s = ''; res.setEncoding('utf8').on('data', (d) => (s += d)).on('end', () => { let json; try { json = JSON.parse(s); } catch { /* a page */ } resolve({ status: res.statusCode, headers: res.headers, text: s, json }); }); });
    req.on('error', reject); req.end(body);
  });
  const get = async (p) => { const r = await raw('GET', `/api/${p}`); if (r.status !== 200) throw new Error(r.json?.error || r.status); return r.json; };
  const post = async (p, body = {}) => { const r = await raw('POST', `/api/${p}`, { body: JSON.stringify(body), headers: { 'x-command-center': '1' } }); if (r.status !== 200) throw new Error(r.json?.error || r.status); return r.json; };
  const calls = () => (fs.existsSync(process.env.ACC_FAKE_LOG) ? fs.readFileSync(process.env.ACC_FAKE_LOG, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []); // without a line that's still being written
  const idle = (id) => until(async () => { const r = await get(`room?id=${id}`); return r.status === 'idle' && r; });
  return { dir, port, raw, get, post, calls, idle };
}
export const SEATS = [{ provider: 'claude', role: 'planner' }, { provider: 'chatgpt', role: 'builder' }, { provider: 'gemini', role: 'critic' }];
export const WORK = 'The pressure logger drops samples. Agree on a fix.';
