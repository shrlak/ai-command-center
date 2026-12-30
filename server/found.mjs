// Where a chat belongs: its repository, its folder, or its project in the AI's app or on its website.
// Every such place is a project by itself, unless you added one for it.
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, HOME, PROVIDERS } from './config.mjs';
import { db, kvGet, kvSet, q, tx } from './db.mjs';
import { emit } from './events.mjs';
import { clean, guarded, isThere, repoKnown, repoNow } from './repos.mjs';
import { UNNAMED, folderName, listChats, present } from './store.mjs';

const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const short = (repo) => repo.split('/').pop(), same = (a, b) => a.toLowerCase() === b.toLowerCase();
const TEMP = [os.tmpdir(), '/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders'];
/** Folders that stand for nothing: your home folder and those around it, this app's own ones, and temporary ones. The sample data as a whole is in a temporary folder, though. */
export const nowhere = (folder, { home = HOME, data = DATA_DIR } = {}) => inside(home, folder) || inside(folder, data) || TEMP.some((t) => inside(folder, t) && !inside(data, t));

// ---- The place of a chat ----
// A place is written like “repo:owner/name”, “folder:/where/it/is” or “claude:<its id there>”, and as nothing if a chat belongs nowhere.
const repoKey = (repo) => `repo:${repo.toLowerCase()}`, folderKey = (folder) => `folder:${folder}`;
const kindOf = (key) => key.slice(0, key.indexOf(':'));
/** What your own projects stand for. same: each of their places → the first place of that project, which counts for all. ids: this first one → the project. folders: theirs, the innermost first. */
let yours = { same: new Map(), ids: new Map(), folders: [] };
const mainPlace = (key) => yours.same.get(key) || key;
const memo = new Map();
/** What a project of yours stands for: its repository, its folder, its project on a website. */
function placesOf(r) {
  const k = r.path && repoKnown(r.path);
  return [r.repo && repoKey(r.repo), k?.repo && k.root === r.path && repoKey(k.repo), r.path && folderKey(r.path), r.key].filter(Boolean);
}
function ready() {
  memo.clear();
  yours = { same: new Map(), ids: new Map(), folders: [] };
  // If you have two for the same place, the older one stands for it.
  for (const r of q('SELECT id, path, repo, key FROM projects WHERE auto IS NULL ORDER BY created_at').all()) {
    const mine = placesOf(r).filter((p) => !yours.same.has(p));
    for (const p of mine) yours.same.set(p, mine[0]);
    if (mine.length) yours.ids.set(mine[0], r.id);
    if (r.path && !inside(HOME, r.path)) yours.folders.push(r.path);
  }
  yours.folders.sort((a, b) => b.length - a.length);
}
function placeOf(repo, cwd, key) {
  const id = `${repo}\n${cwd}\n${key}`;
  let place = memo.get(id);
  if (place !== undefined) return place;
  const k = !repo && cwd && repoKnown(cwd), folder = !repo && cwd && (k?.root || clean(cwd)), around = folder && yours.folders.find((f) => inside(folder, f)), app = key && inApps().get(key);
  place = repo || k?.repo ? repoKey(repo || k.repo) : around ? folderKey(around) : app && app.folders.length !== 1 ? key
    : folder && (yours.same.has(folderKey(folder)) || !nowhere(folder)) ? folderKey(folder) : app ? placeOfApp(app) : key || '';
  memo.set(id, (place = mainPlace(place)));
  return place;
}
db.function('place_of', { deterministic: true }, placeOf);

// ---- Projects in the apps on this computer ----
// Codex, Antigravity and Cowork have projects too. One with a single folder is that folder, under the name you gave it there. Every other one stands for itself, with its chats that aren't in a repository.
let apps = null;
const inApps = () => (apps ??= new Map(Object.values(kvGet('app-projects') || {}).flat().map((p) => [p.key, p])));
const placeOfApp = (p) => (p.folders.length === 1 && placeOf(null, p.folders[0], null)) || p.key;
const APP = { codex: 'Codex', antigravity: 'Antigravity', cowork: 'Cowork' };
/** The app that a project is in, or null. */
export const appOf = (key) => APP[inApps().get(key)?.app] || null;
/** Everything that one of these apps has right now: [{ key, name, folders, instructions, chats }]. chats: the ones of this project by their id here, if they don't know it themselves. */
export function noteApp(app, list) {
  const all = kvGet('app-projects') || {}, now = list.filter((p) => p.name || p.folders.length === 1).map(({ chats, ...p }) => ({ ...p, app }));
  tx(() => {
    for (const { key, chats } of list) if (chats) {
      q('UPDATE chats SET project_key = NULL WHERE project_key = ? AND id NOT IN (SELECT value FROM json_each(?))').run(key, JSON.stringify(chats));
      for (const id of chats) q('UPDATE chats SET project_key = ? WHERE id = ? AND project_key IS NOT ?').run(key, id, key);
    }
  });
  if (JSON.stringify(all[app] || []) === JSON.stringify(now)) return;
  kvSet('app-projects', { ...all, [app]: now }); apps = null;
  emit('projects'); emit('chats');
}

// ---- Projects on the websites ----
const PAGE = { claude: (id) => `https://claude.ai/project/${encodeURIComponent(id)}`, chatgpt: (id) => `https://chatgpt.com/g/${encodeURIComponent(id)}/project`, grok: (id) => `https://grok.com/project/${encodeURIComponent(id)}` };
const pageOf = (key) => PAGE[kindOf(key)]?.(key.slice(key.indexOf(':') + 1)) || null;
/** ChatGPT's export doesn't say what a project is called. As long as nobody knows, its name is empty in the table, and this stands on the screen. */
const called = (name, kind) => name || (PROVIDERS[kind] ? `${PROVIDERS[kind].name} project` : null);
/** What the exports say about them: place → { name, about, instructions, files, quiet }. quiet: a sample that came with the account, gone: deleted there. Both are shown only if they have chats. */
let web = null;
const website = () => (web ??= new Map([...Object.entries(kvGet('claude-projects') || {}).map(([id, name]) => [`claude:${id}`, { name }]), ...Object.entries(kvGet('web-projects') || {})]));
/** Remembers projects from an export: [{ key, name, about, instructions, files, quiet }]. One without a name was deleted there, so what an earlier export said about it stays for its chats. */
export function noteProjects(list) {
  if (!list.length) return;
  const all = kvGet('web-projects') || {};
  for (const { key, ...p } of list) all[key] = p.name ? p : { ...all[key], gone: true };
  kvSet('web-projects', all); web = null;
}
const aboutProject = (key) => { const { about, instructions, files } = website().get(key) || inApps().get(key) || {}; return about || instructions || files?.length ? { about: about || '', instructions: instructions || '', files: files || [] } : null; };

/** Chats that an older version of this app imported know their project only by its name, or by its id if the name wasn't known. */
export function fillKeys() {
  if (kvGet('project-keys')) return;
  tx(() => {
    const names = Object.entries(kvGet('claude-projects') || {});
    for (const { project } of q("SELECT DISTINCT project FROM chats WHERE source = 'claude-export' AND project IS NOT NULL AND project_key IS NULL").all()) {
      const ids = project.startsWith(UNNAMED) ? [project.slice(UNNAMED.length)] : names.filter(([, name]) => name === project).map(([id]) => id);
      q("UPDATE chats SET project_key = ? WHERE source = 'claude-export' AND project = ? AND project_key IS NULL").run(`claude:${ids.length === 1 ? ids[0] : `name:${project}`}`, project);
    }
    kvSet('project-keys', 1);
  });
}

// ---- Projects that are there by themselves ----
/** Where a project went that is part of another one now. An open page may still ask for the old one. */
const moved = new Map();
export const nowAt = (id) => (moved.has(id) ? nowAt(moved.get(id)) : id);
function merge(from, to) {
  q('UPDATE rooms SET project_id = ? WHERE project_id = ?').run(to, from);
  q('UPDATE courses SET projects = REPLACE(projects, ?, ?) WHERE INSTR(projects, ?)').run(from, to, from);
  q('DELETE FROM projects WHERE id = ?').run(from);
  moved.set(from, to);
}

/** Whether a folder exists. One that nobody looked at yet is looked at in a moment, if it may be. */
function seen(folder) {
  const there = isThere(folder);
  if (there === null) repoNow(folder);
  return there;
}
/** Every place with chats, the one used last first: key → { key, name, repo, path, there, url, chats, at }. Then the projects in the apps and on the websites without any. */
function placesNow(rows) {
  const places = new Map(), sites = website();
  for (const r of rows) {
    const key = r.place, kind = kindOf(key);
    if (!key) continue;
    const p = places.get(key) || places.set(key, { key, name: null, repo: null, path: null, there: null, url: null, chats: 0, at: r.at }).get(key);
    p.chats += r.n;
    if (kind === 'repo') {
      const folder = r.cwd && clean(r.cwd), k = folder && repoKnown(folder), repo = r.repo || k?.repo;
      if (!repo) continue;
      p.repo ??= repo; p.name ??= short(repo);
      // Its folder is the one used last that still exists. Where nobody may look, a session of Codex or the name says which one it is.
      if (k?.repo && same(k.repo, repo)) {
        if (!p.there && (k.there || seen(k.root))) { p.path = k.root; p.there = true; } else if (guarded(k.root) && isThere(k.root) === null) p.path ??= k.root;
      } else if (folder && !k && !p.path && guarded(folder) && isThere(folder) === null && (r.codex || same(folderName(folder), short(repo)))) p.path = folder;
    } else if (kind === 'folder') { p.path = key.slice(7); p.name = folderName(p.path); p.there = seen(p.path); }
    else if (PROVIDERS[kind]) { const w = sites.get(key), app = inApps().get(key); p.name ??= app?.name || w?.name || (r.project?.startsWith(UNNAMED) ? null : r.project); p.url = (w && !w.gone) || (kind === 'chatgpt' && !app) ? pageOf(key) : null; }
  }
  for (const app of inApps().values()) {
    const key = mainPlace(placeOfApp(app)), kind = kindOf(key), k = key !== app.key && repoKnown(app.folders[0]), folder = key !== app.key ? k?.root || clean(app.folders[0]) : null;
    if (!places.has(key) && !yours.same.has(key)) {
      const there = folder && seen(folder);
      if (there === false) continue; // its folder is gone
      places.set(key, { key, name: kind === 'repo' ? short(k.repo) : folder ? folderName(folder) : app.name, repo: kind === 'repo' ? k.repo : null, path: folder, there, url: null, chats: 0, at: null });
    }
    if (kind === 'folder' && app.name && key === folderKey(folder) && places.has(key)) places.get(key).name = app.name;
  }
  for (const [key, w] of sites) if (w.name && !w.quiet && !w.gone && !places.has(key) && !yours.same.has(key)) places.set(key, { key, name: w.name, repo: null, path: null, there: null, url: pageOf(key), chats: 0, at: null });
  return places;
}

const COLUMNS = ['name', 'path', 'repo', 'url', 'key', 'auto'];
/** Writes down what was found. Only rows that you never touched are changed here. */
function settle(places) {
  const rows = q('SELECT * FROM projects WHERE auto IS NOT NULL').all(), found = new Map(rows.map((r) => [r.key, r]));
  const put = (r, p) => {
    // The same name comes in different cases, and after a start nobody has looked at the folders yet. Neither is news.
    const known = r.repo && p.repo && same(r.repo, p.repo);
    const next = { name: known ? r.name : p.name || r.name, path: p.path || (r.path && isThere(r.path) !== false ? r.path : null), repo: known ? r.repo : p.repo, url: p.url, key: p.key, auto: kindOf(p.key) };
    const news = COLUMNS.filter((c) => next[c] !== r[c]);
    if (news.length) q(`UPDATE projects SET ${news.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...news.map((c) => next[c]), r.id);
  };
  // A folder whose repository just became known, or a repository with a new name: the project stays the same.
  for (const r of rows) if (!places.has(r.key)) {
    const to = r.path && placeOf(repoKnown(r.path)?.repo, r.path, null), other = to && (found.get(to)?.id || yours.ids.get(to));
    found.delete(r.key);
    if (other && other !== r.id) merge(r.id, other);
    else if (places.has(to)) found.set(to, r);
    else if (!r.hidden && !q('SELECT 1 FROM rooms WHERE project_id = ?').get(r.id) && !q('SELECT 1 FROM courses WHERE INSTR(projects, ?)').get(r.id)) q('DELETE FROM projects WHERE id = ?').run(r.id);
  }
  for (const p of places.values()) {
    const r = found.get(p.key), own = yours.ids.get(p.key);
    if (own) { if (r) merge(r.id, own); }
    else if (r) put(r, p);
    else q('INSERT INTO projects (id, name, path, repo, url, key, auto, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), p.name || '', p.path, p.repo, p.url, p.key, kindOf(p.key), Date.now());
  }
}

let places = new Map(); // as of the last look
/** Brings the projects up to date with the chats. Returns all of them, the one used last first. */
export function find() {
  fillKeys(); ready();
  const rows = q("SELECT repo, cwd, project_key AS key, MAX(IIF(placed, NULL, project)) AS project, MAX(source = 'codex') AS codex, COUNT(*) AS n, MAX(updated_at) AS at FROM chats WHERE message_count > 0 OR source = 'claude-cloud' GROUP BY cwd, repo, project_key ORDER BY at DESC").all();
  for (const r of rows) r.place = placeOf(r.repo, r.cwd, r.key);
  places = placesNow(rows);
  settle(places);
  const projects = q('SELECT * FROM projects WHERE hidden IS NULL ORDER BY name COLLATE NOCASE').all().map((r) => {
    const p = r.auto && places.get(r.key), there = r.path ? isThere(r.path) : null;
    if (p) return { ...r, kind: kindOf(r.key), chats: p.chats, at: p.at, there };
    // A project of yours has everything that happened in its folder, also what belongs to a repository in there.
    const mine = r.auto ? [r.key] : placesOf(r).map(mainPlace), own = rows.filter((x) => mine.includes(x.place) || (!r.auto && r.path && x.cwd && inside(clean(x.cwd) || '', r.path)));
    return { ...r, key: mine[0] || '', kind: kindOf(mine[0] || '') || 'site', chats: own.reduce((n, x) => n + x.n, 0), at: own[0]?.at || null, there };
  }).sort((a, b) => (b.at || 0) - (a.at || 0));
  // Two with the same name are told apart by whose they are.
  const shown = new Set(projects.map((p) => p.key)), all = [...projects, ...[...places.values()].filter((p) => !shown.has(p.key))], names = new Map();
  for (const x of all) if (x.name) names.set(x.name.toLowerCase(), (names.get(x.name.toLowerCase()) || 0) + 1);
  for (const x of all) x.owner = x.name && names.get(x.name.toLowerCase()) > 1 ? whose(x) : null;
  return projects.map((p) => (p.name ? p : { ...p, name: called('', p.kind), unnamed: true, hint: q('SELECT COALESCE(title, first_text) AS title FROM chats WHERE cwd IS NULL AND repo IS NULL AND project_key = ? ORDER BY updated_at DESC LIMIT 1').get(p.key)?.title || null }));
}
function whose(x) {
  const ai = PROVIDERS[kindOf(x.key)], repo = x.repo || (x.path && repoKnown(x.path)?.repo);
  return ai?.name || (repo ? repo.split('/').slice(0, -1).join('/') : x.path && folderName(path.dirname(x.path))) || null;
}

/** The project for each place, as the chats page and the weekly review sort them. The place of a chat is place_of(repo, cwd, project_key) in SQL. */
export const byPlace = () => new Map(find().filter((p) => p.key && (p.auto || yours.ids.get(p.key) === p.id)).map((p) => [p.key, p]));
/** What these projects and places (see access.mjs) cover together. projects: those that are still there. places: as place_of says it. folders: a chat that was anywhere in one of them counts, too. */
export function reach(projects, places) {
  ready();
  const own = [...new Set(projects.map(nowAt))].map((id) => q('SELECT * FROM projects WHERE id = ? AND hidden IS NULL').get(id)).filter(Boolean), dirs = places.filter((p) => p.kind === 'folder').map((p) => p.path);
  return {
    projects: own.map((r) => ({ id: r.id, name: called(r.name, kindOf(r.key || '')), path: r.path, repo: r.repo })),
    places: [...new Set([...own.flatMap((r) => (r.auto ? [r.key] : placesOf(r).map(mainPlace))), ...places.filter((p) => p.kind === 'repo').map((p) => mainPlace(repoKey(p.name))), ...dirs.map((d) => mainPlace(folderKey(d)))])],
    folders: [...new Set([...own.filter((r) => !r.auto && r.path).map((r) => r.path), ...dirs])],
  };
}

// ---- Adding and removing ----
const row = (id) => q('SELECT * FROM projects WHERE id = ?').get(nowAt(id));
/** A project that was found by itself, or that you removed, for the same repository or folder. If you add that one, it's yours from then on. */
export const foundFor = (p) => placesOf(p).map((key) => q('SELECT * FROM projects WHERE auto IS NOT NULL AND key = ?').get(key)).find(Boolean);
/** Removes a project. What would be found again in a moment is put out of sight instead, for good. Returns whether it can be brought back. */
export function dismiss(id) {
  const r = row(id);
  if (!r) return false;
  const keys = r.auto ? [r.key] : placesOf(r);
  q('UPDATE rooms SET project_id = NULL WHERE project_id = ?').run(r.id);
  if (!r.auto) { q('DELETE FROM projects WHERE id = ?').run(r.id); find(); }
  return keys.filter((key) => q('UPDATE projects SET hidden = 1 WHERE key = ? AND auto IS NOT NULL').run(key).changes).length > 0;
}
export const bringBack = (id) => { q('UPDATE projects SET hidden = NULL WHERE id = ?').run(id); };
export const removed = () => q('SELECT id, name, auto AS kind, key, repo, path FROM projects WHERE hidden IS NOT NULL ORDER BY name COLLATE NOCASE').all().filter((r) => places.has(r.key)).map((r) => ({ ...r, name: called(r.name, r.kind) }));

/** Whether a project is one of an AI's own, in its app or on its website. */
export const ofAi = (r) => !!PROVIDERS[kindOf(r.key || '')];
/** What a project's own page also shows: its kind, and what the AI knows about it. */
export function more(id) {
  const r = row(id), key = r.auto ? r.key : placesOf(r)[0] || '';
  return { kind: kindOf(key) || 'site', name: called(r.name, kindOf(key)), unnamed: !r.name, text: ofAi(r) ? aboutProject(r.key) : null };
}
/** What a project is for, in a line. */
export const purpose = (key) => website().get(key)?.about?.replace(/\s+/g, ' ').slice(0, 200) || null;

/** Which chats a project has, for listChats. */
export function chatsOf(id) {
  ready();
  const r = row(id);
  return r && (r.auto ? { places: [r.key] } : { places: [...new Set(placesOf(r).map(mainPlace))], folder: r.path });
}
/** The folders on this computer that a project's chats were in. */
export const foldersOf = (id) => { const w = chatsOf(id); return w ? q(`SELECT DISTINCT cwd FROM chats WHERE cwd IS NOT NULL AND place_of(repo, cwd, project_key) IN (${w.places.map(() => '?')})`).all(...w.places).map((r) => r.cwd) : []; };

// ---- The chats page, arranged by project ----
const KINDS = ['repo', 'folder', ...Object.keys(PROVIDERS), '']; // in this order
const FEW = 3;
/** With many sections, those further down show only their newest chat, so that a repository is quickly found. */
const fewIn = (s, i, total) => { const n = total <= 8 || i < 5 || !s.place ? FEW : 1, rest = s.n - s.busy; return rest <= n + 1 ? rest : n; };
/** One section for each place, with its newest chats. Those at work come on top of the few: the page can show them in a part of their own. open: the places that show more, and how many chats each: place → number. limit: how many sections. The filters are those of listChats. */
export function chatsByPlace({ open = new Map(), limit = 60, ...filters }) {
  const of = byPlace();
  let total = 0;
  const { groups, counts } = listChats({ ...filters, group: (base, args) => {
    const sections = db.prepare(`WITH c AS (SELECT id, status, pinned, updated_at, place_of(repo, cwd, project_key) AS place ${base})
      SELECT place, COUNT(*) AS n, SUM(status = 'working') AS busy, MAX(updated_at) AS at FROM c GROUP BY place`).all(...args);
    const rank = (s) => KINDS.indexOf(kindOf(s.place));
    total = sections.length;
    const shown = sections.sort((a, b) => rank(a) - rank(b) || (b.at || 0) - (a.at || 0)).slice(0, limit).map((s, i) => ({ ...s, few: fewIn(s, i, total) })), list = new Map(shown.map((s) => [s.place, []]));
    for (const c of db.prepare(`WITH c AS (SELECT id, status, place_of(repo, cwd, project_key) AS place, pinned, updated_at ${base}),
        n AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY place, status = 'working' ORDER BY pinned DESC, updated_at DESC) AS i FROM c), s AS (SELECT key AS k, value AS most FROM json_each(?))
      SELECT chats.*, n.status, n.place FROM n JOIN s ON s.k = n.place JOIN chats ON chats.id = n.id WHERE n.i <= s.most OR n.status = 'working' ORDER BY n.pinned DESC, n.updated_at DESC`).all(...args, JSON.stringify(Object.fromEntries(shown.map((s) => [s.place, Math.max(s.few, open.get(s.place) || 0)]))))) list.get(c.place).push(present(c));
    return shown.map((s) => {
      const p = of.get(s.place) || places.get(s.place);
      return { key: s.place, name: called(p?.name, kindOf(s.place)), owner: p?.owner || null, kind: kindOf(s.place) || null, project: of.get(s.place)?.id || null, count: s.n, few: s.few, at: s.at, chats: list.get(s.place) };
    });
  } });
  return { groups, sections: total, counts };
}
