// What stopped because a plan was used up goes on by itself once the limit has reset.
import fs from 'node:fs';
import { MEMBERS, PROVIDERS } from './config.mjs';
import { kvGet, kvSet, q } from './db.mjs';
import { emit } from './events.mjs';
import { AGAIN as KEY, limitsFor, mayRun, resetTime } from './limit-store.mjs';
import { checkProvider } from './limits.mjs';

const PACE = Number(process.env.ACC_PACE) || 1;
const MIN = 60_000;
/** Without a known time, it looks this often. */
const LOOK = 15 * MIN;
/** Some tools name only the minute of a reset, so a moment later is safe. */
const GRACE = 45_000 * PACE;
/** So often in a row it tries by itself without getting anywhere. A connection or a service that's gone for a while takes longer to come back, so it gets more tries, with longer and longer pauses: about five hours. */
const TRIES = 3, LONG = 8;
const triesFor = (out) => (Object.values(out).every((o) => o.busy) ? LONG : TRIES);

// ---- Was it the plan's limit, and until when? ----
/** The words of Claude Code, Codex, Antigravity and Grok Build when a plan is used up for now. */
const LIMIT = {
  claude: /You[’']ve (?:hit|reached) your|You[’']re out of (?:usage credits|extra usage)|(?:usage|hour|weekly|session|opus|sonnet) limit reached/i,
  chatgpt: /You[’']ve hit your usage limit/i,
  gemini: /You[’']ve reached your|quota (?:limit )?(?:reached|exhausted|exceeded|is used up)|exhausted your (?:quota|capacity)|out of quota|usage limit reached/i,
  grok: /(?:rate|credit) limit for your plan|(?:usage|weekly|monthly) limit\b|out of credits|spending cap|status 402/i,
};
/** Waiting doesn't help here: money, an account or an administrator does. Or it has nothing to do with the plan. */
const OTHER = /not your usage limit|spend(?:ing)? (?:limit|cap)|\$0|seat type|disabled|doesn[’']t include|requires usage credits|prepaid|(?:image|audio|speech|disk)[\w ]* quota/i;
/** Grok speaks of credits when a week is used up, too. Without a plan it really means money. */
const CREDITS = /credit|spending cap|status 402/i, hasPlan = () => limitsFor('grok').some((l) => l.key === 'grok');
const atLimit = (provider, text) => !!LIMIT[provider]?.test(text) && (provider === 'grok' ? !CREDITS.test(text) || hasPlan() : !OTHER.test(text));
/** It passes by itself soon. */
const PASSING = /can[’']t be reached|overloaded|stopped responding|at capacity|high (?:demand|load)|temporarily|too many requests|retry limit|network|offline|connect|timed? ?out/i;

/** Duet uses your Claude plan. */
const planOf = (p) => MEMBERS[p]?.planOf || p;

const UNIT = { d: 24 * 60 * MIN, h: 60 * MIN, m: MIN, s: 1000 };
/** "resets 5:40am (UTC)", "try again at Dec 27th, 2026 12:42 AM", "will reset after 2h15m", "Resets in 3 hours" */
export function timeIn(text, now = Date.now()) {
  const old = text.match(/limit reached\|(\d{10})\b/);
  if (old) return old[1] * 1000;
  const rest = text.match(/(?:resets?|try again|available again)(?: (?:at|in|after|on))? +(.+)/i)?.[1];
  if (!rest) return null;
  if (/^\d{4}-\d\d-\d\dT/.test(rest)) return Date.parse(rest.match(/^[\dT:.+-]+Z?/)[0].replace(/\.$/, '')) || null;
  const span = rest.match(/^(?:\d+(?:\.\d+)?\s*(?:d|days?|h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?)(?![a-z])[\s,]*(?:and\s+)?)+/i);
  if (span) return now + [...span[0].matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)].reduce((sum, [, n, u]) => sum + n * UNIT[u.toLowerCase()], 0);
  return resetTime(rest, now);
}

/** When a used-up plan is back, by the numbers the app has. null: there is something left. The limits of single models don't count. */
function usedUp(provider, now = Date.now()) {
  const out = limitsFor(planOf(provider)).filter((l) => !(l.resetsAt && l.resetsAt <= now) && l.left != null && l.left <= 0 && !l.key.startsWith('other:') && !l.label.includes(','));
  return out.length ? Math.max(...out.map((l) => l.resetsAt || now + LOOK)) : null;
}

/** null if the error has nothing to do with the plan's limit. Otherwise { at }, when it may go on. guess: nobody said when. */
export function limitStop(provider, errorText, now = Date.now()) {
  const text = String(errorText || '');
  provider = planOf(provider);
  if (!atLimit(provider, text)) return null;
  const said = timeIn(text, now), known = usedUp(provider, now);
  if (!said && !known && /out of (?:usage credits|extra usage)/i.test(text)) return null;
  // If the week is used up as well, the end of the 5 hours doesn't help.
  return said || known ? { at: Math.max(said || 0, known || 0, now + MIN) } : { at: now + LOOK, guess: true };
}
/** For something that was going on by itself: a short interruption is no reason to give up. */
export const passing = (errorText, now = Date.now()) => (PASSING.test(String(errorText || '')) ? { at: now + 5 * MIN, busy: true } : null);

// ---- What is waiting ----
// { kind, id, out: { provider: { at, guess, busy } }, tries, held, running, asked, data }. Saved, so it survives a restart.
const all = () => kvGet(KEY) || {};
const nameOf = (kind, id) => `${kind}:${id}`;
const get = (kind, id) => all()[nameOf(kind, id)] || null;
function put(item) { const list = all(); list[nameOf(item.kind, item.id)] = item; kvSet(KEY, list); }
function drop(kind, id) { const list = all(); if (!delete list[nameOf(kind, id)]) return; kvSet(KEY, list); }
// The app was closed while one of them was going on. It's still due.
{ const list = all(); if (Object.values(list).some((w) => w.running)) { for (const w of Object.values(list)) w.running = false; kvSet(KEY, list); } }
const tell = ({ kind, id }) => emit(kind === 'room' ? 'room' : 'chats', { id });
const dueAt = (item) => Math.min(...Object.values(item.out).map((o) => o.at));

/**
 * Puts something on the list. Give one provider with { at }, or several as `out`. data: whatever the runner needs to go on.
 * progress: it got somewhere since the last try. asked: the person asked for exactly this, so it runs with the switch off, too.
 */
export function later({ kind, id, provider, at, guess, out = { [provider]: { at, guess } }, data = null, progress = false, asked = false }) {
  const before = get(kind, id), tries = before?.running && !progress ? before.tries : 0;
  if (tries) for (const o of Object.values(out)) if (o.busy) o.at = Math.max(o.at, Date.now() + Math.min(5 * 2 ** tries, 60) * MIN);
  put({ kind, id, out, data, tries, held: tries >= triesFor(out), asked: asked || !!before?.asked, since: Date.now() });
  tell({ kind, id });
  for (const p of Object.keys(out)) refine(kind, id, p);
}
/** Asks for fresh numbers, so the page shows the plan as used up and the time is right. */
function refine(kind, id, p) {
  checkProvider(planOf(p), { full: false }).then(() => {
    const item = get(kind, id), reset = usedUp(p);
    if (!item || item.running || !item.out[p] || !reset || (reset <= item.out[p].at && !item.out[p].guess)) return;
    item.out[p] = { at: reset };
    put(item); tell(item);
  }).catch(() => {});
}
export function cancel(kind, id) { if (!get(kind, id)) return; drop(kind, id); tell({ kind, id }); }

/** For the pages: who is out and when it goes on. null if nothing waits. auto: it happens by itself. */
export function waitingFor(kind, id) {
  const item = get(kind, id);
  if (!item || item.running) return null;
  const at = dueAt(item), first = Object.values(item.out).find((o) => o.at === at);
  return { providers: Object.keys(MEMBERS).filter((p) => item.out[p]), at: first.guess ? null : at, busy: !!first.busy, held: !!item.held, auto: mayRun(item), step: item.data?.type || null, from: item.data?.from ?? null, turn: item.data?.turn ?? null };
}
export const waiting = () => Object.values(all());
/** After the switch was turned on or off. */
export const showAll = () => waiting().forEach(tell);

// ---- Going on ----
const runners = {};
/** fn(item, { self }) does the work and is finished when its promise is. If it stops at a limit again, it calls later(). */
export const whenDue = (kind, fn) => { runners[kind] = fn; };

/** out: who still has to wait and is left out this time. */
async function run(item, out, self) {
  put({ ...item, tries: self ? item.tries + 1 : 0, held: false, running: true });
  try { await runners[item.kind]({ ...item, out }, { self }); } catch (e) { console.error('Going on:', e); }
  // Still marked as running means that it didn't stop at a limit again.
  if (get(item.kind, item.id)?.running) { drop(item.kind, item.id); tell(item); }
}

/** “Continue now”. The person may know more than the numbers do, so nothing is checked first. */
export function goOn(kind, id) {
  const item = get(kind, id);
  if (!item || !runners[kind]) throw new Error('There’s nothing left to continue here.');
  if (!item.running) run(item, {}, false);
}

/** Asks the plans of one item again. Goes on if at least one of them has something left, otherwise sets a new time. */
async function tryOne({ kind, id }, now) {
  let item = get(kind, id);
  if (item.tries >= triesFor(item.out)) { put({ ...item, held: true }); return tell(item); }
  const due = Object.keys(item.out).filter((p) => item.out[p].at + GRACE <= now);
  const states = await Promise.all(due.map((p) => checkProvider(planOf(p), { full: false }).catch(() => ({ state: 'error' }))));
  item = get(kind, id); // “Don't continue” or a new message may have come in between
  if (!item || !mayRun(item)) return;
  const out = { ...item.out };
  due.forEach((p, i) => {
    const reset = usedUp(p, now);
    if (reset) out[p] = { at: Math.max(reset, now + MIN) };
    else if (states[i].state === 'error') out[p] = { at: now + 5 * MIN, busy: true };
    else delete out[p];
  });
  if (due.every((p) => out[p])) { put({ ...item, out }); return tell(item); }
  await run(item, out, true);
}

let looking = false;
/** Everything that's due, one after the other. After a start or after sleep, that is all that was missed. */
export async function look(now = Date.now()) {
  if (looking) return;
  looking = true;
  try {
    const due = waiting().filter((w) => runners[w.kind] && mayRun(w) && !w.running && dueAt(w) + GRACE <= now).sort((a, b) => dueAt(a) - dueAt(b));
    for (const w of due) if (get(w.kind, w.id)) await tryOne(w, now);
  } finally { looking = false; }
}
export function startAgain() { setInterval(() => look().catch((e) => console.error(e)), 5000 * PACE).unref(); }

// ---- Chats that were started somewhere else ----
const TAIL = 512 * 1024;
function lastLines(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd), buf = Buffer.alloc(Math.min(size, TAIL));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString('utf8').split('\n').reverse().flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch { return []; } finally { fs.closeSync(fd); }
}
/** The last thing in Claude Code's own file is the note that the limit was reached. */
function claudeStop(lines) {
  const d = lines.find((l) => (l.type === 'user' || l.type === 'assistant') && l.message && !l.isSidechain && !l.isMeta);
  if (d?.type !== 'assistant' || !d.isApiErrorMessage || d.error !== 'rate_limit') return null;
  const text = (d.message.content || []).map((c) => c.text || '').join(' '), ts = Date.parse(d.timestamp) || Date.now();
  if (OTHER.test(text) || (d.apiError !== 'usage_limit_reached' && !LIMIT.claude.test(text))) return null;
  const s = d.apiErrorParams?.rate_limit_info?.resetsAt || d.quotaLimits?.resetsAt;
  return { at: s ? s * 1000 : timeIn(text, ts) };
}
/** Codex notes at the end of a turn why it ended, and just before that how full the plan was. */
function codexStop(lines) {
  const i = lines.findIndex((l) => l.type === 'event_msg' && /^(?:task|turn)_(?:started|complete|aborted)$/.test(l.payload?.type)), p = lines[i]?.payload;
  if (p?.error?.codex_error_info !== 'usage_limit_exceeded') return null;
  const w = lines.slice(i, i + 40).find((l) => l.payload?.type === 'token_count' && l.payload.rate_limits)?.payload.rate_limits;
  const full = [w?.primary, w?.secondary].filter((x) => x?.used_percent >= 100 && x.resets_at).map((x) => x.resets_at * 1000);
  return { at: full.length ? Math.max(...full) : timeIn(p.error.message || '', Date.parse(lines[i].timestamp) || Date.now()) };
}
/** Grok notes at the end of a turn why it ended. */
function grokStop(lines) {
  const d = lines.find((l) => /^(user_message_chunk|turn_completed)$/.test(l.params?.update?.sessionUpdate)), u = d?.params.update, text = [u?.error?.message, u?.error?.data?.message ?? u?.error?.data].filter((x) => typeof x === 'string').join(' ');
  return u?.sessionUpdate === 'turn_completed' && (u.stop_reason === 'rate_limit' || atLimit('grok', text)) ? { at: timeIn(text, d.params._meta?.agentTimestampMs || Date.now()) } : null;
}
const noted = (end) => q('SELECT path, state FROM files WHERE substr(path, -length(?)) = ?').get(end, end);
/** { provider, at } if a chat of Claude Code, Codex or Grok Build stopped at a limit and nobody went on with it since. at is null if the tool didn't say when. */
export function stoppedAtLimit(source, nativeId) {
  // The new Grok keeps no such note. The app asked for the plan when it saw the turn fail.
  const hosted = source === 'grok' && noted(`/${nativeId}/meta.json`);
  if (hosted) { const { stop } = JSON.parse(hosted.state || '{}'); return stop?.at ? { provider: 'grok', name: PROVIDERS.grok.name, at: stop.at } : null; }
  const how = { 'claude-code': [claudeStop, 'claude'], codex: [codexStop, 'chatgpt'], grok: [grokStop, 'grok'] }[source], name = source === 'grok' ? `/${nativeId}/updates.jsonl` : `${nativeId}.jsonl`;
  const file = how && noted(name)?.path;
  if (!file || !fs.existsSync(file)) return null;
  const stop = how[0](lastLines(file));
  return stop && { provider: how[1], name: PROVIDERS[how[1]].name, ...stop };
}
