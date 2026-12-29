// Writing into a real chat at chatgpt.com. OpenAI lets a plugin tell a chat that something happened (“MCP Events”): the user says once in
// that chat that it should listen, and from then on what they write in this app arrives there as an event. ChatGPT answers in the chat
// itself, and its answer comes back as a note like any other (site.mjs). OpenAI allows 30 of these an hour and 720 a day, and a chat can take minutes to wake up.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { q } from './db.mjs';
import { emit } from './events.mjs';
import { twinOf } from './twins.mjs';

const EVENT = 'message.sent', SEC = 1000;
let ears = new Map(), version = null; // chat id in this app → { id, url, secret, until }

/** The mailbox was made before it could take listeners. */
export const outdated = () => !!version && parseInt(version, 10) < 2;
/** Does this chat take what you write here? */
export const listens = (id) => { const e = ears.get(id); return !!e && e.until > Date.now(); };
/** What the chat page shows: whether the chat listens, or how it can start to. */
export function earOf(c) {
  const live = c.source === 'chatgpt-live' ? c.native_id : q("SELECT substr(key, 19) id FROM kv WHERE key LIKE 'twin:chatgpt-live:%' AND value = ?").get(JSON.stringify(c.id))?.id;
  if (!live || !version) return null;
  if (listens(c.id)) return { on: true, until: ears.get(c.id).until };
  return outdated() ? { on: false, old: true } : { on: false, say: `Use the AI Command Center mailbox plugin and subscribe to its event ${EVENT} for chat "${live}". When one arrives, its text is my next message here. Answer it in this chat as usual, and then call save_progress with its message id and your whole answer.` };
}

// ---- Only to real addresses on the internet ----
const PRIVATE = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) PRIVATE.addSubnet(a, n, 'ipv4');
const OPEN6 = new net.BlockList(); OPEN6.addSubnet('2000::', 3, 'ipv6');
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) PRIVATE.addSubnet(a, n, 'ipv6');
export const open = (ip) => (net.isIPv4(ip) ? !PRIVATE.check(ip, 'ipv4') : net.isIPv6(ip) && OPEN6.check(ip, 'ipv6') && !PRIVATE.check(ip, 'ipv6'));
const lookup = (host, o, done) => dns.lookup(host, { ...o, all: true }, (e, all) => {
  const good = e ? [] : all.filter((a) => open(a.address));
  if (!good.length) return done(e || new Error('Not a public address'));
  return o.all ? done(null, good) : done(null, good[0].address, good[0].family);
});

/** One signed request, as “Standard Webhooks” wants it. Redirects aren't followed. */
function post(ear, body, id) {
  const text = JSON.stringify(body), at = Math.floor(Date.now() / 1000), u = new URL(ear.url);
  const signature = createHmac('sha256', Buffer.from(ear.secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${text}`).digest('base64');
  const here = process.env.ACC_DEMO && process.env.ACC_RECEIVER; // the tests have their own receiver
  if (!here && (u.protocol !== 'https:' || u.username || u.hash || net.isIP(u.hostname.replace(/^\[|\]$/g, '')))) return Promise.reject(new Error('Not a public address'));
  return new Promise((done, fail) => {
    const r = (here ? http : https).request(here ? new URL(u.pathname, here) : u, { method: 'POST', timeout: 10 * SEC, ...(!here && { lookup }), headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'webhook-id': id, 'webhook-timestamp': String(at), 'webhook-signature': `v1,${signature}`, 'x-mcp-subscription-id': ear.id } }, (res) => {
      const parts = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size < 100_000) parts.push(c); }).on('end', () => done({ status: res.statusCode, body: Buffer.concat(parts).toString() })).on('error', fail);
    });
    r.on('timeout', () => r.destroy(new Error('No answer in time'))).on('error', fail).end(text);
  });
}

/** Before the first message, the address has to show that it's really the one that asked: it sends a random word back. */
async function check(ear) {
  const word = randomBytes(24).toString('base64url');
  const r = await post(ear, { type: 'verification', challenge: word }, `msg_${randomUUID()}`);
  const said = Buffer.from(String(JSON.parse(r.body || '{}').challenge ?? '')), want = Buffer.from(word);
  if (r.status < 200 || r.status > 299 || said.length !== want.length || !timingSafeEqual(said, want)) throw new Error('The address didn’t confirm');
}
/** Takes over which chats listen. Returns what the mailbox should know: the addresses that are checked now, and those that aren't any good. */
export async function hear(list, v) {
  const sure = [], deaf = [];
  await Promise.all((list || []).filter((e) => !e.sure).map(async (e) => { try { await check(e); e.sure = true; sure.push(e.id); } catch (err) { console.error('ChatGPT chat:', err.message); deaf.push({ id: e.id, until: e.until }); } }));
  const next = new Map((list || []).filter((e) => e.sure).map((e) => { const live = `chatgpt-live:${e.chat}`; return [twinOf(live) || live, e]; }));
  const changed = v !== version || next.size !== ears.size || [...next].some(([id, e]) => ears.get(id)?.id !== e.id);
  ears = next; version = v ?? null;
  if (changed) emit('chats');
  return { sure, deaf };
}
export function forgetEars() { if (ears.size || version) { ears = new Map(); version = null; emit('chats'); } }

// ---- Your message ----
const lost = new Map(); let whenLost = () => {};
export const onLost = (fn) => { whenLost = fn; };
/** Addresses that don't take messages any more, for the mailbox. */
export const takeLost = () => { const l = [...lost].map(([id, until]) => ({ id, until })); lost.clear(); return l; };
export async function tell(id, message, text) {
  const ear = ears.get(id);
  if (!ear) throw new Error('This chat doesn’t listen any more. Connect it again.');
  const eventId = `evt_${message}`, body = { eventId, name: EVENT, timestamp: new Date().toISOString(), data: { chat: ear.chat, message, text }, cursor: null };
  let r = null;
  // The same id both times, so ChatGPT takes it only once.
  for (let i = 0; i < 3; i++) { try { r = await post(ear, body, eventId); if (r.status < 500) break; } catch { r = null; } if (i < 2) await new Promise((go) => setTimeout(go, (process.env.ACC_DEMO ? 0.05 : 2) * SEC * (i + 1))); }
  if (r?.status >= 200 && r.status < 300) return;
  if ([401, 403, 404, 410].includes(r?.status)) { ears.delete(id); lost.set(ear.id, ear.until); emit('chats'); whenLost(); throw new Error('This chat doesn’t listen any more. Connect it again.'); }
  throw new Error(r?.status === 429 ? 'ChatGPT takes at most 30 messages an hour this way. Try again later, or write in the chat at chatgpt.com.' : 'ChatGPT can’t be reached right now. Try again in a moment.');
}

// ---- Its answer ----
const waits = new Map(); // turn id → who waits for it
export const answerTo = (turnId) => { let done; const p = new Promise((ok) => { done = ok; }); waits.set(turnId, done); return { p, end: () => waits.delete(turnId) }; };
/** A note that answers one of your messages: your own words belong to it, not what ChatGPT remembers of them. */
export function yours(n, id) { const turn = /^m(\d+)$/.exec(n.message || '')?.[1]; return turn ? q('SELECT id, text FROM turns WHERE id = ? AND chat_id = ?').get(+turn, id) || null : null; }
export const answered = (turnId) => waits.get(turnId)?.();
