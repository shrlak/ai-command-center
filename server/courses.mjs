// A page for each class and lab: its chats, groups, files and dates in one place. What belongs to it follows from the projects, folders and repositories you
// linked, and from what you added or refused yourself. What's in your calendar is read by the Mac app. Here is only which calendars and words belong to the page.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { cleanPlaces, keyOf } from './access.mjs';
import { q, tx } from './db.mjs';
import { emit } from './events.mjs';
import { reach } from './found.mjs';
import { isDir } from './places.mjs';
import { isThere, looked, repoNow } from './repos.mjs';
import { listRooms } from './rooms.mjs';
import { listChats } from './store.mjs';

const KINDS = ['class', 'lab', 'other'], MOST = 30;
const list = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };
const strings = (v, most) => [...new Set((Array.isArray(v) ? v : []).filter((s) => typeof s === 'string').map((s) => s.replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean))].slice(0, most);
const line = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const shape = (r) => r && { id: r.id, kind: r.kind, name: r.name, code: r.code, term: r.term, note: r.note, words: list(r.words), projects: list(r.projects), places: list(r.places), calendars: list(r.calendars), color: r.color, archived: !!r.archived, createdAt: r.created_at, updatedAt: r.updated_at };
const date = (r) => ({ id: r.id, course: r.course, title: r.title, at: r.at, done: !!r.done });
const one = (id) => { const c = shape(q('SELECT * FROM courses WHERE id = ?').get(String(id))); if (!c) throw new Error('This page no longer exists.'); return c; };
const datesOf = (id) => q('SELECT * FROM course_dates WHERE course = ? ORDER BY at, title').all(id).map(date);

// ---- What belongs to a page ----
const inside = (p, dir) => !!p && (p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep));
/** Every chat and group once, for looking at several pages. reach() comes first, because it knows your projects as they are now. */
function everything() {
  reach([], []);
  return { chats: q("SELECT id, cwd, updated_at AS at, COALESCE(name, title, first_text, '') AS title, place_of(repo, cwd, project_key) AS place FROM chats WHERE message_count > 0 OR source = 'claude-cloud' ORDER BY updated_at DESC").all(), rooms: listRooms() };
}
/** The chats and groups of some projects and places, before anyone added or refused one. */
function linked({ projects, places }, all) {
  const r = reach(projects, places), keys = new Set(r.places), ids = new Set(r.projects.map((p) => p.id)), repos = new Set([...r.projects.map((p) => p.repo), ...places.filter((p) => p.kind === 'repo').map((p) => p.name)].filter(Boolean).map((n) => n.toLowerCase()));
  const covers = (p) => (p.kind === 'folder' ? r.folders.some((d) => inside(p.path, d)) : p.kind === 'repo' && repos.has(p.name.toLowerCase()));
  return { projects: r.projects, chats: all.chats.filter((c) => (c.place && keys.has(c.place)) || r.folders.some((d) => inside(c.cwd, d))), rooms: all.rooms.filter((x) => ids.has(x.projectId) || x.places.some(covers)) };
}
const plain = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Finds the code or one of the words in a title, as whole words. A code is also found with other gaps: “ME 321”, “ME321”, “me-321”. */
function finder(c) {
  const code = (c.code.match(/\p{L}+|\p{N}+/gu) || []).join('[\\s._/-]*'), terms = [code.length > 1 && [c.code, code], ...c.words.filter((w) => w.length > 1).map((w) => [w, w.split(' ').map(plain).join('\\s+')])].filter(Boolean).map(([word, r]) => [word, new RegExp(`(?<![\\p{L}\\p{N}])${r}(?![\\p{L}\\p{N}])`, 'iu')]);
  return (title) => terms.find(([, r]) => r.test(title))?.[0] || null;
}
/** Everything of a page: ids of its chats and groups, and what may belong to it by its title. */
function members(c, all) {
  const l = linked(c, all), told = new Map(q('SELECT chat, how FROM course_chats WHERE course = ?').all(c.id).map((r) => [r.chat, r.how])), has = new Set([...l.chats, ...l.rooms].map((x) => x.id)), find = finder(c);
  const mine = (x) => (told.has(x.id) ? told.get(x.id) === 'added' : has.has(x.id)), maybe = (kind, at) => (x) => { const why = !told.has(x.id) && !has.has(x.id) && find(x.title); return why ? [{ kind, id: x.id, at: at(x), why }] : []; };
  return {
    projects: l.projects, chats: all.chats.filter(mine), rooms: all.rooms.filter(mine), chosen: told,
    suggested: [...all.chats.flatMap(maybe('chat', (x) => x.at)), ...all.rooms.flatMap(maybe('group', (x) => x.updatedAt))].sort((a, b) => (b.at || 0) - (a.at || 0)),
  };
}
/** The ids of a page's chats and groups, for the file library. */
export function membersOf(id) { const m = members(one(id), everything()); return { chats: m.chats.map((c) => c.id), rooms: m.rooms.map((r) => r.id) }; }
/** The same for a project. */
export function inProject(id) { const l = linked({ projects: [String(id)], places: [] }, everything()); return { chats: l.chats.map((c) => c.id), rooms: l.rooms.map((r) => r.id) }; }

const files = (m) => q('SELECT COUNT(DISTINCT path) n FROM library WHERE chat IN (SELECT value FROM json_each(?)) OR room IN (SELECT value FROM json_each(?))').get(JSON.stringify(m.chats.map((c) => c.id)), JSON.stringify(m.rooms.map((r) => r.id))).n;
/** Folders nobody has looked at so far. Once somebody has, the page hears of it. */
const unseen = new Set();
async function heard(folder) {
  if (unseen.has(folder)) return;
  unseen.add(folder);
  if (unseen.size > 1) return;
  await looked();
  const known = [...unseen].some((f) => isThere(f) !== null);
  unseen.clear();
  if (known) emit('courses');
}
/** there: false if a folder isn't on this Mac. Null where nobody may look. */
const seen = (p) => { if (p.kind !== 'folder') return p; repoNow(p.path); const there = isThere(p.path); if (there === null) heard(p.path); return { ...p, there }; };
function view(c, m, { unread, working }, now = Date.now()) {
  const dates = datesOf(c.id), open = dates.filter((d) => !d.done), today = new Date(now).setHours(0, 0, 0, 0);
  return {
    ...c, projects: m.projects.map(({ id, name }) => ({ id, name })), places: c.places.map(seen),
    counts: { chats: m.chats.length, groups: m.rooms.length, unread: m.chats.filter((x) => unread.has(x.id)).length, working: m.chats.filter((x) => working.has(x.id)).length + m.rooms.filter((r) => r.status === 'running').length, suggested: m.suggested.length, files: files(m), dates: open.length, late: open.filter((d) => d.at < now).length },
    next: open.find((d) => d.at >= today) || null, at: Math.max(0, m.chats[0]?.at || 0, ...m.rooms.map((r) => r.updatedAt)) || null,
  };
}
const busyNow = () => { const ids = (status) => listChats({ status, limit: 5000 }).chats.filter((c) => status === 'working' || c.unread).map((c) => c.id); return { unread: new Set(ids('waiting')), working: new Set(ids('working')) }; };

/** All pages: classes, labs, then others, each by name, and the archived ones last. */
export function courses() {
  const rows = q('SELECT * FROM courses').all().map(shape);
  if (!rows.length) return [];
  const all = everything(), now = busyNow();
  return rows.sort((a, b) => a.archived - b.archived || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true })).map((c) => view(c, members(c, all), now));
}
/** One page with its chats (as listChats gives them, limit and offset count them), its groups, what may belong to it, and its dates. */
export function course(id, { search, status, limit = 60, offset = 0 } = {}) {
  const c = one(id), m = members(c, everything()), r = listChats({ among: m.chats.map((x) => x.id), search, status, limit, offset }), v = view(c, m, busyNow()), some = m.suggested.slice(0, MOST), of = (kind) => some.filter((s) => s.kind === kind).map((s) => s.id);
  const chats = new Map(listChats({ among: of('chat'), limit: MOST }).chats.map((x) => [x.id, x])), groups = new Map(listRooms().map((x) => [x.id, x])), added = (x) => ({ ...x, added: m.chosen.get(x.id) === 'added' });
  return { ...v, chats: r.chats.map(added), chatCounts: r.counts, groups: m.rooms.map(added), suggested: some.flatMap((s) => { const x = (s.kind === 'chat' ? chats : groups).get(s.id); return x ? [{ ...x, kind: s.kind, why: s.why }] : []; }), dates: datesOf(c.id), files: v.counts.files };
}

// ---- Changing it ----
/** What isn't mentioned stays as it is. */
export function saveCourse(b) {
  const old = b.id ? one(b.id) : null, now = Date.now(), id = old?.id || randomUUID(), has = (k) => b[k] !== undefined || !old;
  const name = has('name') ? line(b.name, 80) : old.name, kind = b.kind ?? old?.kind ?? 'class', color = b.color ?? old?.color ?? '';
  if (!name) throw new Error('Give the page a name.');
  if (!KINDS.includes(kind)) throw new Error('Pick class, lab or other.');
  if (typeof color !== 'string' || !/^(?:[a-z]{0,20}|#[\da-f]{6})$/i.test(color)) throw new Error('Pick one of the colors.');
  let projects = old?.projects || [], places = old?.places || [];
  if (b.projects !== undefined) {
    projects = strings((Array.isArray(b.projects) ? b.projects : []).map((p) => p?.id ?? p), 50);
    for (const p of projects) if (!old?.projects.includes(p) && !reach([p], []).projects.length) throw new Error('One of the projects no longer exists.');
  }
  if (b.places !== undefined) {
    const was = new Set(places.map(keyOf));
    if (b.places?.length > 30) throw new Error('Link up to 30 folders and repositories.');
    places = cleanPlaces(b.places).filter((p) => p.kind !== 'cloudflare');
    for (const p of places) if (p.kind === 'folder' && !was.has(keyOf(p)) && !isDir(p.path)) throw new Error('That folder can’t be found.');
  }
  // Words may come as a list, or as one text with commas.
  const words = has('words') ? strings(typeof b.words === 'string' ? b.words.split(/[,;\n]/) : b.words, 40) : old.words;
  put({ id, kind, name, code: has('code') ? line(b.code, 30) : old.code, term: has('term') ? line(b.term, 40) : old.term, note: has('note') ? String(b.note ?? '').slice(0, 5000) : old.note, words, projects, places, calendars: has('calendars') ? strings(b.calendars, 50) : old.calendars, color, archived: old?.archived || false, createdAt: old?.createdAt || now, updatedAt: now });
  emit('courses');
  return { id };
}
const put = (c) => q(`INSERT INTO courses (id, kind, name, code, term, note, words, projects, places, calendars, color, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, name = excluded.name, code = excluded.code, term = excluded.term, note = excluded.note, words = excluded.words, projects = excluded.projects, places = excluded.places, calendars = excluded.calendars, color = excluded.color, updated_at = excluded.updated_at`)
  .run(c.id, c.kind, c.name, c.code, c.term, c.note, JSON.stringify(c.words), JSON.stringify(c.projects), JSON.stringify(c.places), JSON.stringify(c.calendars), c.color, c.archived ? 1 : 0, c.createdAt, c.updatedAt);

/** how: “added”, “no” (it doesn't belong there), or null: whatever follows from the projects. */
export function decide({ id, chat, how }) {
  const c = one(id), x = String(chat || '').replace(/^room:/, '');
  if (how !== null && how !== 'added' && how !== 'no') throw new Error('Say whether the chat belongs to this page.');
  if (how && !q('SELECT 1 FROM chats WHERE id = ? UNION ALL SELECT 1 FROM rooms WHERE id = ?').get(x, x)) throw new Error('This chat no longer exists.');
  if (how) q('INSERT INTO course_chats (course, chat, how) VALUES (?, ?, ?) ON CONFLICT(course, chat) DO UPDATE SET how = excluded.how').run(c.id, x, how); else q('DELETE FROM course_chats WHERE course = ? AND chat = ?').run(c.id, x);
  emit('courses');
  return {};
}
export function archive(id, on) { one(id); q('UPDATE courses SET archived = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, Date.now(), String(id)); emit('courses'); return {}; }

/** A new date, a changed one, or one you deleted a moment ago, with everything deleteDate() returned. */
export function saveDate(b) {
  const old = b.id ? q('SELECT * FROM course_dates WHERE id = ?').get(String(b.id)) : null;
  if (b.id && !old && !b.course) throw new Error('This date no longer exists.');
  const c = one(old?.course ?? b.course), title = b.title === undefined && old ? old.title : line(b.title, 120), at = b.at === undefined && old ? old.at : b.at, done = b.done === undefined ? !!old?.done : b.done === true, id = old?.id || (b.id && line(b.id, 60)) || randomUUID();
  if (!title) throw new Error('Say what it is.');
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) throw new Error('Enter a day.');
  q('INSERT INTO course_dates (id, course, title, at, done) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, at = excluded.at, done = excluded.done').run(id, c.id, title, Math.round(at), done ? 1 : 0);
  emit('courses');
  return { id };
}
export function deleteDate(id) {
  const r = q('SELECT * FROM course_dates WHERE id = ?').get(String(id));
  if (!r) throw new Error('This date no longer exists.');
  q('DELETE FROM course_dates WHERE id = ?').run(r.id);
  emit('courses');
  return date(r);
}

/** Your chats, groups and files stay where they are. Returns everything that restoreCourse() needs. */
export function deleteCourse(id) {
  const gone = { course: one(id), chats: q('SELECT chat, how FROM course_chats WHERE course = ?').all(String(id)), dates: datesOf(String(id)) };
  tx(() => { for (const [t, k] of [['courses', 'id'], ['course_chats', 'course'], ['course_dates', 'course']]) q(`DELETE FROM ${t} WHERE ${k} = ?`).run(String(id)); });
  emit('courses');
  return gone;
}
export function restoreCourse({ course: c, chats, dates }) {
  const id = line(c?.id, 60);
  if (!id || !line(c.name, 80) || !KINDS.includes(c.kind)) throw new Error('There’s nothing to bring back.');
  if (q('SELECT 1 FROM courses WHERE id = ?').get(id)) throw new Error('This page is there already.');
  tx(() => {
    put({ id, kind: c.kind, name: line(c.name, 80), code: line(c.code, 30), term: line(c.term, 40), note: String(c.note ?? '').slice(0, 5000), words: strings(c.words, 40), projects: strings(c.projects, 50), places: cleanPlaces(c.places).filter((p) => p.kind !== 'cloudflare'), calendars: strings(c.calendars, 50), color: line(c.color, 20), archived: !!c.archived, createdAt: +c.createdAt || Date.now(), updatedAt: Date.now() });
    for (const x of Array.isArray(chats) ? chats : []) if (typeof x?.chat === 'string' && /^(added|no)$/.test(x.how)) q('INSERT OR IGNORE INTO course_chats (course, chat, how) VALUES (?, ?, ?)').run(id, x.chat, x.how);
    for (const d of Array.isArray(dates) ? dates : []) if (line(d?.id, 60) && line(d.title, 120) && Number.isFinite(d.at)) q('INSERT OR IGNORE INTO course_dates (id, course, title, at, done) VALUES (?, ?, ?, ?, ?)').run(line(d.id, 60), id, line(d.title, 120), Math.round(d.at), d.done ? 1 : 0);
  });
  emit('courses');
  return { id };
}
