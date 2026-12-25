// Which repository a folder belongs to. Git's own files say so. No program is started for it, and nothing waits for the answer.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { kvGet, kvSet, q, tx } from './db.mjs';
import { emit } from './events.mjs';
import { repoName } from './places.mjs';
import { mainFolder } from './store.mjs';

const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;

// ---- Where the app may look ----
const ASKED = ['Desktop', 'Documents', 'Downloads', 'Library/Mobile Documents', 'Library/CloudStorage', 'Library/Containers', 'Library/Group Containers'];
const MAC = process.platform === 'darwin' || !!process.env.ACC_GUARD; // the tests check this rule on other systems too
const plain = (p) => path.normalize(p).normalize('NFC').toLowerCase().replace(/^\/system\/volumes\/data(?=\/)/, '').replace(/(?<=.)\/+$/, '');
/**
 * macOS asks you before an app may look into these places, even if it only wants to know whether something is there.
 * So nothing in this app looks there by itself. It may once you opened that very folder's project, because then you know what the question is about.
 */
export function guarded(folder, { home = HOME, mac = MAC } = {}) {
  if (!mac || !folder) return false;
  const p = `${plain(folder)}/`;
  return p.startsWith('/volumes/') || ASKED.some((d) => p.startsWith(`${plain(path.join(home, d))}/`));
}

// ---- Reading Git's files ----
const SHUT = Symbol('not without you');
/** Where a path really leads, or null if nothing is there. Links are followed one by one, so none of them leads into a guarded place unnoticed. */
async function real(p, open) {
  let at = path.parse(p).root, links = 0;
  const steps = (s) => s.slice(path.parse(s).root.length).split(path.sep).filter(Boolean), todo = steps(p);
  while (todo.length) {
    const next = path.join(at, todo.shift());
    if (!open && guarded(next)) throw SHUT;
    let s;
    try { s = await fs.promises.lstat(next); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
    if (!s.isSymbolicLink()) { at = next; continue; }
    if (++links > 40) return null;
    const to = path.resolve(at, await fs.promises.readlink(next));
    at = path.parse(to).root; todo.unshift(...steps(to));
  }
  return at;
}
/** A small text file, or null. */
async function text(p, open) {
  const file = await real(p, open), s = file && await fs.promises.lstat(file);
  return s?.isFile() && s.size < 1024 ** 2 ? fs.promises.readFile(file, 'utf8') : null;
}

/** The address of the remote “origin”, or of the only one there is. */
export function remoteIn(config) {
  const urls = new Map();
  let name = null;
  for (const line of config.split('\n')) {
    const head = /^\s*\[\s*([^\s\]"]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (head) name = head[1].toLowerCase() === 'remote' && head[2] ? head[2] : null;
    const url = name && /^\s*(?:\[[^\]]*\]\s*)?url\s*=\s*(?:"([^"]*)"|([^#;]*))/i.exec(line);
    if (url && !urls.has(name)) urls.set(name, (url[1] ?? url[2]).trim());
  }
  return urls.get('origin') ?? (urls.size === 1 ? [...urls.values()][0] : null);
}

/** What the “.git” in a folder says: { repo, root }, or null if there is none. */
async function gitIn(dir, open) {
  const at = await real(path.join(dir, '.git'), open);
  if (!at) return null;
  let git = at, root = dir;
  if ((await fs.promises.lstat(at)).isFile()) {
    // A worktree or a submodule has a file that names its place in the “.git” of the main folder. For a worktree, that name alone says which folder it is.
    const to = /^gitdir:\s*(.+?)\s*$/m.exec(await text(at, open) || '')?.[1];
    if (!to) return null;
    git = path.resolve(path.dirname(at), to);
    const main = /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(git)?.[1];
    if (main) { root = main; if (!open && guarded(main)) return { repo: null, root }; }
    const common = (await text(path.join(git, 'commondir'), open))?.trim(); // what a worktree shares with the main folder
    if (common) git = path.resolve(git, common);
  }
  const config = await text(path.join(git, 'config'), open);
  return config === null && git === at ? null : { repo: repoName(remoteIn(config || '')), root };
}

const HOMES = new Set([HOME, (() => { try { return fs.realpathSync(HOME); } catch { return HOME; } })()]);
async function look(folder, open) {
  const there = await real(folder, open) !== null;
  for (let dir = folder; ;) {
    const git = await gitIn(dir, open);
    if (git) return { ...git, there: true };
    const up = path.dirname(dir);
    // Some keep the settings in their home folder in a repository. The folders in there aren't part of that one.
    if (HOMES.has(dir) || HOMES.has(up) || up === dir) return { repo: null, root: null, there };
    dir = up;
  }
}

/** Whether a folder may be looked at without you: neither it nor what its links and its “.git” lead to is in a guarded place. */
export async function mayLook(folder) {
  if (guarded(folder)) return false;
  try { return !guarded((await look(folder, false)).root); } catch (e) { return e !== SHUT; }
}

// ---- What's known ----
/** folder → { repo, root, there }. root: its main folder. there: whether it exists, null if nobody looked. What was found once stays, so a folder that's gone keeps its repository. */
const known = new Map(Object.entries(kvGet('folders') || {}).map(([f, [repo, root]]) => [f, { repo, root, there: null }]));
const lookedAt = new Map(), running = new Map();
const NEXT = String.fromCharCode(path.sep.charCodeAt(0) + 1); // every path in a folder is between the folder with “/” and the folder with this

/** Tools whose chats have a folder on this computer. */
const FOLDERED = `'claude-code', 'codex', 'antigravity', 'cowork', 'grok'`;
/** Gives the chats of a folder its repository, also those in its worktrees. A mere note doesn't replace what a chat has. */
function hand(folder, repo, note = false) {
  let n = 0;
  for (const f of [folder, ...[...known].filter(([, k]) => k.root === folder && !k.repo).map(([x]) => x)]) {
    const trees = `${f}${path.sep}.claude${path.sep}worktrees`;
    n += q(`UPDATE chats SET repo = ? WHERE ${note ? 'repo IS NULL AND ? IS NOT NULL' : 'repo IS NOT ?'} AND source IN (${FOLDERED}) AND (cwd = ? OR (cwd > ? AND cwd < ?))`)
      .run(repo, repo, f, trees + path.sep, trees + NEXT).changes;
  }
  return n;
}
/** Remembers what a look found. Returns how many chats have a new repository. */
function learn(folder, now) {
  const was = known.get(folder), next = { repo: now.repo || was?.repo || null, root: now.root || was?.root || null, there: now.there };
  known.set(folder, next);
  if (next.repo !== (was?.repo || null) || next.root !== (was?.root || null)) kvSet('folders', Object.fromEntries([...known].filter(([, k]) => k.repo || k.root).map(([f, k]) => [f, [k.repo, k.root]])));
  const repo = repoKnown(folder)?.repo;
  if (!repo) return 0;
  // Where nobody may look, the folders in this one take part in what was found here.
  const inside = guarded(folder) ? q('SELECT DISTINCT cwd FROM chats WHERE repo IS NULL AND cwd > ? AND cwd < ?').all(folder + path.sep, folder + NEXT).map((r) => clean(r.cwd)).filter((f) => !known.has(f)) : [];
  return [folder, ...inside].reduce((n, f) => n + hand(f, repo), 0);
}

const LONGEST = 5 * SEC; // a disk in the network that doesn't answer
/** Looks at a folder now, unless that's happening already. */
function lookAt(folder, open) {
  const key = `${open}${folder}`;
  if (running.has(key)) return running.get(key);
  lookedAt.set(folder, Date.now());
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(fail, LONGEST, SHUT); timer.unref(); });
  const job = Promise.race([look(folder, open), late]).then((now) => learn(folder, now))
    // A folder that can't be read says nothing. What was known about it stays.
    .catch((e) => { if (e !== SHUT && !e?.syscall) console.error(e); return 0; }).finally(() => { clearTimeout(timer); running.delete(key); });
  running.set(key, job);
  return job;
}

const due = (folder, after = MIN) => Date.now() - (lookedAt.get(folder) || 0) > after * PACE;
export const clean = (folder) => { const f = mainFolder(folder).replace(/(?<=[^\\/:])[\\/]+$/, ''); return f && path.isAbsolute(f) ? f : null; };

/**
 * The repository of a folder: { repo, root, there }, or null. repo is null if it has no address on the internet, root is its main folder.
 * open: you opened this folder yourself, so a guarded place may be looked at too.
 */
export async function repoOf(folder, { open = false } = {}) {
  const f = clean(folder);
  if (!f) return null;
  if ((open ? due(f, SEC) : due(f, 10 * MIN) && !guarded(f)) && await lookAt(f, open)) emit('chats');
  return repoKnown(f);
}
/** The same without looking: what's known by now. A folder that may not be looked at is part of the repository around it, if you opened that one. */
export function repoKnown(folder) {
  const f = clean(folder);
  let k = known.get(f);
  for (let d = f; d && !k && guarded(d); d = path.dirname(d)) k = known.get(d);
  return k && (k.repo || k.root) ? { repo: k.repo || known.get(k.root)?.repo || null, root: k.root || f, there: k.there } : null;
}
/** Whether a folder exists. Null if nobody looked. */
export const isThere = (folder) => known.get(clean(folder))?.there ?? null;

const waiting = new Set();
let busy = null;
async function lookAll() {
  let n = 0, told = Date.now();
  for (const f of waiting) {
    waiting.delete(f); n += await lookAt(f, false);
    if (n && Date.now() - told > SEC) { emit('chats'); n = 0; told = Date.now(); }
  }
  if (n) emit('chats');
}
function soon(folder) {
  waiting.add(folder);
  busy ??= new Promise((go) => setImmediate(go)).then(lookAll).catch((e) => console.error(e)).finally(() => { busy = null; if (waiting.size) soon([...waiting][0]); });
}
/** Waits until every folder that was asked about has been looked at. */
export const looked = async () => { while (busy) await busy; };

/** Codex notes with every session which repository its folder is in. That holds for the other chats of this folder too, as long as nobody looked. */
const noteOf = (folder) => q("SELECT repo FROM chats WHERE source = 'codex' AND cwd = ? AND repo IS NOT NULL ORDER BY updated_at DESC LIMIT 1").get(folder)?.repo;
/**
 * For a chat that was just read: the repository of its folder, or undefined. A folder that nobody looked at yet is looked at in a moment, and its chats hear of it then.
 * note: the repository that the session itself says its folder is in.
 */
export function repoNow(folder, note) {
  const f = clean(folder);
  if (!f) return note || undefined;
  if (due(f) && !guarded(f)) soon(f);
  const k = repoKnown(f);
  if (k?.repo) return k.repo;
  if (note) hand(f, note, true);
  return note || noteOf(f) || (k && noteOf(k.root)) || undefined;
}
/** A repository that a chat only worked with. It counts for this chat if nothing else says where it belongs. Returns whether it did. */
export const repoHint = (id, repo) => q('UPDATE chats SET repo = ? WHERE id = ? AND repo IS NULL').run(repo, id).changes > 0;

/** Chats that are here already get their repository too. clues: read, once, what the sessions of the other chats say about it. */
export async function startRepos(...clues) {
  const all = () => new Set(q(`SELECT cwd FROM chats WHERE cwd IS NOT NULL AND source IN (${FOLDERED}) GROUP BY cwd ORDER BY MAX(updated_at) DESC`).all().map((r) => clean(r.cwd)).filter(Boolean));
  let n = 0;
  tx(() => { for (const f of all()) { const repo = repoKnown(f)?.repo; if (repo) n += hand(f, repo); if (!guarded(f)) soon(f); } });
  if (n) emit('chats');
  setInterval(() => { for (const f of all()) if (!guarded(f)) soon(f); }, 6 * HOUR).unref();
  await looked();
  if (kvGet('repo-clues')) return;
  n = 0;
  for (const read of clues) n += await read();
  kvSet('repo-clues', 1);
  if (n) emit('chats');
}
