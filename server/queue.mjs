// The queue: work you line up, done one after the other, if you like only at certain hours. Each one is a group chat of its own, or a chat with one AI.
// What stops at a limit goes on after the reset, or right away with another AI if the choice was left to the app, and the next one doesn't wait for it. The same goes for an AI that can't be reached for a while.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { spotOf } from './access.mjs';
import { cancel, waitingFor } from './again.mjs';
import { about, withFiles } from './attach.mjs';
import { kvGet, kvSet, q, tx } from './db.mjs';
import { emit, listen } from './events.mjs';
import { NOBODY, freshen, most, seated, waitFor } from './most.mjs';
import { notify } from './notices.mjs';
import { checkSetup, createRoom, handOn, outcome, resume, stop as stopRoom, titleOf } from './rooms.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000, HOUR = 60 * MIN;
const PLAN = 'queue:plan', TOLD = 'queue:told', TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const OVER = ['done', 'failed', 'stopped'];
/** What the app was closed in the middle of. It's started again once. */
const cutOff = new Set(q("SELECT id FROM queue WHERE state = 'running'").all().map((r) => r.id));

// ---- When it works ----
/** from, to: '' means at any time. now: you said “Start now”, so the hours don't count until everything is done. */
const plan = () => ({ paused: false, from: '', to: '', now: false, ...kvGet(PLAN) });
export function setPlan({ paused, from, to } = {}) {
  const was = plan(), next = { ...was, now: false };
  if (paused !== undefined) next.paused = paused === true;
  if (from !== undefined || to !== undefined) {
    Object.assign(next, { from: from ?? was.from, to: to ?? was.to });
    if (next.from || next.to) {
      if (!TIME.test(next.from) || !TIME.test(next.to)) throw new Error('Enter a start and an end time.');
      if (next.from === next.to) throw new Error('The end has to be at another time than the start.');
    }
  }
  kvSet(PLAN, next);
  changed();
}
/** The moment from which it may start something: `now` within its hours, otherwise the next time they begin. One that ends before it starts goes on until the next day. */
export function opensAt({ from, to }, now = Date.now()) {
  if (!from) return now;
  const d = new Date(now), at = d.getHours() * 60 + d.getMinutes(), [a, b] = [from, to].map((t) => t.split(':').reduce((h, m) => h * 60 + +m, 0));
  if (a < b ? at >= a && at < b : at >= a || at < b) return now;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (at < a ? 0 : 1), Math.floor(a / 60), a % 60).getTime();
}
/** You start it yourself, also outside of its hours. */
export function startNow() {
  if (!waiting().length) throw new Error('Nothing is waiting in the queue.');
  kvSet(PLAN, { ...plan(), paused: false, now: true });
  changed();
}

// ---- What's in it ----
const waiting = () => q("SELECT * FROM queue WHERE state = 'waiting' ORDER BY n, created_at").all();
const running = () => !!q("SELECT 1 FROM queue WHERE state = 'running'").get();
const waits = (r) => (r.state === 'limit' && r.room ? waitingFor('room', r.room) : null);
const view = (r) => ({
  id: r.id, title: r.title, text: r.text, setup: JSON.parse(r.setup), state: r.state, provider: r.provider, room: r.room && q('SELECT 1 FROM rooms WHERE id = ?').get(r.room) ? r.room : null, error: r.error,
  startedAt: r.started_at, finishedAt: r.finished_at, at: waits(r)?.at || null, busy: !!waits(r)?.busy, files: JSON.parse(r.files).map(about),
});
const one = (id) => { const r = q('SELECT * FROM queue WHERE id = ?').get(String(id)); if (!r) throw new Error('This isn’t in the queue any more.'); return r; };
function set(id, patch) { const keys = Object.keys(patch); q(`UPDATE queue SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id); emit('queue'); }
const end = (r, state, error = null) => set(r.id, { state, error, finished_at: Date.now() });
const changed = () => { emit('queue'); poke(); };

/** Folders that are the same, or lie in each other. */
const clash = (a, b) => { const spots = (list) => (list || []).map(spotOf), inside = (x, y) => x === y || x.startsWith(y + path.sep); return spots(a).some((x) => spots(b).some((y) => inside(x, y) || inside(y, x))); };
/** What stopped at a limit and goes on by itself, with the folders it's in the middle of. */
const stuck = () => q("SELECT * FROM queue WHERE state = 'limit'").all().map((r) => ({ places: JSON.parse(r.setup).places, wait: waits(r) })).filter((s) => s.wait?.auto);
/** Who can't be reached or has run out, as others in the queue have found out: AI → until when. Nobody else has to try that again. */
function away(now) {
  const until = new Map(), add = (p, at) => { if (at > now) until.set(p, Math.max(until.get(p) || 0, at)); };
  for (const r of q("SELECT * FROM queue WHERE state IN ('running', 'limit')").all()) {
    for (const [p, at] of Object.entries(JSON.parse(r.tried || '{}'))) add(p, at);
    const w = waits(r);
    if (w?.busy && w.auto && w.at) for (const p of w.providers) add(p, w.at + MIN); // whoever stopped there goes first
  }
  return until;
}
/** null if this one can start now. Otherwise { at }: when, as far as anyone knows. */
function held(r, half, out) {
  const setup = JSON.parse(r.setup), inWay = half.find((s) => clash(s.places, setup.places));
  if (inWay) return { at: inWay.wait.at };
  const low = waitFor(setup);
  if (low || !out.size) return low;
  if (setup.pick === 'most') return most({ not: [...out.keys()] }) ? null : { at: Math.min(...out.values()) };
  const gone = (setup.seats || []).filter((s) => out.has(s?.provider)).map((s) => out.get(s.provider));
  return gone.length ? { at: Math.max(...gone) } : null;
}
function standing(now = Date.now()) {
  const count = Object.fromEntries(q('SELECT state, COUNT(*) n FROM queue GROUP BY state').all().map((r) => [r.state, r.n]));
  if (!Object.keys(count).length) return { state: 'empty', at: null };
  if (count.running) return { state: 'working', at: null };
  if (!count.waiting && !count.limit) return { state: 'done', at: null };
  const p = plan(), half = stuck(), out = away(now), ats = half.map((s) => s.wait.at), busy_ = half.some((s) => s.wait.busy);
  if (count.waiting) {
    if (p.paused) return { state: 'paused', at: null };
    const open = p.now ? now : opensAt(p, now);
    if (open > now) return { state: 'early', at: open };
    for (const r of waiting()) { const h = held(r, half, out); if (!h || h.unsure) return { state: 'working', at: null }; ats.push(h.at); }
  }
  const known = ats.filter(Boolean);
  return { state: 'limit', at: known.length ? Math.min(...known) : null, busy: busy_ };
}
/** What runs, then what waits for a limit, then what's next in its order, then what's over, with the newest first. */
export function queueNow() {
  const { paused, from, to, now } = plan(), rank = { running: 0, limit: 1, waiting: 2 };
  const items = q('SELECT * FROM queue').all().sort((a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3) || (rank[a.state] === undefined ? b.finished_at - a.finished_at : a.n - b.n) || a.created_at - b.created_at);
  return { plan: { paused, from, to, now }, ...standing(), items: items.map(view) };
}
/** Something is being worked on, or will be within a minute. An update waits for that. */
export function busy(now = Date.now()) { const s = standing(now); return s.state === 'working' || (!!s.at && s.at - now < MIN); }
/** What the Mac stays awake for: “now” while there's work, “soon” if it goes on within the next hours. For that one it has to be plugged in. */
export function awake(now = Date.now()) { if (busy(now)) return 'now'; const { at } = standing(now); return at && at - now < 12 * 60 * MIN ? 'soon' : null; }
/** For “Since yesterday”. */
export function finishedSince(from) {
  const items = q("SELECT title, room, state FROM queue WHERE finished_at >= ? AND state != 'stopped' ORDER BY finished_at DESC").all(from).map((r) => ({ ...r }));
  return { done: items.filter((r) => r.state === 'done').length, failed: items.filter((r) => r.state === 'failed').length, items };
}

// ---- Changing it ----
const filesOf = (files) => (Array.isArray(files) ? files : []).slice(0, 20).map((f) => String(f?.path || f));
function wording(text, files) {
  const t = String(text || '').trim();
  if (!t && !files.length) throw new Error('Describe the work first.');
  withFiles(t, files); // says so if one of them is no longer there
  return t || 'Have a look at this.';
}
const edge = (first) => { const r = q(`SELECT ${first ? 'MIN' : 'MAX'}(n) n FROM queue WHERE state = 'waiting'`).get(); return first ? (r.n ?? 1) - 1 : Math.max(r.n ?? 0, 0) + 1; };
/** saved, chain: the saved task it comes from, and those that ran before it. */
export function add({ text, title, files, first, saved, chain, ...given }) {
  const setup = checkSetup(given), list = filesOf(files), t = wording(text, list), id = randomUUID();
  q("INSERT INTO queue (id, n, title, text, setup, files, state, saved, chain, created_at) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)").run(id, edge(first === true), String(title || '').trim().slice(0, 120) || titleOf(t), t, JSON.stringify(setup), JSON.stringify(list), saved || null, chain ? JSON.stringify(chain) : null, Date.now());
  changed();
  return id;
}
export function edit({ id, text, title, files, ...given }) {
  const r = one(id);
  if (r.state !== 'waiting') throw new Error('It has already started, so it can’t be changed any more.');
  const list = files === undefined ? JSON.parse(r.files) : filesOf(files), t = wording(text === undefined ? r.text : text, list), other = Object.entries(given).filter(([, v]) => v !== undefined);
  // Seats of its own replace “the AI with the most left”, and the other way round.
  const setup = other.length ? checkSetup({ ...JSON.parse(r.setup), ...(given.seats && { pick: undefined }), ...Object.fromEntries(other) }) : JSON.parse(r.setup);
  const own = r.title !== titleOf(r.text);
  set(r.id, { text: t, files: JSON.stringify(list), setup: JSON.stringify(setup), title: (title === undefined ? own && r.title : String(title || '').trim().slice(0, 120)) || titleOf(t) });
  poke();
}
/** to: its new place among those that wait. 0 is next. */
export function move(id, to) {
  const r = one(id), list = waiting().filter((x) => x.id !== r.id);
  if (r.state !== 'waiting') throw new Error('Only what hasn’t started can be moved.');
  if (!Number.isInteger(to)) throw new Error('Say where it goes in the queue.');
  list.splice(Math.max(0, to), 0, r);
  tx(() => list.forEach((x, i) => q('UPDATE queue SET n = ? WHERE id = ?').run(i + 1, x.id)));
  changed();
}
/** Ends the work on it. The group stays, with what was written so far. */
export function stop(id) {
  const r = one(id);
  if (OVER.includes(r.state) || r.state === 'waiting') throw new Error('It isn’t running.');
  halt(r);
}
function halt(r) { stopRoom(r.room); cancel('room', r.room); end(r, 'stopped'); poke(); }
/** Takes it out and gives it back, so that it can be put back with restore(). */
export function remove(id) {
  if (['running', 'limit'].includes(one(id).state)) halt(one(id));
  const r = one(id);
  q('DELETE FROM queue WHERE id = ?').run(r.id);
  changed();
  return whole(r);
}
const whole = (r) => ({ ...view(r), files: JSON.parse(r.files), n: r.n, saved: r.saved, chain: r.chain && JSON.parse(r.chain), createdAt: r.created_at });
export function restore(item) {
  if (typeof item?.id !== 'string' || !/^[\w-]{8,64}$/.test(item.id)) throw new Error('There’s nothing to put back.');
  if (q('SELECT 1 FROM queue WHERE id = ?').get(item.id)) return item.id;
  const setup = checkSetup(item.setup || {}), t = String(item.text || '').trim(), state = [...OVER, 'waiting'].includes(item.state) ? item.state : 'stopped', time = (v) => (Number.isFinite(v) ? v : null);
  if (!t) throw new Error('Describe the work first.');
  q('INSERT INTO queue (id, n, title, text, setup, files, state, room, provider, error, saved, chain, created_at, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(item.id, time(item.n) ?? edge(false), String(item.title || '').trim().slice(0, 120) || titleOf(t), t, JSON.stringify(setup), JSON.stringify(filesOf(item.files)), state, state === 'waiting' ? null : item.room || null, item.provider || null, item.error || null, item.saved || null, Array.isArray(item.chain) ? JSON.stringify(item.chain) : null, time(item.createdAt) ?? Date.now(), time(item.startedAt), state === 'waiting' ? null : time(item.finishedAt) ?? Date.now());
  changed();
  return item.id;
}
/** Once more from the beginning, in a new group. It keeps its place, so it's among the next ones. */
export function retry(id) {
  const r = one(id);
  if (!['failed', 'stopped'].includes(r.state)) throw new Error(r.state === 'done' ? 'It’s already done.' : 'It hasn’t ended yet.');
  set(r.id, { state: 'waiting', room: null, provider: null, error: null, tries: 0, tried: null, started_at: null, finished_at: null });
  poke();
}
/** Takes out what's over. The groups stay. */
export function clear() {
  const items = q("SELECT * FROM queue WHERE state IN ('done', 'failed', 'stopped')").all().map(whole);
  q("DELETE FROM queue WHERE state IN ('done', 'failed', 'stopped')").run();
  changed();
  return { items };
}

// ---- Working through it ----
/** What a saved task does once a group of its own has started. */
let begun = () => {};
export const whenBegun = (fn) => { begun = fn; };

/** Its AI ran out, and the choice was left to the app: the same group goes on with another one that has enough left. */
function passOn(r, now) {
  if (JSON.parse(r.setup).pick !== 'most') return false;
  const wait = waitingFor('room', r.room), tried = JSON.parse(r.tried || '{}');
  if (!wait) return false;
  for (const p of wait.providers) if (wait.at || !(tried[p] > now)) tried[p] = wait.at || now + 15 * MIN;
  const next = most({ not: [...wait.providers, ...Object.keys(tried).filter((p) => tried[p] > now)] }), note = JSON.stringify(tried);
  if (note !== r.tried) q('UPDATE queue SET tried = ? WHERE id = ?').run(note, r.id);
  if (!next || !handOn(r.room, next, { self: true })) return false;
  set(r.id, { state: 'running', provider: next, error: null });
  return true;
}
/** Looks how those that have started are doing. */
function settle(now) {
  for (const r of q("SELECT * FROM queue WHERE state IN ('running', 'limit') ORDER BY n").all()) {
    const o = outcome(r.room), cut = cutOff.delete(r.id);
    if (!o) end(r, 'stopped', 'Its group was deleted.');
    else if (o.state === 'running') { if (r.state !== 'running') set(r.id, { state: 'running', error: null }); }
    else if (o.state === 'limit') {
      if (passOn(r, now)) continue;
      const w = waitingFor('room', r.room), error = w?.auto ? null : w?.busy ? 'It couldn’t get through and waits for you. Open it to go on.' : 'It stopped at a limit and waits for you. Open it to go on.';
      if (r.state !== 'limit' || r.error !== error) set(r.id, { state: 'limit', error });
    } else if (cut && o.state !== 'done') {
      if (r.tries < 1 && resume(r.room, { self: true })) set(r.id, { tries: r.tries + 1 }); else end(r, 'failed', 'The app was closed twice while this was running. Try it again.');
    } else end(r, o.state, o.error);
  }
}
/** Something may follow on one that has just ended. It goes next, so nothing else starts before that's settled. */
const following = () => !!q("SELECT 1 FROM saved_runs s WHERE queued = 1 AND NOT EXISTS (SELECT 1 FROM queue WHERE room = s.room AND state IN ('running', 'limit'))").get();
/** Starts the first one that can. */
function startNext(now) {
  const p = plan();
  if (p.paused || (!p.now && opensAt(p, now) > now) || running() || following()) return;
  const half = stuck(), out = away(now);
  for (const r of waiting()) {
    const h = held(r, half, out);
    if (h) { const error = h.nobody ? NOBODY : null; if (r.error !== error) set(r.id, { error }); continue; }
    try {
      const setup = seated(JSON.parse(r.setup), { keep: true, not: [...out.keys()] }), room = createRoom({ ...setup, title: r.title, text: withFiles(r.text, JSON.parse(r.files)), one: true, self: true });
      set(r.id, { state: 'running', room, provider: setup.lead, error: null, tries: 0, tried: null, started_at: Date.now(), finished_at: null });
      if (r.saved) begun({ saved: r.saved, room, chain: JSON.parse(r.chain || '[]'), queued: true });
      return;
    } catch (e) { end(r, 'failed', e.message); }
  }
}
/** One notice once it comes to rest, instead of one for each group. */
function tell(now) {
  const s = standing(now), p = plan();
  // What goes on soon isn't at rest yet.
  if (s.state === 'working' || following() || (s.state === 'limit' && s.at && s.at - now < 3 * HOUR)) return;
  if (p.now && ['empty', 'done'].includes(s.state)) { kvSet(PLAN, { ...p, now: false }); emit('queue'); }
  const told = { at: 0, ids: [], ...kvGet(TOLD) }, over = q('SELECT state, COUNT(*) n FROM queue WHERE finished_at > ? GROUP BY state').all(told.at), count = (state) => over.find((r) => r.state === state)?.n || 0;
  // What stays where it is until you do something.
  const ids = q("SELECT id FROM queue WHERE state IN ('waiting', 'limit') AND error IS NOT NULL").all().map((r) => r.id), done = count('done'), you = count('failed') + ids.length, left = q("SELECT COUNT(*) n FROM queue WHERE state IN ('waiting', 'limit') AND error IS NULL").get().n;
  if (!done && !count('failed') && ids.every((id) => told.ids.includes(id))) return;
  kvSet(TOLD, { at: Date.now(), ids });
  notify('tasks', { id: 'queue', title: left || ids.length ? 'Your queue has stopped for now' : 'Your queue is done', body: [done && `${done} done`, you && `${you} ${you === 1 ? 'needs' : 'need'} you`, left && `${left} still waiting`].filter(Boolean).join(', '), to: '#/groups/queue' }, 'queue');
}

let looking = false, more = false;
export async function look(now = Date.now()) {
  if (looking) { more = true; return; }
  looking = true;
  try {
    do {
      more = false;
      settle(now);
      // Old numbers are no good for deciding who starts. While one is at work, nothing has to be decided.
      if (['working', 'limit'].includes(standing(now).state) && !running()) { await freshen(); settle(now); }
      startNext(now);
      tell(now);
    } while (more);
  } finally { looking = false; }
}
let started = false, soon = null;
/** Something has changed, so it looks again in a moment. */
export function poke() { if (started) soon ??= setTimeout(() => { soon = null; look().catch((e) => console.error('Queue:', e)); }, 40).unref(); }
export function startQueue() {
  if (started) return;
  started = true;
  listen((type) => { if (['room', 'rooms', 'limits', 'settings'].includes(type)) poke(); });
  setInterval(poke, 5000 * PACE).unref();
  poke();
}
