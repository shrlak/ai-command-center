// New chats from chatgpt.com and the ChatGPT app. Each reply leaves a short note in a mailbox that is a private ChatGPT Site on the
// user's own account (connector/site.mjs), which works on every ChatGPT plan. The app keeps one request open there, so a note is here in seconds.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { saveSettings, settings } from './config.mjs';
import { q } from './db.mjs';
import { forgetEars, hear, onLost, outdated, takeLost } from './ears.mjs';
import { emit, onArrival } from './events.mjs';
import { takeNotes } from './mailbox.mjs';

const SEC = 1000, HOLD = 25; // how long one request stays open
const LOCAL = /^http:\/\/127\.0\.0\.1:\d+$/;

let now = { state: 'off', error: null }, stop = null, heard = 0;
function set(state, error = null) { if (now.state === state && now.error === error) return; now = { state, error }; emit('sync'); }

/** One question to the mailbox. A `lasting` error doesn't go away by itself. */
async function ask(m, body, signal) {
  const bad = (text, lasting) => Object.assign(new Error(text), { lasting });
  const limit = AbortSignal.timeout(((body.wait || 0) + 15) * SEC);
  const headers = { 'content-type': 'application/json', 'oai-sites-authorization': `Bearer ${m.token}`, authorization: `Bearer ${m.key}` };
  let r, d;
  try {
    r = await fetch(`${m.url}/app`, { method: 'POST', redirect: 'manual', headers, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    d = r.ok ? await r.json().catch(() => null) : null;
  } catch { throw bad('The mailbox can’t be reached right now. Notes wait there until it works again.'); }
  if (r.status === 404) throw bad('The mailbox isn’t there any more. If you deleted it in ChatGPT, set it up again.', true);
  if (r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) throw bad('The mailbox doesn’t accept this app any more. Set it up again.', true);
  if (d?.mailbox !== 'ai-command-center' || !Array.isArray(d.notes)) throw bad(r.ok ? 'This address isn’t the mailbox. Check what ChatGPT wrote.' : `The mailbox answered with error ${r.status}. The app keeps trying.`, r.ok);
  return d;
}

export function connectSite() {
  stop?.abort(); stop = null;
  const m = settings().chatgptSite;
  if (!m?.token) { forgetEars(); return set('off'); }
  if (now.state !== 'error') set('connecting');
  stop = new AbortController();
  listen(m, stop.signal);
}
async function listen(m, signal) {
  // cuts: how often in a row an open request broke. If ChatGPT doesn't allow long ones, the app asks every 10 seconds instead.
  for (let got, ears = {}, first = true, tries = 0, cuts = 0; !signal.aborted;) {
    const wait = first || tries || cuts > 2 ? 0 : HOLD, deaf = [...(ears.deaf || []), ...takeLost()];
    try {
      const { notes, ears: list, version, heard: known } = await ask(m, { wait: deaf.length ? 0 : wait, heard: ears.known || '', ...(got && { got }), ...(ears.sure?.length && { sure: ears.sure }), ...(deaf.length && { deaf }) }, signal);
      if (signal.aborted) return;
      if (notes.length) takeNotes(notes.map((n) => ({ ...n, ai: 'chatgpt' }))); // only now they count as here, and the next request says so
      ears = { known, ...await hear(list, version || '1') }; if (signal.aborted) return;
      got = notes.at(-1)?.n; heard = Date.now(); tries = 0; if (wait) cuts = 0;
      set('live');
      if (!wait && !first && !notes.length && !ears.sure.length && !ears.deaf.length) await sleep(10 * SEC, null, { signal });
      first = false;
    } catch (e) {
      if (signal.aborted) return;
      if (wait) cuts++;
      // A connection that breaks and comes right back isn't worth a message.
      if (++tries > 1 || e.lasting) set('error', e.message);
      await sleep(Math.min(60, 2 ** tries) * SEC, null, { signal }).catch(() => {});
    }
  }
}
/** After sleep the open request is dead without saying so. */
export function wakeSite() { if (settings().chatgptSite?.token && (now.state !== 'live' || Date.now() - heard > (HOLD + 10) * SEC)) connectSite(); }
export function startSite() { connectSite(); onLost(connectSite); onArrival((kind) => { if (kind === 'main') wakeSite(); }); }

// ---- Setting it up ----
/** What the user sends to ChatGPT, which then makes the Site. It holds a fingerprint of the app's key, not the key. */
const codeFor = (key) => fs.readFileSync(path.join(import.meta.dirname, '..', 'connector', 'site.mjs'), 'utf8').replace('__READER__', createHash('sha256').update(key).digest('hex')).trim();
/** The same Site with newer code. Its address, its key and the notes in it stay. */
const renewed = (key) => `Use @Sites to update my private website “AI Command Center mailbox”. It’s the mailbox of my app on my Mac.

1. Replace its Worker with the code below exactly as it is, as one ES module. Keep the Site, its address, its D1 database with the binding DB, and its bypass token as they are.
2. Publish it for me only, as before.
3. Refresh the plugin that belongs to it, so its tool and its event “message.sent” are up to date.

\`\`\`js
${codeFor(key)}
\`\`\``;
function words(key) {
  return `Use @Sites to make a small private website for me and publish it. It’s the mailbox of my app “AI Command Center” on my Mac, so I can see my ChatGPT chats there.

1. Create a new ChatGPT Site called “AI Command Center mailbox”. It hosts an MCP server at /mcp and saves to a D1 database with the binding DB. Use the code below as its Worker exactly as it is, as one ES module. It makes its own tables, so it needs no migrations, and it needs no other page and no design.
2. Publish it for me only. Nobody else may open it.
3. Show me the card of the plugin that belongs to it, so I can install it.
4. Generate a Sign in with ChatGPT bypass token for this Site. My app needs it to pick up the notes.
5. End your answer with exactly these two lines:
Address: the address of the published Site
Key: the token

\`\`\`js
${codeFor(key)}
\`\`\``;
}
/** Finds the address and the key in what the user copied, also if there's more around them. */
export function readAnswer(text) {
  const links = [...text.matchAll(/https?:\/\/[^\s"'`<>()[\]*]+/g)].map((x) => { try { return new URL(x[0]).origin; } catch { return ''; } }).filter((u) => (/^https:/.test(u) && !/^https:\/\/([\w-]+\.)*(chatgpt\.com|openai\.com)$/.test(u)) || (process.env.ACC_DEMO && LOCAL.test(u)));
  const rest = text.replace(/https?:\/\/\S+/g, ' ');
  const token = rest.match(/\bkey\W+(?:bearer\s+)?([\w.~+/=-]{16,})/i)?.[1] || (rest.match(/[\w.~+/=-]{24,}/g) || []).sort((a, b) => b.length - a.length)[0];
  return { url: links[0] || null, token: token || null };
}
export async function setUpSite(text) {
  const { url, token } = readAnswer(text), key = settings().chatgptSite?.key;
  if (!url || !token) throw new Error(url ? 'The key is missing. Copy both lines of ChatGPT’s answer, “Address” and “Key”.' : token ? 'The address is missing. Copy both lines of ChatGPT’s answer, “Address” and “Key”.' : 'Paste the last two lines of ChatGPT’s answer, “Address” and “Key”.');
  if (!key) throw new Error('Copy the text in step 1 first. It belongs to the mailbox.');
  const m = { key, url, token };
  // A new Site takes a moment to work everywhere.
  for (let i = 0; ; i++) try { await ask(m, { wait: 0 }); break; } catch (e) { if (i > 2) throw e.lasting && !/isn’t the mailbox/.test(e.message) ? new Error('The mailbox doesn’t let this app in. Check that both lines are from the same answer, and that ChatGPT used the text from step 1.') : e; await sleep((process.env.ACC_DEMO ? 0.05 : 3) * SEC); }
  saveSettings({ chatgptSite: { ...m, at: Date.now() } });
  connectSite();
  return { ok: true };
}
/** Empties the mailbox and forgets it. The Site stays until the user deletes it in ChatGPT. */
export function turnOffSite() {
  const m = settings().chatgptSite;
  stop?.abort(); stop = null;
  if (m?.token) ask(m, { empty: true }).catch(() => {});
  forgetEars(); saveSettings({ chatgptSite: null }); set('off');
}

/** For Settings. The text is the same until it's turned off, so a copy from yesterday still works. */
export function site() {
  let m = settings().chatgptSite;
  if (!m?.key) { m = { key: randomBytes(24).toString('base64url') }; saveSettings({ chatgptSite: m }); }
  const c = q("SELECT id, title, updated_at at FROM chats WHERE source = 'chatgpt-live' ORDER BY updated_at DESC LIMIT 1").get();
  return { ...now, last: c?.at || null, chat: c ? { id: c.id, title: c.title } : null, text: words(m.key), address: m.token ? m.url : null, renew: m.token && outdated() ? renewed(m.key) : null };
}
