// Talks to the local server and keeps every open view up to date.
import { useCallback, useEffect, useRef, useState } from '/lib/preact.js';

export async function call(path, body, opts = {}) {
  let r;
  try {
    r = await fetch(`/api/${path}`, body === undefined && !opts.raw ? {} : { method: 'POST', headers: { 'x-command-center': '1', ...(opts.raw ? {} : { 'content-type': 'application/json' }), ...opts.headers }, body: opts.raw ?? JSON.stringify(body) });
  } catch { throw new Error('AI Command Center isn’t running. Open the app again.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
  return d;
}

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = (e) => { for (const fn of listeners) fn(e); };
let source, wasOpen = false, away = null;
/** One stream from the server brings every change. A page nobody can see lets go of it after a while and catches up when you come back. */
export function connect(kind = 'main') {
  const open = () => {
    source?.close();
    source = new EventSource(`/api/events?view=${kind}`);
    source.onopen = () => { tell({ type: 'online' }); if (wasOpen) tell({ type: 'refresh' }); wasOpen = true; };
    source.onerror = () => tell({ type: 'offline' });
    source.onmessage = (m) => tell(JSON.parse(m.data));
  };
  open();
  if (kind === 'main') document.addEventListener('visibilitychange', () => {
    clearTimeout(away);
    if (document.hidden) away = setTimeout(() => { source?.close(); source = null; }, 20_000);
    else if (!source) open();
  });
}

const cache = new Map();
/** Forgets what the pages were built from, so they ask again. What the whole app uses stays until its next answer. */
export const dropAnswers = () => { for (const k of cache.keys()) if (k !== 'state' && k !== 'live') cache.delete(k); };
export const refresh = () => tell({ type: 'refresh' });
/** Loads a path, remembers the answer, and loads it again when one of the topics changes on the server. every: also ask again after so many ms. */
export function useApi(path, topics = [], { every } = {}) {
  const [, redraw] = useState(0);
  const [error, setError] = useState(null);
  const now = useRef(path);
  now.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try { const d = await call(path); if (path === 'state') inUse(d); cache.set(path, d); if (now.current === path) { setError(null); redraw((n) => n + 1); } }
    catch (e) { if (now.current === path) setError(e.message); }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    setError(null);
    load();
    let timer;
    const off = on((e) => {
      if (e.type !== 'refresh' && !topics.some((t) => (typeof t === 'function' ? t(e) : t === e.type))) return;
      timer ??= setTimeout(() => { timer = null; load(); }, 120);
    });
    const beat = every && setInterval(() => { if (!document.hidden) load(); }, every);
    return () => { off(); clearTimeout(timer); clearInterval(beat); };
  }, [path]);
  const data = path ? cache.get(path) : undefined;
  return { data, error, loading: !!path && !data && !error, reload: load };
}

// ---- This computer: memory and network ----
const KEEP = 150;
let machine = { now: null, history: [], name: 'This Mac' }, started = false;
const point = (n) => ({ at: n.at, used: n.memory ? n.memory.used / n.memory.total : null, pressure: n.memory?.pressure ?? null, level: n.memory?.level ?? null, down: n.network?.down ?? null, up: n.network?.up ?? null });
/** The newest reading and the last few minutes. Every reading arrives by itself. */
export function useSystem() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const fill = () => call('system').then((d) => { machine = d; tell({ type: 'system-ready' }); }, () => {});
    if (!started) {
      started = true;
      on((e) => {
        if (e.type === 'system' && e.now && e.now.at !== machine.now?.at) machine = { ...machine, now: e.now, history: [...machine.history, point(e.now)].slice(-KEEP) };
        if (e.type === 'refresh') fill();
      });
      fill();
    }
    return on((e) => { if (e.type === 'system' || e.type === 'system-ready') redraw((n) => n + 1); });
  }, []);
  return machine;
}
export const LEVEL = { normal: 'normal', warning: 'high', critical: 'critical' };
/** Memory is counted in GB of 1,024 MB and speed in MB of 1,000 KB, as in Activity Monitor. */
export const gb = (n) => (n == null ? '–' : (n / 2 ** 30).toFixed(1));
export const speed = (n) => (n == null ? '–' : n < 999_500 ? `${Math.round(n / 1000)} KB/s` : `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)} MB/s`);

/** The AIs whose websites can send their chats here. */
export const SITES = ['claude', 'chatgpt', 'gemini', 'grok'];
/** The AIs in use here. The first three are always there. Others come in once their tool is installed or one of their chats is here. Every page sees the change, because they all read this one name. */
export let AIS = (localStorage.ais || 'claude,chatgpt,gemini').split(',');
function inUse({ providers }) { AIS = Object.keys(providers).filter((a) => providers[a].here); localStorage.ais = AIS.join(); }
/** What an AI may do in a folder. */
export const MAY = { read: 'Only read', edit: 'Edit files', run: 'Edit files and run commands', all: 'Everything, without asking' };
export const NAME = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', duet: 'Duet' };
/** Whose picture a chat shows. Duet's chats run on your Claude account, but Duet is who you talked to. */
export const faceOf = (c) => (c?.source?.startsWith('duet-') ? 'duet' : c?.provider);
/** Those without a plan and a ring of their own, and what the server knows about any of them. */
export const GUESTS = ['duet'];
/** For the model menu. Duet isn't in it, because it picks its model itself. */
export const whose = (seats) => seats.filter((s) => s.provider !== 'duet').map((s) => ({ ai: s.provider, picked: s }));
/** Of the seats of a group, those that can write the final answer and change files. Duet only talks. */
export const able = (seats) => { const all = seats.filter((s) => s.provider !== 'duet'); return all.length ? all : seats; };
export const aiOf = (state, a) => state?.providers[a] || state?.guests[a];
export const SITE = { claude: 'https://claude.ai', chatgpt: 'https://chatgpt.com', gemini: 'https://gemini.google.com', grok: 'https://grok.com' };
export const SOURCE = { 'claude-code': 'Claude Code', 'claude-cloud': 'Claude Code in the cloud', cowork: 'Claude Cowork', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok Build', 'chatgpt-export': 'ChatGPT', 'claude-export': 'Claude', 'gemini-export': 'Gemini', 'grok-export': 'Grok', 'claude-live': 'Claude', 'chatgpt-live': 'ChatGPT', 'gemini-live': 'Gemini', 'grok-live': 'Grok', 'duet-live': 'Claude Duet', app: 'AI Command Center' };

// ---- Words for numbers and times ----
export const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
export const clock = (t) => time.format(t);
export const dayTitle = (t) => longDay.format(t);
const days = (t) => { const a = new Date(t), b = new Date(); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0); return Math.round((a - b) / 86_400_000); };
/** "6:10 PM", "Tomorrow, 9:00 AM", "Sun, 9:00 AM", "Jan 4" */
export const when = (t) => { const d = days(t); return d === 0 ? clock(t) : d === 1 ? `tomorrow, ${clock(t)}` : d > 1 && d < 7 ? `${weekday.format(t)}, ${clock(t)}` : date.format(t); };
/** The same when the day is enough: "6:10 PM", "tomorrow", "Sunday", "Jan 4" */
const longWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
export const onDay = (t) => { const d = days(t); return d === 0 ? clock(t) : d === 1 ? 'tomorrow' : d > 1 && d < 7 ? longWeekday.format(t) : date.format(t); };
export const ago = (t) => {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60_000), d = -days(t);
  return m < 1 ? 'now' : m < 60 ? `${m} min` : d === 0 ? clock(t) : d === 1 ? 'Yesterday' : d < 7 ? weekday.format(t) : date.format(t);
};
export const stamp = (t) => { const d = -days(t); return `${d === 0 ? 'Today' : d === 1 ? 'Yesterday' : d < 7 ? weekday.format(t) : date.format(t)}, ${clock(t)}`; };
export const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "just now", "4 min ago", "at 5:55 PM", "yesterday", "on Mon" */
export const since = (t) => { const a = ago(t), d = -days(t); return !t ? 'not yet' : a === 'now' ? 'just now' : a.endsWith(' min') ? `${a} ago` : d === 0 ? `at ${a}` : d === 1 ? 'yesterday' : `on ${a}`; };
/** A worktree that Claude Code made belongs to its project. */
export const folder = (p) => (p || '').replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '').split(/[\\/]/).filter(Boolean).pop() || '';

/** Where a chat is at home, in a word: its folder, its project on the website, or its repository. */
export const home = (c) => folder(c.cwd) || c.project || c.repo?.split('/').pop() || '';

/** A project in a few words: its chats, and what GitHub, Cloudflare and Git say about it. */
export function facts(p) {
  const n = p.now || {}, out = p.chats ? [plural(p.chats, 'chat')] : [];
  if (p.unnamed && p.hint) out.push(`last “${p.hint}”`);
  if (n.run === 'failure' || n.run === 'timed_out') out.push('build failed'); else if (n.run === 'in_progress' || n.run === 'queued') out.push('building');
  if (n.site?.state === 'failure') out.push('deployment failed'); else if (n.site?.state === 'active') out.push('deploying');
  if (n.pulls) out.push(plural(n.pulls, 'pull request'));
  if (n.changed) out.push(`${plural(n.changed, 'file')} changed`);
  if (n.ahead) out.push(`${n.ahead} to push`);
  if (!out.length) return p.about || [p.path && folder(p.path), p.repo && 'GitHub', p.cloudflare && 'Cloudflare'].filter(Boolean).join(', ') || 'No known chats';
  return out.slice(0, 3).join(', ').replace(/^./, (c) => c.toUpperCase());
}
/** The two readings that matter for a plan: the short window and the week. */
export function windows(limits = []) {
  const now = limits.filter((l) => !l.expired && l.left != null);
  return { short: now.find((l) => /hour|minute|daily/i.test(l.label)) || null, long: now.find((l) => /week|month/i.test(l.label)) || null };
}
/** "around 3:10 PM", "tomorrow around 9:00 AM", "on Sunday" */
const roughly = (t) => { const d = days(t), at = clock(Math.round(t / 600_000) * 600_000); return d === 0 ? `around ${at}` : d === 1 ? `tomorrow around ${at}` : `on ${longWeekday.format(t)}`; };
/** For a limit that won't last until its reset if it goes on like this. */
export const pace = (l) => (l?.runsOutAt > Date.now() && l.left > 0 ? `At this pace it runs out ${roughly(l.runsOutAt)}` : null);
/** Of a plan's two limits, the one that ends first at this pace. */
export const ending = (l) => [l?.short, l?.long].filter(pace).sort((x, y) => x.runsOutAt - y.runsOutAt)[0] || null;
/** The plan with the most left, if it's worth changing over to. Of its two limits the lower one counts. */
export function roomiest(limits, not) {
  const least = (l) => Math.min(...[l.short, l.long].filter(Boolean).map((w) => w.left));
  const [ai, left] = Object.entries(limits).filter(([a, l]) => a !== not && l.now).map(([a, l]) => [a, least(l)]).sort((x, y) => y[1] - x[1])[0] || [];
  return left >= 30 ? { ai, left } : null;
}
export const windowTitle = (label = '') => (/hour|minute|daily/i.test(label) ? label.match(/[\w-]*(hour|minute)|daily/i)[0] : /week/i.test(label) ? 'Weekly' : label);

export const desktop = window.desktop || null;
export const go = (to) => { location.hash = to; };
