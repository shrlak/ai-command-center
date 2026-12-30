// What you put on chats and groups yourself: labels, and stars on single answers. A chat goes by its id, a group by “room:<its id>”.
import { randomUUID } from 'node:crypto';
import { q, tx } from './db.mjs';
import { emit } from './events.mjs';

const words = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n).trim();
/** Has the list with this one in it read again: a group is another list than the chats. */
export const changed = (key) => (key.startsWith('room:') ? (emit('rooms'), emit('room', { id: key.slice(5) })) : emit('chats', { id: key }));
/** The labels of a chat or a group in your order, and the reminder that's still open. Every row of the lists carries them. */
export const marksOf = (key) => {
  const r = q('SELECT id, at, note FROM reminders WHERE chat = ? AND done_at IS NULL ORDER BY at LIMIT 1').get(key);
  return { labels: q('SELECT label FROM chat_labels JOIN labels ON labels.id = label WHERE chat_id = ? ORDER BY labels.n').all(key).map((l) => l.label), remind: r ? { rid: r.id, at: r.at, note: r.note } : null };
};
/** The same message in the other copy of a chat. The two may number theirs differently, so its words count. */
function sameMessage(from, to, mid) {
  const m = q('SELECT role, text, ts FROM messages WHERE chat_id = ? AND mid = ?').get(from, mid);
  return (m && q('SELECT mid FROM messages WHERE chat_id = ? AND role = ? AND TRIM(text) = TRIM(?) ORDER BY ABS(COALESCE(ts, 0) - ?) LIMIT 1').get(to, m.role, m.text, m.ts || 0)?.mid) || mid;
}
/** The same chat has another id from now on, see twins.mjs. Both copies are still there. */
export function moveMarks(from, to) {
  for (const s of q('SELECT id, message FROM stars WHERE chat = ?').all(from)) q('UPDATE stars SET message = ? WHERE id = ?').run(sameMessage(from, to, s.message), s.id);
  for (const d of q('SELECT id, message FROM decks WHERE source = ? AND message IS NOT NULL').all(from)) q('UPDATE decks SET message = ? WHERE id = ?').run(sameMessage(from, to, d.message), d.id);
  for (const r of q("SELECT id, json_extract(about, '$.message') AS message FROM rooms WHERE about IS NOT NULL AND json_extract(about, '$.id') = ?").all(from)) if (r.message != null) q("UPDATE rooms SET about = json_set(about, '$.message', ?) WHERE id = ?").run(sameMessage(from, to, String(r.message)), r.id);
  q('UPDATE OR IGNORE course_chats SET chat = ? WHERE chat = ?').run(to, from); q('DELETE FROM course_chats WHERE chat = ?').run(from);
  q('UPDATE chats SET name = COALESCE(name, (SELECT name FROM chats WHERE id = ?)) WHERE id = ?').run(from, to);
  q('UPDATE OR IGNORE chat_labels SET chat_id = ? WHERE chat_id = ?').run(to, from); q('DELETE FROM chat_labels WHERE chat_id = ?').run(from);
  q('UPDATE reminders SET chat = ? WHERE chat = ?').run(to, from); q('UPDATE stars SET chat = ? WHERE chat = ?').run(to, from); q('UPDATE decks SET source = ? WHERE source = ?').run(to, from);
  q("UPDATE rooms SET about = json_set(about, '$.id', ?) WHERE about IS NOT NULL AND json_extract(about, '$.id') = ?").run(to, from);
}
/** It's gone for good. Starred answers stay: they're copies. */
export function forgetMarks(key) { q('DELETE FROM chat_labels WHERE chat_id = ?').run(key); q('DELETE FROM course_chats WHERE chat = ?').run(key.replace(/^room:/, '')); q('DELETE FROM reminders WHERE chat = ?').run(key); emit('labels'); emit('reminders'); }
/** Is there such a chat or group? */
const here = (key) => !!(key.startsWith('room:') ? q('SELECT 1 FROM rooms WHERE id = ?').get(key.slice(5)) : q('SELECT 1 FROM chats WHERE id = ?').get(key));

// ---- Labels ----
export const COLORS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'gray'];
export const listLabels = () => q(`SELECT id, name, color, (SELECT COUNT(*) FROM chat_labels WHERE label = labels.id AND (EXISTS (SELECT 1 FROM chats WHERE chats.id = chat_id) OR EXISTS (SELECT 1 FROM rooms WHERE 'room:' || rooms.id = chat_id))) AS count FROM labels ORDER BY n, name`).all();
const label = (id) => { const l = q('SELECT * FROM labels WHERE id = ?').get(String(id)); if (!l) throw new Error('This label no longer exists.'); return l; };
/** A new one, or another name or color for one that's there. */
export function saveLabel({ id, name, color }) {
  const was = id ? label(id) : null, n = name === undefined && was ? was.name : words(name, 40), c = color === undefined ? was?.color || 'blue' : color;
  if (!n) throw new Error('Give the label a name.');
  if (!COLORS.includes(c)) throw new Error('Pick one of the colors.');
  if (listLabels().some((l) => l.id !== was?.id && l.name.toLowerCase() === n.toLowerCase())) throw new Error(`There’s already a label called “${n}”.`);
  const at = was?.id || randomUUID();
  if (was) q('UPDATE labels SET name = ?, color = ? WHERE id = ?').run(n, c, at); else q('INSERT INTO labels (id, name, color, n) VALUES (?, ?, ?, (SELECT COALESCE(MAX(n), 0) + 1 FROM labels))').run(at, n, c);
  emit('labels');
  return { id: at };
}
const everywhere = () => { emit('labels'); emit('chats'); emit('rooms'); };
/** Returns what restoreLabel needs to bring it back, with everything that had it. */
export function deleteLabel(id) {
  const l = label(id), chats = q('SELECT chat_id FROM chat_labels WHERE label = ?').all(l.id).map((r) => r.chat_id);
  tx(() => { q('DELETE FROM chat_labels WHERE label = ?').run(l.id); q('DELETE FROM labels WHERE id = ?').run(l.id); });
  everywhere();
  return { label: { ...l }, chats };
}
export function restoreLabel({ label: l, chats } = {}) {
  if (typeof l?.id !== 'string' || !words(l.name, 40)) throw new Error('That label can’t be brought back.');
  tx(() => {
    q('INSERT OR IGNORE INTO labels (id, name, color, n) VALUES (?, ?, ?, ?)').run(l.id, words(l.name, 40), COLORS.includes(l.color) ? l.color : 'gray', Number(l.n) || 0);
    for (const c of Array.isArray(chats) ? chats : []) if (typeof c === 'string') q('INSERT OR IGNORE INTO chat_labels (chat_id, label) VALUES (?, ?)').run(c, l.id);
  });
  everywhere();
}
/** From now on it has exactly these. */
export function setLabels(id, list) {
  const key = String(id ?? '');
  if (!here(key)) throw new Error(key.startsWith('room:') ? 'This group chat no longer exists.' : 'This chat no longer exists.');
  if (!Array.isArray(list)) throw new Error('Pick the labels.');
  const ids = [...new Set(list.map((x) => label(x).id))];
  tx(() => { q('DELETE FROM chat_labels WHERE chat_id = ?').run(key); for (const l of ids) q('INSERT INTO chat_labels (chat_id, label) VALUES (?, ?)').run(key, l); });
  emit('labels'); changed(key);
}

// ---- Starred answers ----
const star = (sid) => { const s = q('SELECT * FROM stars WHERE id = ?').get(String(sid)); if (!s) throw new Error('This answer is no longer starred.'); return s; };
const starred = (key) => { emit('stars'); changed(key); };
/** m: the message, t: where it is, see things.mjs. Starred twice, it stays the same star. */
export function addStar(t, m, note) {
  const was = q('SELECT id FROM stars WHERE chat = ? AND message = ?').get(t.key, String(m.id));
  if (was) { if (note !== undefined) noteStar(was.id, note); return { sid: was.id }; }
  const sid = randomUUID();
  q('INSERT INTO stars (id, chat, message, author, text, note, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(sid, t.key, String(m.id), m.author, m.text, String(note ?? '').trim().slice(0, 5000), t.title, Date.now());
  starred(t.key);
  return { sid };
}
export function removeStar(sid) { const s = star(sid); q('DELETE FROM stars WHERE id = ?').run(s.id); starred(s.chat); return { ...s }; }
export function restoreStar(s) {
  if (['id', 'chat', 'message', 'author', 'text'].some((k) => typeof s?.[k] !== 'string')) throw new Error('That star can’t be brought back.');
  if (!q('SELECT 1 FROM stars WHERE chat = ? AND message = ?').get(s.chat, s.message)) q('INSERT OR IGNORE INTO stars (id, chat, message, author, text, note, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(s.id, s.chat, s.message, s.author, s.text, String(s.note ?? ''), String(s.title ?? ''), Number(s.created_at) || Date.now());
  starred(s.chat);
}
export function noteStar(sid, note) { const s = star(sid); q('UPDATE stars SET note = ? WHERE id = ?').run(String(note ?? '').trim().slice(0, 5000), s.id); emit('stars'); }
/** Which messages of a chat or group are starred: message → star. */
export const starsIn = (key) => new Map(q('SELECT id, message FROM stars WHERE chat = ?').all(key).map((s) => [s.message, s.id]));
export const starRows = ({ label: l } = {}) => (l ? q('SELECT * FROM stars WHERE chat IN (SELECT chat_id FROM chat_labels WHERE label = ?) ORDER BY created_at DESC').all(l) : q('SELECT * FROM stars ORDER BY created_at DESC').all());
