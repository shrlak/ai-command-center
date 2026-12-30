// Saved tasks: work you do again and again, with its AIs and its folders. The text can have blanks like {topic}, which you fill in at the start.
// When the work is done with a good result, another saved task can follow with that result. folder-tasks.mjs starts one when a new file lands in a folder.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { bare, receive, withFiles } from './attach.mjs';
import { q } from './db.mjs';
import { emit, listen } from './events.mjs';
import { freshen, seated, waitFor } from './most.mjs';
import { notify } from './notices.mjs';
import * as queue from './queue.mjs';
import { checkSetup, createRoom, getRoom, outcome, titleOf } from './rooms.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000, WAIT = 12 * 60 * MIN;

// ---- Blanks ----
/** {topic}, but not what only looks like it: code between backticks, formulas such as \frac{a}{b} or x_{max}, and ${name}. */
const BLANK = /```[\s\S]*?(?:```|$)|`[^`\n]*`|(?<![\\\p{L}\p{N}_^$}])\{(\p{L}(?:[\p{L}\p{N} _-]{0,38}[\p{L}\p{N}])?)\}/gu;
export const blanksIn = (text) => [...new Set([...text.matchAll(BLANK)].map((m) => m[1]).filter(Boolean))];
const listed = (names) => names.map((n) => `“${n}”`).join(', ').replace(/, (?=[^,]*$)/, ' and ');
function fill(text, given) {
  const value = (name) => (Object.hasOwn(given || {}, name) ? String(given[name] ?? '').trim() : ''), missing = blanksIn(text).filter((n) => !value(n));
  if (missing.length) throw new Error(`Fill in ${listed(missing)}.`);
  return text.replace(BLANK, (all, name) => (name ? value(name) : all));
}

// ---- The list ----
export const find = (id) => q('SELECT * FROM saved WHERE id = ?').get(String(id)) || null;
const one = (id) => { const r = find(id); if (!r) throw new Error('This saved task no longer exists.'); return r; };
const watchOf = (id) => { const w = q('SELECT * FROM watches WHERE id = ?').get(id); return w ? { folder: w.folder, on: !!w.active, pattern: w.pattern, lastAt: w.last_at, error: w.error } : null; };
const view = (r) => ({ id: r.id, title: r.title, text: r.text, setup: JSON.parse(r.setup), uses: r.uses, lastAt: r.last_at, lastRoom: r.last_room && q('SELECT 1 FROM rooms WHERE id = ?').get(r.last_room) ? r.last_room : null, next: r.next && find(r.next) ? r.next : null, blanks: blanksIn(r.text), watch: watchOf(r.id) });
export const listSaved = () => q('SELECT * FROM saved ORDER BY COALESCE(last_at, created_at) DESC, title').all().map(view);

/** A folder task whose work happens in the folder it looks after would start itself again with every file it makes. So would one that comes back to it through its follow-ups. */
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export function checkWatch(r, folder) {
  const blanks = blanksIn(r.text);
  if (blanks.length) throw new Error(`Nobody can fill in ${listed(blanks)} when it starts by itself. Take ${blanks.length === 1 ? 'that blank' : 'those blanks'} out of the text first.`);
  for (let t = r, seen = new Set(); t && !seen.has(t.id); t = t.next && find(t.next)) { seen.add(t.id); if (JSON.parse(t.setup).places.some((p) => p.kind === 'folder' && real(p.path) === real(folder))) throw new Error(`${t.id === r.id ? 'This task' : `“${t.title}”`} works in that folder itself, so every file it makes would start it again. Pick another folder.`); }
}

export function save({ id, title, text, setup, next }) {
  const was = id ? one(id) : null, t = String(text ?? was?.text ?? '').trim();
  if (!t) throw new Error('Describe the work first.');
  const clean = setup || !was ? checkSetup(setup || {}) : JSON.parse(was.setup), name = String(title ?? was?.title ?? '').trim().slice(0, 120) || titleOf(t), follows = next === undefined ? was?.next || null : next ? String(next) : null, now = Date.now();
  if (follows && follows !== was?.next) {
    const f = find(follows), blanks = f && blanksIn(f.text);
    if (!f) throw new Error('The task that should follow no longer exists.');
    if (f.id === was?.id) throw new Error('A task can’t follow itself. Pick another one.');
    if (blanks.length) throw new Error(`“${f.title}” can’t follow by itself, because nobody fills in ${listed(blanks)} then.`);
  }
  const w = was && watchOf(was.id);
  if (w?.on) checkWatch({ id: was.id, title: name, text: t, setup: JSON.stringify(clean), next: follows }, w.folder);
  const at = was?.id || randomUUID();
  if (was) q('UPDATE saved SET title = ?, text = ?, setup = ?, next = ?, updated_at = ? WHERE id = ?').run(name, t, JSON.stringify(clean), follows, now, at);
  else q('INSERT INTO saved (id, title, text, setup, next, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(at, name, t, JSON.stringify(clean), follows, now, now);
  emit('saved');
  return at;
}
/** The work of a group you already have, to do it again: your first message there, its AIs and its folders. */
export function saveFrom(room) {
  const r = getRoom(String(room)), text = r && bare(r.messages.find((m) => m.author === 'you')?.text || '');
  if (!r) throw new Error('This group chat no longer exists.');
  return save({ title: r.title, text, setup: { seats: r.seats, lead: r.lead, mode: r.mode, places: r.places, projectId: r.projectId, contextChats: r.contextChats } });
}
/** Takes it out and gives it back whole, so that it can be put back with restore(). */
export function remove(id) {
  const r = one(id), row = { ...view(r), next: r.next, createdAt: r.created_at };
  q('DELETE FROM saved WHERE id = ?').run(r.id);
  q('DELETE FROM watches WHERE id = ?').run(r.id);
  emit('saved');
  return row;
}
/** rewatch: folder-tasks.mjs looks after the folder again. */
export function restore(row, rewatch) {
  if (typeof row?.id !== 'string' || !/^[\w-]{8,64}$/.test(row.id)) throw new Error('There’s nothing to put back.');
  if (find(row.id)) return row.id;
  const t = String(row.text || '').trim(), setup = checkSetup(row.setup || {}), time = (v) => (Number.isFinite(v) ? v : null), now = Date.now();
  if (!t) throw new Error('Describe the work first.');
  q('INSERT INTO saved (id, title, text, setup, uses, last_at, last_room, next, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, String(row.title || '').trim().slice(0, 120) || titleOf(t), t, JSON.stringify(setup), Math.max(0, Math.trunc(row.uses) || 0), time(row.lastAt), row.lastRoom ? String(row.lastRoom) : null, row.next ? String(row.next) : null, time(row.createdAt) ?? now, now);
  if (row.watch?.folder) try { rewatch({ id: row.id, folder: row.watch.folder, pattern: row.watch.pattern, on: row.watch.on === true }); } catch { /* the folder may be gone. The task itself is back. */ }
  emit('saved');
  return row.id;
}

// ---- Starting one ----
/** What you filled in tells one run from the next. */
const named = (r, blanks) => [r.title, blanksIn(r.text).map((n) => String(blanks?.[n] ?? '').trim()).join(', ')].filter(Boolean).join(': ').slice(0, 120);
/** self: it starts by itself, so the share you keep is left alone. chain: the tasks before this one, whose result it goes on with. */
export function start(r, { blanks, files, self = false, chain = [] } = {}) {
  const text = withFiles(fill(r.text, blanks), files), room = createRoom({ ...seated(JSON.parse(r.setup), { keep: self }), title: named(r, blanks), text, one: true, self });
  begun({ saved: r.id, room, chain });
  return room;
}
function begun({ saved, room, chain, queued = false }) {
  q('UPDATE saved SET uses = uses + 1, last_at = ?, last_room = ? WHERE id = ?').run(Date.now(), room, saved);
  q('INSERT OR REPLACE INTO saved_runs (room, saved, chain, queued, created_at) VALUES (?, ?, ?, ?, ?)').run(room, saved, JSON.stringify([...chain, saved]), queued ? 1 : 0, Date.now());
  emit('saved');
}
queue.whenBegun(begun);
export async function run({ id, blanks, files }) {
  fill(one(id).text, blanks);
  await freshen(4000);
  return start(one(id), { blanks, files });
}
const line = (r, { blanks, ...more }) => queue.add({ ...JSON.parse(r.setup), text: fill(r.text, blanks), title: named(r, blanks), saved: r.id, ...more });
export const enqueue = ({ id, blanks }) => line(one(id), { blanks });

// ---- Follow-ups ----
/** Something from this computer goes along with a message the same way as a file you add yourself. */
export const attach = async (stream, name) => (await receive(Object.assign(stream, { headers: {} }), name)).path;
const lost = (title, body) => notify('tasks', { id: 'saved', title: 'A follow-up couldn’t start', subtitle: title, body, to: '#/groups/saved' });

/** Starts what follows on the groups that are done. After a failure, a stop, or once every task of a circle has had its turn, nothing follows. */
async function next(run, now) {
  // The queue may still go on with it after a limit or a restart.
  if (q("SELECT 1 FROM queue WHERE room = ? AND state IN ('running', 'limit')").get(run.room)) return;
  const o = outcome(run.room), chain = JSON.parse(run.chain), over = () => q('DELETE FROM saved_runs WHERE room = ?').run(run.room).changes > 0;
  if (o?.state === 'running' || o?.state === 'limit') return;
  const r = find(run.saved), f = o?.state === 'done' && r?.next && !chain.includes(r.next) ? find(r.next) : null;
  if (!f) return void over();
  const late = now - o.at > WAIT;
  if (!run.queued && !late && waitFor(JSON.parse(f.setup))) return;
  if (late && !run.queued) { over(); return lost(f.title, 'It waited 12 hours, and there wasn’t enough left of your plan. You can start it yourself.'); }
  let file;
  try { file = await attach(Readable.from([Buffer.from(`# ${r.title}\n\nThis is the result of the work before this one.\n\n${o.answer}\n`)]), `Result, ${r.title}.md`); } catch (e) { if (over()) lost(f.title, e.message); return; }
  if (!over()) return;
  // What came from the queue stays in it: next in line, at its hours.
  try { if (run.queued) line(f, { files: [file], chain, first: true }); else start(f, { files: [file], self: true, chain }); } catch (e) { lost(f.title, e.message); }
}
let looking = false, more = false;
export async function follow(now = Date.now()) {
  if (looking) { more = true; return; }
  looking = true;
  try {
    do {
      more = false;
      const runs = q('SELECT * FROM saved_runs ORDER BY created_at').all();
      if (runs.length) await freshen();
      for (const run of runs) { await next(run, now); if (run.queued) queue.poke(); }
    } while (more);
  } finally { looking = false; }
}
let started = false, soon = null;
const poke = () => { soon ??= setTimeout(() => { soon = null; follow().catch((e) => console.error('Follow-ups:', e)); }, 60).unref(); };
export function startSaved() {
  if (started) return;
  started = true;
  listen((type) => { if (['room', 'rooms', 'queue'].includes(type)) poke(); });
  setInterval(poke, 20_000 * PACE).unref();
  poke();
}
