// The door for your iPhone. It's closed until you open it in Settings. The app's own server (index.mjs) only talks to this computer. This one listens on your
// network, so it's a server of its own that can do much less: always encrypted, only for phones you've added, and only for the short list further down.
import { execFile } from 'node:child_process';
import { X509Certificate, createHash, createPrivateKey, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { picture } from './attach.mjs';
import { DATA_DIR, VERSION } from './config.mjs';
import { db, kvGet, kvSet, q } from './db.mjs';
import { emit, listen } from './events.mjs';
import * as limits from './limits.mjs';
import { DEFAULT_SEATS, lastSetup } from './rooms.mjs';

const MIN = 60_000, PORTS = Array.from({ length: 20 }, (_, i) => 4850 + i), MOST = 200_000, EACH = 24; // bytes in one request, connections of one device
const KEY = 'phone'; // { on, port }: whether you opened it, and where it listened last, because the phones look there first
const saved = () => kvGet(KEY) || {}, save = (patch) => kvSet(KEY, { ...saved(), ...patch });
db.exec('CREATE TABLE IF NOT EXISTS phones (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, seen_at INTEGER)');

const sha = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const run = promisify(execFile);

// ---- The key ----
const PAPERS = path.join(DATA_DIR, 'phone');
const REQUEST = `[req]\nprompt = no\ndistinguished_name = who\nx509_extensions = more\n[who]\nCN = AI Command Center\n[more]\nbasicConstraints = critical, CA:FALSE\nkeyUsage = critical, digitalSignature\nextendedKeyUsage = serverAuth\nsubjectAltName = DNS:ai-command-center.local\n`;
/** Made once. A phone knows this Mac by it and talks to nobody else, so it has to stay the same. Nothing in it says whose Mac this is. */
async function papers() {
  const at = (name) => path.join(PAPERS, name);
  const read = () => { try { const key = fs.readFileSync(at('key.pem'), 'utf8'), cert = fs.readFileSync(at('cert.pem'), 'utf8'), x = new X509Certificate(cert); return x.checkPrivateKey(createPrivateKey(key)) ? { key, cert, print: sha(x.raw).toString('base64url') } : null; } catch { return null; } };
  const had = read(); if (had) return had;
  const write = (name, text) => { fs.writeFileSync(at(name), text, { mode: 0o600 }); fs.chmodSync(at(name), 0o600); };
  // Two short steps instead of one, because macOS and Linux come with different programs of this name, and both know these.
  const openssl = async (...args) => (await run('/usr/bin/openssl', args, { timeout: 30_000 })).stdout;
  fs.mkdirSync(PAPERS, { recursive: true, mode: 0o700 }); fs.chmodSync(PAPERS, 0o700);
  try {
    write('request', REQUEST);
    write('key.pem', await openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout'));
    write('cert.pem', await openssl('req', '-x509', '-new', '-sha256', '-days', '3652', '-key', at('key.pem'), '-config', at('request')));
  } catch (e) { console.error(e); throw new Error('Your Mac couldn’t make the key that protects the connection. Turn this off and on again.'); } finally { fs.rmSync(at('request'), { force: true }); }
  const made = read(); if (!made) throw new Error('The key that protects the connection can’t be read. Turn this off and on again.');
  return made;
}

// ---- Where the phone finds this Mac ----
const HOST = process.env.ACC_PHONE_HOST || '0.0.0.0', FIXED = process.env.ACC_PHONE_PORT; // for tests
const APART = /^(bridge|vmnet|docker|veth|virbr)/; // networks inside this computer
/** Its name first, which stays when the network gives it another number. A Tailscale number last: it works from anywhere, but only if both have it. */
export function addressesOf(name, cards = os.networkInterfaces()) {
  const all = Object.entries(cards).filter(([card]) => !APART.test(card)).flatMap(([, list]) => list).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);
  const far = (a) => { const [x, y] = a.split('.').map(Number); return x === 100 && y >= 64 && y < 128; };
  return [...new Set([...(name ? [`${name}.local`] : []), ...all.filter((a) => /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a)).slice(0, 4), ...all.filter(far).slice(0, 1)])];
}
const mac = { name: '', host: '' };
async function whoami() {
  const ask = async (what) => (process.platform === 'darwin' ? (await run('/usr/sbin/scutil', ['--get', what], { timeout: 4000 }).catch(() => ({ stdout: '' }))).stdout.trim() : '');
  if (process.env.ACC_DEMO) return Object.assign(mac, { name: 'Sample Mac', host: 'sample-mac' });
  mac.host = (await ask('LocalHostName') || os.hostname().split('.')[0]).replace(/[^\w-]/g, '');
  mac.name = (await ask('ComputerName') || mac.host || 'Mac').slice(0, 60);
}
const addresses = () => (HOST === '0.0.0.0' ? addressesOf(mac.host) : [HOST]);

// ---- Open and closed ----
let door = null; // { server, port, print, lines } while it's open. lines: every connection
let error = null, turn = Promise.resolve();
const inTurn = (fn) => (turn = turn.then(fn, fn));
const listening = (server, port) => new Promise((done) => { const no = (e) => done(e); server.once('error', no); server.listen(port, HOST, () => { server.off('error', no); done(null); }); });

async function open() {
  if (door) return;
  error = null;
  try {
    const [{ key, cert, print }] = await Promise.all([papers(), whoami()]), last = saved().port;
    for (const port of FIXED !== undefined ? [Number(FIXED)] : [...new Set([last, ...PORTS])].filter(Boolean)) {
      const lines = new Set(), server = https.createServer({ key, cert, minVersion: 'TLSv1.2', handshakeTimeout: 10_000, headersTimeout: 15_000, requestTimeout: 60_000 }, serve);
      server.on('connection', (s) => {
        s.on('error', () => {});
        // One device can't take the places of all others.
        let same = 0; for (const x of lines) if (x.remoteAddress === s.remoteAddress) same++;
        if (same >= EACH) return s.destroy();
        lines.add(s); s.on('close', () => lines.delete(s));
      });
      server.maxConnections = 200;
      const e = await listening(server, port);
      if (e) { if (e.code === 'EADDRINUSE') continue; throw Object.assign(new Error('Your Mac didn’t let the app open the connection. Turn this off and on again.'), { cause: e }); }
      server.on('error', (x) => console.error(x));
      door = { server, lines, print, port: server.address().port };
      if (FIXED === undefined) save({ port: door.port });
      return;
    }
    throw new Error('Other apps already use the places where your iPhone would look for this Mac. Restart your Mac, then try again.');
  } catch (e) { if (e.cause) console.error(e.cause); error = e.message; }
}
/** At once, also for whoever is connected right now. */
function shut() {
  error = null; pairing = null;
  if (!door) return;
  const { server, lines } = door; door = null;
  server.close(); for (const s of lines) s.destroy();
}
const change = (on) => { save({ on }); return inTurn(async () => { if (on) await open(); else shut(); emit('phone'); }); };

// ---- Adding a phone ----
const VALID = 5 * MIN;
let pairing = null; // { hash, link, until }. Only here, never on the disk.
const waiting = () => (pairing && pairing.until > Date.now() ? pairing : null);
/** One code for one phone. A new one takes the place of the last. */
async function pair() {
  await turn;
  if (!door) throw new Error(error || 'Turn this on first.');
  const code = randomBytes(20).toString('base64url'), until = Date.now() + VALID;
  await whoami(); // you may have renamed your Mac
  if (!door) throw new Error('Turn this on first.');
  const mine = pairing = { hash: sha(code), until, link: `aicommandcenter://pair?h=${addresses().join(',')}&p=${door.port}&f=${door.print}&c=${code}&n=${encodeURIComponent(mac.name)}` };
  setTimeout(() => { if (pairing === mine) stopPairing(); }, VALID).unref();
  emit('phone');
}
function stopPairing() { if (pairing) { pairing = null; emit('phone'); } }
const nameOf = (v, other) => (typeof v === 'string' && v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40)) || other;

function welcome(body, from) {
  const now = waiting(), right = !!now && typeof body.code === 'string' && same(sha(body.code), now.hash);
  // Nobody can guess 160 bits. Whoever tries has to wait, but can't take the code away from you.
  if (!right) { failed(from); return null; }
  pairing = null;
  const token = randomBytes(32).toString('base64url'), id = randomUUID();
  q('INSERT INTO phones (id, name, hash, created_at, seen_at) VALUES (?, ?, ?, ?, ?)').run(id, nameOf(body.name, 'iPhone'), sha(token).toString('hex'), Date.now(), Date.now());
  emit('phone');
  return { token, id, mac: mac.name };
}

// ---- Whoever guesses has to wait ----
const failures = new Map(); // address → { at: [times], until }
const TRIES = 10, REST = 10 * MIN;
function failed(from) {
  const now = Date.now(), f = failures.get(from) || { at: [], until: 0 };
  f.at = [...f.at.filter((t) => now - t < REST), now];
  if (f.at.length >= TRIES) { f.until = now + REST; f.at = []; }
  failures.delete(from); failures.set(from, f);
  if (failures.size > 1000) failures.delete(failures.keys().next().value);
}
const resting = (from) => (failures.get(from)?.until || 0) > Date.now();

// ---- The phones ----
const phones = () => q('SELECT * FROM phones ORDER BY created_at').all();
const streams = new Map(); // answer that stays open → phone id
const used = new Map(); // connection → phone id
const here = (id) => [...streams.values()].includes(id);
function phoneOf(req) {
  const token = /^Bearer (\S{20,200})$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return null;
  const hash = sha(token); let found = null;
  for (const p of phones()) if (same(hash, Buffer.from(p.hash, 'hex'))) found = p;
  return found;
}
const seen = (id) => q('UPDATE phones SET seen_at = ? WHERE id = ?').run(Date.now(), id);
const one = (id) => { const p = q('SELECT * FROM phones WHERE id = ?').get(String(id)); if (!p) throw new Error('This iPhone is no longer on the list.'); return p; };
function rename(id, name) { const p = one(id); q('UPDATE phones SET name = ? WHERE id = ?').run(nameOf(name, p.name), p.id); emit('phone'); }
function remove(id) {
  const p = one(id);
  q('DELETE FROM phones WHERE id = ?').run(p.id);
  for (const [line, who] of used) if (who === p.id) line.destroy();
  emit('phone');
}

/** For Settings on the Mac. */
const state = () => {
  const on = !!saved().on, w = waiting();
  return { on, error, port: door?.port || null, addresses: door ? addresses() : [], phones: phones().map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, seenAt: p.seen_at, here: here(p.id) })), pairing: w && { link: w.link, until: w.until } };
};

// ---- What a phone may do ----
// Everything that isn't here doesn't exist for a phone. Of what it sends, only the fields named here go on, and only if they're of the right kind. So it can't
// name folders or files of this Mac, and can't change what the AIs may do.
const text = (v) => (typeof v === 'string' ? v : undefined), yes = (v) => (typeof v === 'boolean' ? v : undefined), number = (v) => (Number.isFinite(v) ? v : undefined);
const words = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string').slice(0, 40)) : undefined);
const oneOf = (...list) => (v) => (list.includes(v) ? v : undefined), upTo = (most) => (v) => (/^\d+$/.test(v) ? String(Math.min(most, +v)) : undefined);
const GET = {
  live: {}, rooms: {}, today: {}, schedule: {}, queue: {}, saved: {}, about: {},
  chats: { provider: text, kind: text, status: text, search: text, limit: upTo(200), offset: upTo(100_000) },
  chat: { id: text, before: upTo(1e9) }, room: { id: text }, usage: { days: upTo(90) }, attachment: { path: text }, events: {},
};
const POST = {
  'chat/say': { id: text, text }, 'chat/answer': { id: text, ask: (v) => text(v) ?? number(v), yes }, 'chat/stop': { id: text }, 'chat/retry': { id: text, turn: number }, 'chat/go-on': { id: text }, 'chat/read': { id: text, on: yes }, 'chat/mark': { id: text, done: yes },
  'room/say': { id: text, text }, 'room/stop': { id: text }, 'room/finish': { id: text }, 'room/retry': { id: text, messageId: number },
  rooms: { text, seats, lead: text, mode: oneOf('compare'), projectId: text }, 'saved/run': { id: text, blanks: words },
  queue: { text, pick: oneOf('most') }, 'queue/plan': { paused: yes }, 'again/now': { kind: oneOf('chat', 'room'), id: text }, 'again/stop': { kind: oneOf('chat', 'room'), id: text },
};
const only = (fields, given) => Object.fromEntries(Object.entries(fields).map(([k, kind]) => [k, kind(given[k])]).filter(([, v]) => v !== undefined));
/** Who should answer. Roles, instructions and models are the ones you chose on the Mac, unless the phone names another model. */
function seats(list) {
  if (!Array.isArray(list)) return undefined;
  const mine = [...lastSetup().seats, ...DEFAULT_SEATS];
  return list.slice(0, 8).filter((s) => s && typeof s === 'object').map((s) => { const own = only({ provider: text, model: text, level: text }, s); return { ...(mine.find((x) => x.provider === own.provider) || { role: 'researcher' }), ...own }; });
}
/** What an answer leaves out on its way to a phone, and what a request gets along. */
const OUT = { live: ({ sessions, working, waiting: unread, limits: left }) => ({ sessions, working, waiting: unread, limits: left }) };
const IN = { rooms: (b) => ({ lead: lastSetup().lead, ...b, one: true }) }; // one: what you ask on the phone doesn't change who sits in the next group on the Mac
/** What the phone has to know about this app: who can answer, and what's left of the plans. addresses: so it still finds this Mac after you've installed Tailscale. */
function about() {
  const all = [...Object.values(limits.overview()).filter((p) => p.here), ...Object.values(limits.guests()).filter((p) => p.status.state === 'ready')];
  return {
    mac: mac.name, version: VERSION, addresses: addresses(),
    ais: all.map((p) => ({ id: p.id, name: p.name, ready: p.status.state === 'ready', models: (p.status.models || []).map((m) => m.name), limits: p.limits.map(({ key, label, left, leftText, resetsAt, checkedAt, runsOutAt, expired }) => ({ key, label, left, leftText, resetsAt, checkedAt, runsOutAt, expired })) })),
  };
}

// ---- News, as it happens ----
const WHOLE = new Set(['chats', 'chat-delta', 'room', 'room-message', 'room-delta']), NAMED = new Set(['rooms', 'limits', 'schedule', 'queue', 'saved']);
const soon = new Map(); // the newest words of each message that's being written
let timer = null;
function send(news) {
  for (const res of streams.keys()) {
    // A phone that fell asleep doesn't take anything any more. It comes back by itself.
    if (res.writableLength > 2_000_000) res.destroy(); else res.write(news);
  }
}
/** On one line for certain: these three signs start a new line, too, for the phone. */
const line = (e) => `data: ${JSON.stringify(e).replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n\n`;
const flush = () => { clearTimeout(timer); timer = null; for (const e of soon.values()) send(line(e)); soon.clear(); };
listen((type, data) => {
  if (!streams.size || !(WHOLE.has(type) || NAMED.has(type))) return;
  const e = WHOLE.has(type) ? { type, ...data } : { type };
  // While an AI writes, all it has written so far comes many times a second. Three times is enough for a phone, and spares its connection.
  if (type.endsWith('-delta')) { soon.set(`${type} ${data.id} ${data.messageId}`, { ...soon.get(`${type} ${data.id} ${data.messageId}`), ...e }); timer ??= setTimeout(flush, 330); return; }
  flush(); send(line(e));
});
setInterval(() => send(': still here\n\n'), 20_000).unref();
function follow(res, id) {
  const back = !here(id);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.write(`: hello${' '.repeat(600)}\n\n`); // iOS holds the first few hundred bytes back
  streams.set(res, id);
  res.on('close', () => { streams.delete(res); if (!here(id)) { seen(id); emit('phone'); } });
  if (back) emit('phone');
}

// ---- Answering ----
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const LOST = 'Not found', TOO_LONG = 'That’s too long to send.';
let routes = () => null;
async function readBody(req, most = MOST) {
  const chunks = [], end = 10 * most; let size = 0;
  if (Number(req.headers['content-length']) > end) throw new Refused(413, TOO_LONG);
  // A little too much is read to its end and forgotten. Hanging up in the middle would keep the phone from hearing why.
  for await (const c of req) { size += c.length; if (size > end) break; if (size <= most) chunks.push(c); }
  if (size > most) throw new Refused(413, TOO_LONG);
  let body; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new Refused(400, 'Unreadable request.'); }
  return body && typeof body === 'object' ? body : {};
}
async function serve(req, res) {
  const from = req.socket.remoteAddress || '';
  const say = (code, data) => {
    if (res.headersSent || res.destroyed) return res.end();
    let out = Buffer.from(JSON.stringify(data)); const small = out.length > 2000 && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (small) out = gzipSync(out);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': out.length, ...(small && { 'content-encoding': 'gzip' }), ...(code >= 400 && !req.complete && { connection: 'close' }) });
    res.end(out);
  };
  try {
    const url = new URL(req.url, 'https://mac'), name = url.pathname.slice(1);
    if (resting(from)) throw new Refused(429, 'Too many tries. Wait ten minutes, then try again.');
    if (req.headers.origin) throw new Refused(404, LOST); // a website, not the app
    if (req.method === 'POST' && name === 'pair') {
      const made = welcome(await readBody(req, 4000), from);
      if (!made) throw new Refused(403, 'This code no longer works. Make a new one on your Mac.');
      return say(200, made);
    }
    const phone = phoneOf(req);
    if (!phone) {
      if (req.headers.authorization) failed(from); // without one it's only a look whether this Mac is here, which is how a phone finds the address that works
      throw new Refused(401, 'This iPhone isn’t connected to your Mac any more. Add it again on your Mac.');
    }
    if (!used.has(req.socket)) req.socket.once('close', () => used.delete(req.socket));
    used.set(req.socket, phone.id);
    if (Date.now() - (phone.seen_at || 0) > MIN) seen(phone.id);

    const table = req.method === 'GET' ? GET : req.method === 'POST' ? POST : {}, fields = Object.hasOwn(table, name) && table[name];
    if (!fields) throw new Refused(404, LOST);
    if (name === 'events') return follow(res, phone.id);
    const sent = only(fields, req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readBody(req));
    if (fields.id && !sent.id) throw new Refused(400, 'Choose what this is about first.');
    if (name === 'about') return say(200, about());
    if (name === 'attachment') {
      const p = picture(sent.path); if (!p) throw new Refused(404, LOST);
      res.writeHead(200, { 'content-type': p.type, 'content-length': fs.statSync(p.file).size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return pipeline(fs.createReadStream(p.file), res, () => {});
    }
    const handler = routes(`${req.method} /api/${name}`);
    if (!handler) throw new Refused(404, LOST); // this version of the app can't do that yet
    const given = req.method === 'POST' && IN[name] ? IN[name](sent) : sent;
    const answer = await handler(req.method === 'GET' ? { query: given, body: {} } : { query: {}, body: given }) ?? {};
    // You may have removed this phone in the meantime.
    if (!q('SELECT 1 FROM phones WHERE id = ?').get(phone.id)) return res.destroy();
    say(200, req.method === 'GET' && OUT[name] ? OUT[name](answer) : answer);
  } catch (e) {
    // What the app says itself is written for you. What the machinery says isn't, and may name files.
    const known = e instanceof Refused, plain = known || (e.name === 'Error' && !e.code);
    if (!plain) console.error(e);
    say(known ? e.status : 400, { error: plain ? e.message : 'Something went wrong on your Mac. Try again.' });
  }
}

/** Called once, by the app's own server. answer: finds one of its routes by name, like “GET /api/chats”. Gives back the routes that only the Mac has. */
export function startPhone({ answer }) {
  routes = answer;
  if (saved().on) inTurn(open).then(() => emit('phone'));
  return {
    'GET /api/phone': async () => { await turn; return state(); },
    'POST /api/phone': async ({ body }) => { await change(body.on === true); return state(); },
    'POST /api/phone/pair': async () => { await pair(); return state(); },
    'POST /api/phone/pair/stop': () => { stopPairing(); return state(); },
    'POST /api/phone/rename': ({ body }) => { rename(body.id, body.name); return state(); },
    'POST /api/phone/remove': ({ body }) => { remove(body.id); return state(); },
  };
}
