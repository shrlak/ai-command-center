// Projects: a folder, its GitHub repository and its Cloudflare site, with their state kept fresh. Most of them are found through your chats, see found.mjs.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { q } from './db.mjs';
import { emit } from './events.mjs';
import * as found from './found.mjs';
import * as places from './places.mjs';
import { mayLook, repoOf } from './repos.mjs';

const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
const known = new Map(); // project id → { of, git, github, gitAt, githubAt, openAt, cost }
/** What's known about a project. Another folder or repository has another state, so then it starts anew. */
const slot = (p) => { const of = `${p.path}\n${p.repo}`, s = known.get(p.id); return s?.of === of ? s : known.set(p.id, { of, openAt: s?.openAt }).get(p.id); };
let sites = null, sitesAt = 0;
/** The projects used last. Only these of the found ones are asked about by themselves. */
let recent = new Set();

const shape = (r) => r && { id: r.id, name: r.name, path: r.path, repo: r.repo, cloudflare: r.cf_name ? { account: r.cf_account, kind: r.cf_kind, name: r.cf_name } : null, createdAt: r.created_at, auto: !!r.auto, key: r.key, web: found.ofAi(r) && !found.appOf(r.key) ? r.key.split(':')[0] : null, app: found.appOf(r.key), url: r.url };
const all = () => q('SELECT * FROM projects WHERE hidden IS NULL').all().map(shape);
const one = (id) => shape(q('SELECT * FROM projects WHERE id = ? AND hidden IS NULL').get(found.nowAt(id)));
const onGithub = (repo) => /^[\w.-]+\/[\w.-]+$/.test(repo || ''); // the names of all others start with their server
const site = (p) => {
  if (!p.cloudflare) return null;
  const c = p.cloudflare, hit = sites?.items?.find((i) => i.kind === c.kind && i.name === c.name && i.account === c.account);
  return hit || { ...c, error: !sites ? null : sites.error || (sites.connected ? 'Cloudflare no longer lists this.' : 'Cloudflare isn’t connected.') };
};

/**
 * Every project with the few facts its row shows, the one used last first. kind: repo, folder, claude, chatgpt, gemini or site (at Cloudflare only). web: the AI on whose website it is, too.
 * there: false if its folder is gone. hint: a title from it, if nobody knows its name. about: what it's for.
 */
export function list() {
  const projects = found.find();
  recent = new Set(projects.filter((p) => p.auto && (p.path || p.repo)).slice(0, 10).map((p) => p.id));
  return projects.map((r) => {
    // Nobody asks about the other found ones, so what was seen when you had one open doesn't stay true for long.
    const p = shape(r), s = site(p), seen = slot(p), late = (at) => r.auto && Date.now() - at > HOUR, git = late(seen.gitAt) ? null : seen.git, github = late(seen.githubAt) ? null : seen.github;
    return { ...p, kind: r.kind, owner: r.owner, chats: r.chats, at: r.at, there: r.there, ...(p.web && { unnamed: !!r.unnamed, hint: r.hint, about: found.purpose(r.key) }), now: { branch: git?.branch || null, changed: git?.changed || 0, ahead: git?.ahead || 0, pulls: github?.pulls?.length ?? null, run: github?.run?.state || null, site: s && !s.error ? { state: s.state, at: s.at } : null } };
  });
}

/** One project with everything known about it. Opening it also keeps it fresher for a while. */
export async function view(id) {
  let p = one(id);
  if (!p) return null;
  const soon = (job) => Promise.race([job, new Promise((r) => setTimeout(r, 1.2 * SEC).unref())]);
  // You opened this project, so its folders may be looked at wherever they are. That can tell which repository they belong to.
  if (!slot(p).openAt) { slot(p).openAt = Date.now(); await soon(lookInto(p)); found.find(); p = one(id) || p; }
  const s = slot(p), github = onGithub(p.repo);
  s.openAt = Date.now();
  // Quick answers come along right away. A slow service doesn't hold up the page: its answer arrives there by itself.
  const first = [p.path && !s.git && readGit(p), github && !s.github && readGithub(p), p.cloudflare && !sites && readSites()].filter(Boolean);
  if (first.length) await soon(Promise.all(first));
  return { ...p, ...found.more(p.id), git: p.path ? s.git : null, github: github ? s.github : null, site: site(p), checkedAt: Math.min(...[p.path && s.gitAt, github && s.githubAt, p.cloudflare && sitesAt].filter(Boolean)) || null };
}
/** Finds out which repository the folders of a project belong to. */
const lookInto = (p) => Promise.all([p.path, ...found.foldersOf(p.id)].filter(Boolean).map((f) => repoOf(f, { open: true }))).then(() => { found.find(); emit('projects'); });
/** Asks every service again now, for the Reload button. */
export async function reload(id) {
  const p = one(id);
  if (p) await Promise.all([lookInto(p), p.path && readGit(p), onGithub(p.repo) && readGithub(p), p.cloudflare && readSites()]);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changed = (ids) => { for (const id of ids) emit('project', { id }); emit('projects'); };
/** Tells open pages what is new. After a longer pause they also hear that nothing changed, because they show when it was last checked. */
const tell = (id, before, now, last) => { if (!same(before, now)) changed([id]); else if (Date.now() - (last || 0) > 30 * SEC) emit('project', { id }); };
const running = new Map();
/** Asks each source one question at a time. Whoever asks meanwhile gets the same answer. */
const once = (key, fn) => running.get(key) || running.set(key, fn().finally(() => running.delete(key))).get(key);

const isOpen = (s) => Date.now() - (s.openAt || 0) < 45 * SEC;
const readGit = (p) => once(`git:${p.id}`, async () => {
  const s = slot(p), t = Date.now(), before = s.git, last = s.gitAt;
  // Where the app may not look by itself, what it saw last is soon no longer true.
  s.git = isOpen(s) || await mayLook(p.path) ? await places.gitInfo(p.path).catch((e) => ({ error: e.message })) : null;
  s.gitAt = Date.now(); s.cost = s.gitAt - t;
  tell(p.id, before, s.git, last);
});
const readGithub = (p) => once(`github:${p.id}`, async () => {
  const s = slot(p), before = s.github, last = s.githubAt;
  const next = await places.repoInfo(p.repo).catch((e) => ({ error: e.message }));
  s.githubAt = Date.now();
  // A moment without internet shouldn't blank out what is already on the screen.
  s.github = next.error && before && !before.error ? { ...before, late: next.error } : next;
  tell(p.id, before, s.github, last);
});
const readSites = () => once('sites', async () => {
  const before = sites, last = sitesAt, linked = all().filter((p) => p.cloudflare), next = await places.cloudflare(true);
  sitesAt = Date.now();
  const bare = (x) => x && { ...x, at: 0 };
  sites = next.error && before?.items ? { ...before, late: next.error } : next;
  if (!same(bare(before), bare(sites))) emit('cloudflare');
  for (const p of linked) tell(p.id, bare(before), bare(sites), last);
});

/** Called every second while the app is in view. The project on screen is asked about most often, then those you added. GitHub answers 5,000 questions an hour, and every look asks three. */
export function refresh() {
  const now = Date.now(), rows = all();
  for (const p of rows) {
    const s = slot(p), open = isOpen(s), calm = p.auto && !open;
    if (calm && !recent.has(p.id)) continue;
    // Reading a very large folder takes longer, so it happens less often.
    if (p.path && now - (s.gitAt || 0) > (calm ? PACE * 15 * MIN : Math.max(open ? 2 * SEC : 20 * SEC, (s.cost || 0) * 15))) readGit(p);
    const building = ['in_progress', 'queued', 'waiting', 'pending', 'requested'].includes(s.github?.run?.state);
    if (onGithub(p.repo) && now - (s.githubAt || 0) > PACE * (calm ? 15 * MIN : open ? (building ? 8 : 15) * SEC : building ? 30 * SEC : 2 * MIN)) readGithub(p);
  }
  const linked = rows.filter((p) => p.cloudflare), open = linked.some((p) => isOpen(slot(p)));
  if (linked.length && now - sitesAt > PACE * (open || sites?.items?.some((i) => i.state === 'active') ? 15 * SEC : MIN)) readSites();
}
export const forget = () => { sites = null; sitesAt = 0; for (const s of known.values()) { s.github = null; s.githubAt = 0; } };
export const checked = () => ({ github: Math.max(0, ...[...known.values()].map((s) => s.githubAt || 0)) || null, cloudflare: sitesAt || null, folders: Math.max(0, ...[...known.values()].map((s) => s.gitAt || 0)) || null });

export async function save(b, need) {
  const old = b.id ? need(q('SELECT * FROM projects WHERE id = ?').get(found.nowAt(b.id)), 'This project no longer exists.') : null;
  // What isn't mentioned stays as it is.
  if (old) b = { path: old.path, repo: old.repo, cloudflare: shape(old).cloudflare, ...b };
  const dir = b.path ? path.resolve(b.path) : null;
  if (dir && dir !== old?.path) need(places.isDir(dir), 'That folder can’t be found.');
  need(dir || b.repo || b.cloudflare || (old && found.ofAi(old)), 'Choose a folder, a GitHub repository or a Cloudflare project.');
  if (b.repo && b.repo !== old?.repo) need(onGithub(b.repo), 'That isn’t a GitHub repository name. It looks like owner/name.');
  // A folder that was cloned from GitHub already knows its repository.
  const at = dir && await repoOf(dir, { open: true }), own = at?.root === dir ? at.repo : null;
  const repo = (b.repo ?? (dir && !old ? own : null)) || null;
  const name = String(b.name || (dir ? path.basename(dir) : repo ? repo.split('/').pop() : b.cloudflare?.name || old?.name || '')).trim().slice(0, 80);
  // What you add may have been found already, or removed by you once. Then it's that one, and what you change is yours.
  const row = old || found.foundFor({ path: dir, repo }), id = row?.id || randomUUID();
  const cf = b.cloudflare || {};
  q(`INSERT INTO projects (id, name, path, repo, cf_account, cf_kind, cf_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, path = excluded.path, repo = excluded.repo, cf_account = excluded.cf_account, cf_kind = excluded.cf_kind, cf_name = excluded.cf_name, auto = NULL, hidden = NULL`)
    .run(id, name, dir || (!old && row?.path) || null, repo, cf.account || null, cf.kind || null, cf.name || null, row?.created_at || Date.now());
  if (!row || !found.ofAi(row)) q('UPDATE projects SET key = NULL, url = NULL WHERE id = ?').run(id);
  known.delete(id); sitesAt = 0;
  changed([id]);
  return { id };
}
/** Google's export says nothing about notebooks. The projects page says so to those who have chats from there. */
export const fromGemini = () => !!q("SELECT 1 FROM chats WHERE source IN ('gemini-export', 'gemini-live') LIMIT 1").get();
/** Returns whether the project can be brought back. */
export function remove(id) { const back = found.dismiss(id); known.delete(id); emit('projects'); return { back }; }
export function restore(id) { found.bringBack(id); emit('projects'); return {}; }
