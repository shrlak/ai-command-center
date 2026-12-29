// Chats from the websites and phone apps. After each reply, Claude, ChatGPT, Gemini or Grok drops a short note into a mailbox
// on the user's own Cloudflare account (connector/worker.mjs). One open connection brings the notes here at once.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PROVIDERS, saveSettings, settings } from './config.mjs';
import { q, tx } from './db.mjs';
import { emit, onArrival } from './events.mjs';
import { addMessages, summarize, titleFrom, upsertChat } from './store.mjs';
import { answered, yours } from './ears.mjs';
import { twinOf } from './twins.mjs';

const SCRIPT = 'ai-command-center-mailbox', TAG = 'ai-command-center', GREETING = 'AI Command Center mailbox';
const SITES = { claude: 'https://claude.ai/recents', chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app', grok: 'https://grok.com/', duet: 'https://claude.ai/duet' };
const SEC = 1000;

// ---- Notes become chats ----
/** Saves notes as chats. The same note twice changes nothing. An AI calls most answers done, but a reply is new until you've read it: only you put a chat under Done. */
export function takeNotes(notes) {
  const over = [];
  tx(() => {
    for (const n of notes) {
      if (!PROVIDERS[n.ai] || !/^[a-z0-9]{6,20}$/.test(n.chat || '')) continue;
      const who = n.from || n.ai, live = `${who}-live:${n.chat}`, twin = twinOf(live), mid = n.mid || `${n.at}-${n.n}`; // from: Duet's chats belong to Claude, but they're a kind of their own
      // The full chat may be here already: then this computer reads it anyway, or the export gets the note as its newest message.
      if (twin && !twin.includes('-export:')) continue;
      const id = twin || live;
      const mine = yours(n, id); // it answers what you wrote here
      const fresh = !q('SELECT 1 FROM chats WHERE id = ?').get(id);
      if (n.mid && q('SELECT 1 FROM messages WHERE chat_id = ? AND mid = ?').get(id, `${mid}-ai`)) continue; // it came twice
      upsertChat({ id, provider: n.ai, source: `${who}-live`, nativeId: n.chat, ...(!twin && { title: titleFrom(n.title), url: SITES[who] }), turn: n.status === 'working' ? 'working' : 'waiting', tasksDone: n.total ? Math.min(n.done || 0, n.total) : null, tasksTotal: n.total || null, updatedAt: n.at, ...(fresh && { createdAt: n.at }) });
      addMessages(id, [{ mid: `${mid}-you`, role: 'user', text: mine?.text || n.you, ts: n.at }, { mid: `${mid}-ai`, role: 'assistant', text: n.reply, ts: n.at }].filter((m) => m.text));
      summarize(id);
      if (mine) { q("DELETE FROM turns WHERE id = ? AND state != 'working'").run(mine.id); over.push(mine.id); }
    }
  });
  emit('chats');
  over.forEach(answered);
}

// ---- The open connection ----
let socket = null, timer = null, tries = 0, heard = 0;
let now = { state: 'off', error: null };
function set(state, error = null) { if (now.state === state && now.error === error) return; now = { state, error }; emit('sync'); }

export function connect() {
  clearTimeout(timer); timer = null;
  const old = socket; socket = null;
  try { old?.close(); } catch { /* already gone */ }
  const m = settings().mailbox;
  if (!m?.url) return set('off');
  if (now.state !== 'error') set('connecting');
  let s;
  try { s = new WebSocket(`${m.url.replace(/^http/, 'ws')}/app`, { headers: { authorization: `Bearer ${m.keys.app}` } }); } catch (e) { return set('error', e.message); }
  socket = s;
  let beat, over = false;
  const slow = setTimeout(() => end(), 15 * SEC);
  const end = async () => {
    if (over) return;
    over = true; clearTimeout(slow); clearInterval(beat);
    try { s.close(); } catch { /* already gone */ }
    if (socket !== s) return; // replaced by a newer connection
    socket = null;
    timer = setTimeout(connect, Math.min(60, 2 ** tries++) * SEC);
    // A connection that breaks and comes right back isn't worth a message.
    if (tries > 1) { const why = await reason(m); if (!socket || now.state !== 'live') set('error', why); }
  };
  s.onopen = () => {
    clearTimeout(slow); heard = Date.now();
    beat = setInterval(() => { if (Date.now() - heard > 45 * SEC) return end(); try { s.send('ping'); } catch { end(); } }, 20 * SEC);
  };
  s.onmessage = ({ data }) => {
    heard = Date.now();
    if (data === 'pong') return;
    let d;
    try { d = JSON.parse(data); } catch { return; }
    if (!Array.isArray(d.notes)) return;
    tries = 0; set('live');
    if (!d.notes.length) return;
    try { takeNotes(d.notes); s.send(JSON.stringify({ got: d.notes.at(-1).n })); } catch (e) { console.error(e); end(); } // not confirmed, so the note stays in the mailbox
  };
  s.onclose = end; s.onerror = end;
}
async function reason(m) {
  try {
    const r = await fetch(`${m.url}/app`, { headers: { authorization: `Bearer ${m.keys.app}` }, signal: AbortSignal.timeout(10 * SEC) });
    if (r.status === 403) return 'The mailbox doesn’t accept this app any more. Set it up again.';
    if (r.status !== 426) return 'The mailbox isn’t there any more. If you deleted it at Cloudflare, set it up again.';
  } catch { return 'The mailbox can’t be reached right now. Notes wait there until it works again.'; }
  return 'The connection to the mailbox keeps breaking. The app keeps trying.';
}
/** After sleep the old connection is dead without saying so. */
export function wake() { if (settings().mailbox?.url && (now.state !== 'live' || Date.now() - heard > 25 * SEC)) { tries = 0; connect(); } }
export function startMailbox() {
  // Up to 1.7.0 a note that said "done" put the chat under Done, where nobody saw it. Your own mark never has the very time of the note.
  if (q("UPDATE chats SET done_at = NULL WHERE source LIKE '%-live' AND done_at = updated_at").run().changes) emit('chats');
  connect(); onArrival((kind) => { if (kind === 'main') wake(); });
}

// ---- Setting it up ----
async function cloudflare(token, method, p, body) {
  const form = body instanceof FormData;
  const r = await fetch((process.env.ACC_CLOUDFLARE_API || 'https://api.cloudflare.com/client/v4') + p, { method, headers: { authorization: `Bearer ${token}`, ...(body && !form && { 'content-type': 'application/json' }) }, body: form ? body : body && JSON.stringify(body), signal: AbortSignal.timeout(40 * SEC) }).catch(() => { throw new Error('Cloudflare can’t be reached right now. Try again in a moment.'); });
  const d = await r.json().catch(() => null);
  if (r.ok && d?.success) return d.result;
  const first = d?.errors?.[0];
  throw Object.assign(new Error(r.status === 401 || (r.status === 400 && /token|auth/i.test(first?.message)) ? 'Cloudflare didn’t accept the token. Copy it again.' : r.status === 403 ? 'This token isn’t allowed to add a Worker. Create it with the link above.' : `Cloudflare said: ${first?.message || `error ${r.status}`}`), { code: first?.code, status: r.status });
}

/**
 * Publishes the mailbox on the user's Cloudflare account. The token is used for this one time and isn't saved.
 * Returns { need: 'account' | 'subdomain' } if the user has to choose something first.
 */
export async function setUp({ token, account, subdomain }) {
  const cf = (...a) => cloudflare(token, ...a);
  const accounts = await cf('GET', '/accounts?per_page=50');
  if (!accounts.length) throw new Error('This token doesn’t open any Cloudflare account. Create it with the link above.');
  const acc = account ? accounts.find((a) => a.id === account) : accounts.length === 1 ? accounts[0] : null;
  if (!acc) return { need: 'account', accounts: accounts.map((a) => ({ id: a.id, name: a.name })) };
  const base = `/accounts/${acc.id}/workers`;
  const there = (await cf('GET', `${base}/scripts`)).find((w) => w.id === SCRIPT);
  if (there && !there.tags?.includes(TAG)) throw new Error(`This Cloudflare account already has a Worker called ${SCRIPT} that isn’t from this app. Rename or delete it first.`);
  let host = await cf('GET', `${base}/subdomain`).then((r) => r?.subdomain, (e) => { if (e.status === 404) return null; throw e; });
  if (!host && !subdomain) return { need: 'subdomain' };
  host ??= (await cf('PUT', `${base}/subdomain`, { subdomain })).subdomain;

  const url = process.env.ACC_MAILBOX_URL || `https://${SCRIPT}.${host}.workers.dev`, last = settings().mailbox;
  const key = () => randomBytes(24).toString('base64url');
  // Setting it up again keeps the addresses that are in use, and adds one for an AI that came later.
  const keys = { ...Object.fromEntries(['app', ...Object.keys(PROVIDERS)].map((k) => [k, key()])), ...(last?.url === url && there && last.keys) };
  const form = new FormData();
  form.append('metadata', JSON.stringify({ main_module: 'worker.mjs', compatibility_date: '2026-11-01', bindings: [{ type: 'durable_object_namespace', name: 'MAILBOX', class_name: 'Mailbox' }, { type: 'secret_text', name: 'KEYS', text: JSON.stringify(keys) }], exports: { Mailbox: { type: 'durable-object', storage: 'sqlite' } }, tags: [TAG] }));
  form.append('worker.mjs', new File([fs.readFileSync(path.join(import.meta.dirname, '..', 'connector', 'worker.mjs'))], 'worker.mjs', { type: 'application/javascript+module' }));
  await cf('PUT', `${base}/scripts/${SCRIPT}`, form);
  await cf('POST', `${base}/scripts/${SCRIPT}/subdomain`, { enabled: true, previews_enabled: false });
  saveSettings({ mailbox: { url, keys, account: { id: acc.id, name: acc.name }, at: Date.now() } });
  // A new address takes a moment to work everywhere.
  for (let i = 0; i < 20; i++) {
    const up = await fetch(url, { signal: AbortSignal.timeout(5 * SEC) }).then((r) => r.text(), () => '');
    if (up === GREETING) break;
    await new Promise((r) => setTimeout(r, 1.5 * SEC));
  }
  tries = 0; connect();
  return { ok: true };
}
/** Empties the mailbox and forgets its addresses. The empty Worker stays until the user deletes it at Cloudflare. */
export function turnOff() {
  try { socket?.send(JSON.stringify({ empty: true })); } catch { /* nothing to empty right now */ }
  const s = socket; socket = null; clearTimeout(timer);
  setTimeout(() => { try { s?.close(); } catch { /* gone */ } }, 500);
  saveSettings({ mailbox: null });
  set('off');
}

/** For Settings. The addresses are secrets: whoever has one can add notes, but not read any. */
export function mailbox() {
  const m = settings().mailbox;
  const last = Object.fromEntries(q("SELECT provider, MAX(updated_at) at FROM chats WHERE source LIKE '%-live' AND source != 'duet-live' GROUP BY provider").all().map((r) => [r.provider, r.at]));
  return { ...now, last, ...(m && { account: m.account.name, manage: `https://dash.cloudflare.com/${m.account.id}/workers/services/view/${SCRIPT}/production`, addresses: Object.fromEntries(Object.keys(PROVIDERS).filter((id) => m.keys[id]).map((id) => [id, `${m.url}/mcp/${m.keys[id]}`])) }) };
}
export const mailboxState = () => ({ ...now });
