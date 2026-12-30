// Tells you on the Mac what you would otherwise only see by looking: an AI has answered or asks something, a group is done, a limit runs low or is
// back, a build failed on GitHub. The Mac app shows it (System.swift). In your quiet hours, and while you’re busy, nothing comes, and afterwards one summary.
import { MEMBERS, PROVIDERS, settings } from './config.mjs';
import { kvGet, kvSet, q } from './db.mjs';
import { emit, listen } from './events.mjs';
import { limitsFor } from './limit-store.mjs';
import { github, githubNow, repos } from './places.mjs';
import { asking, getChat, inView, listChats, nudged } from './store.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000;
const clip = (s, n) => { s = String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
const nameOf = (c) => (c.source.startsWith('duet-') ? 'Duet' : MEMBERS[c.provider].name);
const chatLink = (id) => `#/chats/${encodeURIComponent(id)}`;

// ---- Quiet hours ----
const minutes = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
/** { days: [0-6], from: '18:00', to: '21:30' }, in this computer's time. One that ends before it starts goes on until the next day. */
export function quietNow(list = settings().notify.quiet, now = new Date()) {
  const day = now.getDay(), at = now.getHours() * 60 + now.getMinutes();
  return list.some((r) => {
    const from = minutes(r.from), to = minutes(r.to);
    if (from < to) return r.days.includes(day) && at >= from && at < to;
    return (r.days.includes(day) && at >= from) || (r.days.includes((day + 6) % 7) && at < to);
  });
}
/** The Mac app says until when something in your calendar goes on, and never what it is. After that time it's over, even if the app is gone by then. */
let busy = 0;
export const busyUntil = (at) => { busy = at || 0; };
const hushed = (now = new Date()) => +now < busy || quietNow(settings().notify.quiet, now);
/** What came while it was quiet: how many of each kind. Kept, so a restart loses nothing. */
const HELD = 'notices:held';
const WORDS = { replies: ['new reply', 'new replies'], questions: ['question for you', 'questions for you'], groups: ['group is done', 'groups are done'], limits: ['change to a limit', 'changes to your limits'], github: ['failed build', 'failed builds'], tasks: ['scheduled task', 'scheduled tasks'], queue: ['finished queue', 'finished queues'] };
function afterQuiet() {
  const held = kvGet(HELD);
  if (!held || hushed()) return;
  kvSet(HELD, null);
  const parts = Object.entries(held).map(([k, n]) => `${n} ${WORDS[k][n === 1 ? 0 : 1]}`);
  if (parts.length) emit('notice', { id: 'quiet', title: 'While it was quiet', body: parts.join(', '), to: '#/home/today' });
}
/** kind: which switch in Settings it belongs to. count: as what it counts in the summary after quiet hours. */
export function notify(kind, n, count = kind) {
  const s = settings().notify;
  if (!s.on || !s[kind]) return;
  if (hushed()) { const held = kvGet(HELD) || {}; held[count] = (held[count] || 0) + 1; kvSet(HELD, held); return; }
  emit('notice', n);
}
let last = null; // how the Mac took the last one
/** why: null if it was shown, or macOS's reason. Settings says it, because a notice that doesn't come can't. */
export const shown = (why) => { last = { at: Date.now(), why: why ? String(why).slice(0, 200) : null }; emit('settings'); };
export const lastShown = () => last;
/** What was said is only shown if you want that: notices also appear on a locked screen. */
const said = (title, line, text) => (settings().notify.text ? { title, subtitle: line, body: clip(text, 220) } : { title: line, body: '' });

// ---- Chats and groups ----
const known = new Map(); // chat → how it was when it last came up here
const ready = (c) => `${c.messages}:${c.lastText}`;
const unread = () => listChats({ status: 'waiting', limit: 300 }).chats.filter((c) => c.unread);
/** Only what has just happened counts. Old chats that are fetched or imported now are no news. */
function lookAtChats() {
  const now = Date.now(), seen = new Set(inView());
  for (const c of unread()) {
    const mark = ready(c);
    if (known.get(c.id) === mark) continue;
    known.set(c.id, mark);
    if (now - (c.updatedAt || 0) > 10 * MIN || seen.has(c.id) || asking.has(c.id) || nudged.has(c.id)) continue;
    notify('replies', { id: `chat:${c.id}`, ...said(c.title, `${nameOf(c)} answered`, c.lastText), to: chatLink(c.id) });
  }
}
const VERBS = { run: 'run a command', change: 'change a file', read: 'read a file', use: 'use a tool' };
const asked = new Set();
function lookAtAsk({ id, turn }) {
  const a = turn?.ask, key = a && `${id}:${a.id}`;
  if (!a || asked.has(key)) return;
  asked.add(key);
  const c = getChat(id, { limit: 1 })?.chat;
  if (c) notify('questions', { id: `ask:${id}`, ...said(c.title, `${nameOf(c)} wants to ${VERBS[a.verb] || 'go on'}`, a.what), to: chatLink(id), ...(settings().notify.text && clip(a.what, 220) === a.what && { ask: a.id }) });
}
/** rooms.mjs calls this when a group has stopped working. */
export function groupDone(room, stopped) {
  const last = room?.messages.findLast((m) => m.author !== 'you' && m.text);
  if (!last || stopped || Date.now() - last.finishedAt > 10 * MIN) return;
  if (q("SELECT 1 FROM queue WHERE room = ? AND state IN ('running', 'limit')").get(room.id)) return; // the queue tells you once, at its end
  notify('replies', { id: `group:${room.id}`, ...said(room.title, room.mode === 'compare' ? 'All answers are there' : last.kind === 'final' ? 'Your group has its answer' : `${MEMBERS[last.author].name} answered${room.seats.length > 1 ? ' in your group' : ''}`, last.text), to: `#/groups/${room.id}` }, 'groups');
}

// ---- Limits ----
const LOW = 10, LOWS = 'notices:low';
const window_ = (l) => (/^weekly$/i.test(l.label) ? 'weekly limit' : l.label.includes(',') ? `limit for ${l.label.split(',')[0]}` : `${l.label.toLowerCase()} limit`);
const time = (at) => new Intl.DateTimeFormat(undefined, new Date(at).toDateString() === new Date().toDateString() ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(at);
function lookAtLimits() {
  const lows = kvGet(LOWS) || {}, now = Date.now();
  let changed = false;
  for (const p of Object.keys(PROVIDERS)) for (const l of limitsFor(p)) {
    if (l.key.startsWith('other:') || l.expired || l.left == null || !l.resetsAt || l.left > LOW) continue;
    const key = `${p}|${l.key}`, was = lows[key];
    if (was && Math.abs(was.at - l.resetsAt) < 10 * MIN) continue;
    lows[key] = { at: l.resetsAt, name: `${PROVIDERS[p].name}’s ${window_(l)}`, p }; changed = true;
    notify('limits', { id: `limit:${key}`, title: l.left ? `${lows[key].name} is almost used up` : `${lows[key].name} is used up`, body: `${l.left}% left. It resets ${time(l.resetsAt)}.`, to: `#/usage/${p}` });
  }
  for (const [key, w] of Object.entries(lows)) if (w.at <= now) {
    delete lows[key]; changed = true;
    // After a long sleep that's no news anymore.
    if (now - w.at < 60 * MIN) notify('limits', { id: `limit:${key}`, title: `${w.name} has reset`, body: `You can go on with ${PROVIDERS[w.p].name}.`, to: `#/usage/${w.p}` });
  }
  if (changed) kvSet(LOWS, lows);
}

// ---- Builds on GitHub ----
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']), RUNS = 'notices:runs', BAD = 'notices:failed';
export const failedBuilds = () => kvGet(BAD) || [];
/** Looks at the repositories that had a push within the last two days. An answer that hasn't changed costs nothing. */
export async function lookAtBuilds(now = Date.now()) {
  if (!settings().notify.on || !settings().notify.github || !githubNow().connected) return;
  const known = kvGet(RUNS), next = { ...known }, news = [];
  const recent = (await repos()).filter((r) => r.pushedAt > now - 48 * 60 * MIN).slice(0, 25);
  for (const r of recent) {
    const list = await github(`/repos/${r.name}/actions/runs?per_page=10`).then((a) => a.workflow_runs || [], () => []);
    for (const w of list) {
      if (w.status !== 'completed') continue;
      const id = `${w.id}.${w.run_attempt || 1}`;
      if (next[id]) continue;
      next[id] = now;
      // The first look only learns what's there.
      if (known && FAILED.has(w.conclusion) && now - Date.parse(w.updated_at) < 60 * MIN) news.push([r, w]);
    }
  }
  for (const [id, at] of Object.entries(next)) if (now - at > 7 * 24 * 60 * MIN) delete next[id];
  kvSet(RUNS, next);
  if (news.length) kvSet(BAD, [...news.map(([r, w]) => ({ repo: r.name, name: w.name, title: w.display_title || w.head_branch, url: w.html_url, at: Date.parse(w.updated_at) })), ...failedBuilds()].slice(0, 30));
  for (const [r, w] of news) notify('github', { id: `run:${w.id}`, title: `“${w.name}” failed`, subtitle: r.name, body: clip(w.display_title || w.head_branch, 160), url: w.html_url });
}

/** One notice a day, at the time you chose. today.mjs says what's in it. */
let summary = null;
export const summedUp = (fn) => { summary = fn; };
function daily(now = new Date()) {
  const { on, daily: at } = settings().notify, day = now.toDateString();
  if (!on || !at || !summary || kvGet('notices:daily') === day) return;
  const late = now.getHours() * 60 + now.getMinutes() - minutes(at);
  if (late < 0 || late > 180 || hushed(now)) return;
  kvSet('notices:daily', day);
  emit('notice', { id: 'daily', title: 'Since yesterday', body: summary(), to: '#/home/today' });
}

/** One notice a week, like 'sun 18:00'. week.mjs says what's in it. */
let review = null;
export const weekSummed = (fn) => { review = fn; };
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function weekly(now = new Date()) {
  const { on, weekly: at, text } = settings().notify, [day, time] = String(at || '').split(' ');
  if (!on || !time || !review || now.getDay() !== WEEKDAYS.indexOf(day) || kvGet('notices:weekly') === now.toDateString()) return;
  const late = now.getHours() * 60 + now.getMinutes() - minutes(time);
  if (late < 0 || late > 180 || hushed(now)) return;
  kvSet('notices:weekly', now.toDateString());
  emit('notice', { id: 'weekly', title: 'Your week', body: review(+now, text), to: '#/usage/week' });
}

/** Once each: what's there at the start is no news. */
export function startNotices() {
  for (const c of unread()) known.set(c.id, ready(c));
  let soon = null;
  listen((type, d) => {
    if (type === 'chats') soon ??= setTimeout(() => { soon = null; lookAtChats(); }, 1200 * PACE).unref();
    if (type === 'chat-delta') lookAtAsk(d);
    if (type === 'limits') lookAtLimits();
  });
  const every = (ms, fn) => setInterval(() => { try { fn()?.catch?.((e) => console.error(e)); } catch (e) { console.error(e); } }, ms * PACE).unref();
  every(20_000, () => { afterQuiet(); lookAtLimits(); daily(); weekly(); });
  every(3 * MIN, () => lookAtBuilds().catch(() => {}));
  setTimeout(() => lookAtBuilds().catch(() => {}), 15_000 * PACE).unref();
}

