// Chats you want to come back to at a time you choose. When it comes, the Mac tells you, and it's your turn in that chat until you've answered, marked it done or ticked it off.
import { randomUUID } from 'node:crypto';
import { settings } from './config.mjs';
import { q } from './db.mjs';
import { emit, listen } from './events.mjs';
import { changed } from './marks.mjs';
import { notify } from './notices.mjs';
import { nudged } from './store.mjs';
import { must, thing } from './things.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, YEARS = 5 * 366 * 86_400_000;
const one = (rid) => { const r = q('SELECT * FROM reminders WHERE id = ?').get(String(rid)); if (!r) throw new Error('This reminder no longer exists.'); return r; };
const open = (key) => q('SELECT * FROM reminders WHERE chat = ? AND done_at IS NULL ORDER BY at LIMIT 1').get(key);
const news = (key) => { nudge(); emit('reminders'); changed(key); };

/** Whose turn it is because of a reminder. */
function nudge() { nudged.clear(); for (const r of q('SELECT chat FROM reminders WHERE done_at IS NULL AND told_at IS NOT NULL').all()) nudged.add(r.chat); }
/** A chat from elsewhere goes on in a new one of this app, and one you hand over does as well. */
const onward = (id) => q("SELECT SUBSTR(key, 6) AS id FROM kv WHERE key LIKE 'from:%' AND json_extract(value, '$.id') = ?").all(id).map((k) => k.id);
/** You've written there since you heard of it, in the app or anywhere else. That was what it was for. */
const answered = (r, deep = 0) => (r.chat.startsWith('room:') ? !!q("SELECT 1 FROM room_messages WHERE room_id = ? AND author = 'you' AND created_at > ? LIMIT 1").get(r.chat.slice(5), r.told_at)
  : !!(q("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND ts > ? LIMIT 1").get(r.chat, r.told_at) || q('SELECT 1 FROM turns WHERE chat_id = ? AND created_at > ? LIMIT 1').get(r.chat, r.told_at)) || (deep < 5 && onward(r.chat).some((chat) => answered({ ...r, chat }, deep + 1))));
function tick(now = Date.now()) {
  const done = q('SELECT * FROM reminders WHERE done_at IS NULL AND told_at IS NOT NULL').all().filter((r) => answered(r));
  for (const r of done) q('UPDATE reminders SET done_at = ? WHERE id = ?').run(now, r.id);
  return done.length > 0;
}
tick(); nudge();

/** A chat has one at a time, so another time moves the one it has. Without a note, the old one stays. */
export function remind(id, at, note) {
  const t = must(id), now = Date.now();
  if (!Number.isFinite(at)) throw new Error('Pick a time.');
  if (at <= now) throw new Error('That time has already passed. Pick a later one.');
  if (at > now + YEARS) throw new Error('That’s too far away. Pick a time within the next five years.');
  const was = open(t.key), rid = was?.id || randomUUID(), text = note === undefined ? was?.note || '' : String(note ?? '').trim().slice(0, 500);
  if (was) q('UPDATE reminders SET at = ?, note = ?, told_at = NULL WHERE id = ?').run(Math.round(at), text, rid);
  else q('INSERT INTO reminders (id, chat, at, note, created_at) VALUES (?, ?, ?, ?, ?)').run(rid, t.key, Math.round(at), text, now);
  news(t.key);
  return { rid };
}
export function doneWith(rid) { const r = one(rid); q('UPDATE reminders SET done_at = ? WHERE id = ?').run(Date.now(), r.id); news(r.chat); return { ...r }; }
export function deleteReminder(rid) { const r = one(rid); q('DELETE FROM reminders WHERE id = ?').run(r.id); news(r.chat); return { ...r }; }
/** Undoes both of them: r is what they returned. */
export function restoreReminder(r) {
  if (typeof r?.id !== 'string' || typeof r.chat !== 'string' || !Number.isFinite(r.at)) throw new Error('That reminder can’t be brought back.');
  q('INSERT OR REPLACE INTO reminders (id, chat, at, note, done_at, told_at, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)').run(r.id, r.chat, r.at, String(r.note ?? ''), Number(r.told_at) || null, Number(r.created_at) || Date.now());
  news(r.chat);
}
/** You marked the chat done. One that hasn't come up yet still will. */
export function settle(key) { if (q('UPDATE reminders SET done_at = ? WHERE chat = ? AND done_at IS NULL AND told_at IS NOT NULL').run(Date.now(), String(key)).changes) { nudge(); emit('reminders'); } }

const row = (r, now) => { const t = thing(r.chat); return { rid: r.id, id: r.chat, at: r.at, note: r.note, due: r.at <= now, title: t?.title || null, provider: t?.provider || null, kind: t?.kind || null, hash: t?.hash || null, gone: !t }; };
/** Those that are still open, the ones that are due first. */
export const listReminders = (now = Date.now()) => q('SELECT * FROM reminders WHERE done_at IS NULL ORDER BY at').all().map((r) => row(r, now));
/** Everything up to midnight, also what you haven't got to yet. */
export const dueToday = (now = Date.now()) => { const d = new Date(now), end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); return listReminders(now).filter((r) => r.at < end && !r.gone); };

/** Says what's due, once each. After sleep it comes late, but it comes. */
export function lookAtReminders(now = Date.now()) {
  let any = tick(now);
  for (const r of q('SELECT * FROM reminders WHERE done_at IS NULL AND told_at IS NULL AND at <= ?').all(now)) {
    q('UPDATE reminders SET told_at = ? WHERE id = ?').run(now, r.id);
    const t = thing(r.chat);
    any = true; nudge(); changed(r.chat);
    if (t) notify('questions', { id: `remind:${r.id}`, ...(settings().notify.text ? { title: `Reminder: ${t.title}`, body: r.note } : { title: 'Reminder for a chat', body: '' }), to: t.hash });
  }
  if (any) { nudge(); emit('reminders'); }
}
/** The lists are read again right after this event, so whoever has just been answered is off the list by then. */
listen((type) => { if (type === 'reminders') nudge(); else if (/^(chats|room)$/.test(type) && nudged.size && tick()) { nudge(); emit('reminders'); } });
export function startReminders() { const look = () => { try { lookAtReminders(); } catch (e) { console.error(e); } }; setInterval(look, 5000 * PACE).unref(); setTimeout(look, 1000 * PACE).unref(); }
