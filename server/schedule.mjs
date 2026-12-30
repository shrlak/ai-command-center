// Work that starts at a time you choose: once, or on certain days. Each run is a group chat of its own, or a chat with one AI.
import { randomUUID } from 'node:crypto';
import { q } from './db.mjs';
import { emit } from './events.mjs';
import { freshen, seated, waitFor } from './most.mjs';
import { notify } from './notices.mjs';
import { createRoom, getRoom } from './rooms.mjs';
import { titleFrom } from './store.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, HOUR = 3_600_000;
/** The Mac slept or was off. Up to this much later the work still starts. After that you decide. */
const LATE = 3 * HOUR;
/** So long it waits until there's more left than you keep for yourself. */
const WAIT = 12 * HOUR;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The next time after `after` that falls on one of these days, in this computer's time. */
export function nextTime({ days, time }, after = Date.now()) {
  const [h, m] = time.split(':').map(Number), d = new Date(after);
  for (let i = 0; i < 8; i++) { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m); if (t > after && days.includes(t.getDay())) return t.getTime(); }
  return null;
}
function whenOf(when, now = Date.now()) {
  if (!TIME.test(when?.time)) throw new Error('Enter a time.');
  if (when.days) {
    const days = [...new Set(when.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (!days.length) throw new Error('Pick at least one day.');
    return { days, time: when.time, next: nextTime({ days, time: when.time }, now) };
  }
  if (!DATE.test(when.date)) throw new Error('Enter a day.');
  const next = new Date(`${when.date}T${when.time}:00`).getTime();
  if (!(next > now)) throw new Error('That time has already passed. Pick a later one.');
  return { days: null, time: when.time, next };
}

const view = (r) => {
  const room = r.last_room && getRoom(r.last_room);
  return { id: r.id, title: r.title, text: r.text, setup: JSON.parse(r.setup), days: r.days && JSON.parse(r.days), time: r.time, nextAt: r.next_at, paused: !!r.paused, lastAt: r.last_at, missedAt: r.missed_at, error: r.error, waits: r.waits_from ? { since: r.waits_from, until: r.waits_from + WAIT, at: waitFor(JSON.parse(r.setup))?.at || null } : null, last: room ? { id: room.id, running: room.status === 'running' } : null };
};
export const listSchedule = () => q('SELECT * FROM schedule ORDER BY paused, next_at IS NULL, next_at, created_at DESC').all().map(view);
const one = (id) => { const r = q('SELECT * FROM schedule WHERE id = ?').get(String(id)); if (!r) throw new Error('This scheduled task no longer exists.'); return r; };

/** pick 'most' instead of seats: the AI with the most left, chosen when it starts. */
export function addTask({ text, pick, seats, lead, places, projectId, contextChats, mode, when }) {
  const t = String(text || '').trim(), w = whenOf(when);
  if (!t) throw new Error('Describe the work first.');
  if (pick !== 'most' && (!Array.isArray(seats) || !seats.length)) throw new Error('Pick at least one AI.');
  const id = randomUUID();
  q('INSERT INTO schedule (id, title, text, setup, days, time, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, titleFrom(t), t, JSON.stringify(pick === 'most' ? { pick, places, projectId, contextChats } : { seats, lead, places, projectId, contextChats, mode }), w.days && JSON.stringify(w.days), w.time, w.next, Date.now());
  emit('schedule');
  return id;
}
/** Another time for the same work. */
export function moveTask(id, when) { one(id); const w = whenOf(when); q('UPDATE schedule SET days = ?, time = ?, next_at = ?, paused = 0, missed_at = NULL, waits_from = NULL, error = NULL WHERE id = ?').run(w.days && JSON.stringify(w.days), w.time, w.next, String(id)); emit('schedule'); }
export function pauseTask(id, on) {
  const r = one(id), days = r.days && JSON.parse(r.days);
  q('UPDATE schedule SET paused = ?, next_at = ?, waits_from = NULL WHERE id = ?').run(on ? 1 : 0, days ? nextTime({ days, time: r.time }) : r.next_at, r.id);
  emit('schedule');
}
export function removeTask(id) { one(id); q('DELETE FROM schedule WHERE id = ?').run(String(id)); emit('schedule'); }
/** Starts it now. What it's due next stays as it is. self: it was due, so the share you keep is left alone. */
export function runTask(id, { self = false } = {}) {
  const r = one(id);
  let room = null, error = null;
  try { room = createRoom({ ...seated(JSON.parse(r.setup), { keep: self }), text: r.text, one: true, self }); } catch (e) { error = e.message; }
  q('UPDATE schedule SET last_at = ?, last_room = COALESCE(?, last_room), error = ?, missed_at = NULL, waits_from = NULL WHERE id = ?').run(Date.now(), room, error, r.id);
  emit('schedule');
  if (error) throw new Error(error);
  return room;
}

const DUE = 'SELECT * FROM schedule WHERE paused = 0 AND (next_at <= ? OR waits_from IS NOT NULL)';
/** Starts what's due, if there's enough left for it. Otherwise it waits. */
export function lookAtSchedule(now = Date.now()) {
  for (const r of q(DUE).all(now)) {
    const days = r.days && JSON.parse(r.days), due = r.next_at != null && r.next_at <= now, from = due ? r.next_at : r.waits_from;
    if (due) q('UPDATE schedule SET next_at = ? WHERE id = ?').run(days ? nextTime({ days, time: r.time }, now) : null, r.id);
    const link = { id: `task:${r.id}`, to: '#/groups/scheduled' };
    if (now - from > (due ? LATE : WAIT)) {
      const why = due ? null : 'It waited 12 hours, and there still wasn’t enough left of your plan.';
      q('UPDATE schedule SET missed_at = ?, waits_from = NULL, error = ? WHERE id = ?').run(from, why, r.id);
      notify('tasks', { ...link, title: 'A scheduled task didn’t start', subtitle: r.title, body: `${why || 'This Mac was asleep or off at that time.'} You can start it now.` });
    } else if (waitFor(JSON.parse(r.setup))) {
      if (r.waits_from === from) continue;
      q('UPDATE schedule SET waits_from = ? WHERE id = ?').run(from, r.id);
    } else {
      try { runTask(r.id, { self: true }); } catch (e) { notify('tasks', { ...link, title: 'A scheduled task couldn’t start', subtitle: r.title, body: e.message }); }
    }
    emit('schedule');
  }
}
export function startSchedule() { const look = async () => { try { if (q(DUE).get(Date.now())) await freshen(); lookAtSchedule(); } catch (e) { console.error(e); } }; setInterval(look, 10_000 * PACE).unref(); setTimeout(look, 3000 * PACE).unref(); }
