// Projects: a folder, its GitHub repository and its Cloudflare site, with their state kept fresh.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { q } from './db.mjs';
import { emit } from './events.mjs';
import * as places from './places.mjs';

const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC;
const known = new Map(); // project id → { git, github, gitAt, githubAt, openAt, cost }
const slot = (id) => known.get(id) || known.set(id, {}).get(id);
let sites = null, sitesAt = 0;

const shape = (r) => r && { id: r.id, name: r.name, path: r.path, repo: r.repo, cloudflare: r.cf_name ? { account: r.cf_account, kind: r.cf_kind, name: r.cf_name } : null, createdAt: r.created_at };
const all = () => q('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all().map(shape);
const one = (id) => shape(q('SELECT * FROM projects WHERE id = ?').get(id));
const site = (p) => {
  if (!p.cloudflare) return null;
  const c = p.cloudflare, hit = sites?.items?.find((i) => i.kind === c.kind && i.name === c.name && i.account === c.account);
  return hit || { ...c, error: !sites ? null : sites.error || (sites.connected ? 'Cloudflare no longer lists this.' : 'Cloudflare isn’t connected.') };
};

/** Every project with the few facts its row shows. */
export const list = () => all().map((p) => {
  const { git, github } = slot(p.id), s = site(p);
  return { ...p, now: { branch: git?.branch || null, changed: git?.changed || 0, ahead: git?.ahead || 0, pulls: github?.pulls?.length ?? null, run: github?.run?.state || null, site: s && !s.error ? { state: s.state, at: s.at } : null } };
});

/** One project with everything known about it. Opening it also keeps it fresher for a while. */
export async function view(id) {
  const p = one(id);
  if (!p) return null;
  const s = slot(id);
  s.openAt = Date.now();
  // Quick answers come along right away. A slow service doesn't hold up the page: its answer arrives there by itself.
  const first = [p.path && !s.git && readGit(p), p.repo && !s.github && readGithub(p), p.cloudflare && !sites && readSites()].filter(Boolean);
  if (first.length) await Promise.race([Promise.all(first), new Promise((r) => setTimeout(r, 1.2 * SEC).unref())]);
  return { ...p, git: p.path ? s.git : null, github: p.repo ? s.github : null, site: site(p), checkedAt: Math.min(...[p.path && s.gitAt, p.repo && s.githubAt, p.cloudflare && sitesAt].filter(Boolean)) || null };
}
/** Asks every service again now, for the Reload button. */
export async function reload(id) {
  const p = one(id);
  if (p) await Promise.all([p.path && readGit(p), p.repo && readGithub(p), p.cloudflare && readSites()]);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changed = (ids) => { for (const id of ids) emit('project', { id }); emit('projects'); };
/** Tells open pages what is new. After a longer pause they also hear that nothing changed, because they show when it was last checked. */
const tell = (id, before, now, last) => { if (!same(before, now)) changed([id]); else if (Date.now() - (last || 0) > 30 * SEC) emit('project', { id }); };
const running = new Map();
/** Asks each source one question at a time. Whoever asks meanwhile gets the same answer. */
const once = (key, fn) => running.get(key) || running.set(key, fn().finally(() => running.delete(key))).get(key);

const readGit = (p) => once(`git:${p.id}`, async () => {
  const s = slot(p.id), t = Date.now(), before = s.git, last = s.gitAt;
  s.git = await places.gitInfo(p.path).catch((e) => ({ error: e.message }));
  s.gitAt = Date.now(); s.cost = s.gitAt - t;
  tell(p.id, before, s.git, last);
});
const readGithub = (p) => once(`github:${p.id}`, async () => {
  const s = slot(p.id), before = s.github, last = s.githubAt;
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

/** Called every second while the app is in view. The project on screen is asked about most often. */
export function refresh() {
  const now = Date.now(), rows = all();
  for (const p of rows) {
    const s = slot(p.id), open = now - (s.openAt || 0) < 45 * SEC;
    // Reading a very large folder takes longer, so it happens less often.
    if (p.path && now - (s.gitAt || 0) > Math.max(open ? 2 * SEC : 20 * SEC, (s.cost || 0) * 15)) readGit(p);
    const building = ['in_progress', 'queued', 'waiting', 'pending', 'requested'].includes(s.github?.run?.state);
    if (p.repo && now - (s.githubAt || 0) > PACE * (open ? (building ? 8 : 15) * SEC : building ? 30 * SEC : 2 * MIN)) readGithub(p);
  }
  const linked = rows.filter((p) => p.cloudflare), open = linked.some((p) => now - (slot(p.id).openAt || 0) < 45 * SEC);
  if (linked.length && now - sitesAt > PACE * (open || sites?.items?.some((i) => i.state === 'active') ? 15 * SEC : MIN)) readSites();
}
export const forget = () => { sites = null; sitesAt = 0; for (const s of known.values()) { s.github = null; s.githubAt = 0; } };
export const checked = () => ({ github: Math.max(0, ...[...known.values()].map((s) => s.githubAt || 0)) || null, cloudflare: sitesAt || null, folders: Math.max(0, ...[...known.values()].map((s) => s.gitAt || 0)) || null });

export async function save(b, need) {
  const old = b.id ? need(q('SELECT * FROM projects WHERE id = ?').get(b.id), 'This project no longer exists.') : null;
  const dir = b.path ? path.resolve(b.path) : null;
  if (dir) need(places.isDir(dir), 'That folder can’t be found.');
  need(dir || b.repo || b.cloudflare, 'Choose a folder, a GitHub repository or a Cloudflare project.');
  if (b.repo) need(/^[\w.-]+\/[\w.-]+$/.test(b.repo), 'That isn’t a GitHub repository name. It looks like owner/name.');
  // A folder that was cloned from GitHub already knows its repository.
  const repo = b.repo ?? (dir && !old ? (await places.gitInfo(dir).catch(() => ({}))).repo : null) ?? null;
  const name = String(b.name || (dir ? path.basename(dir) : repo ? repo.split('/')[1] : b.cloudflare.name)).trim().slice(0, 80);
  const id = old?.id || randomUUID();
  const cf = b.cloudflare || {};
  q(`INSERT INTO projects (id, name, path, repo, cf_account, cf_kind, cf_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, path = excluded.path, repo = excluded.repo, cf_account = excluded.cf_account, cf_kind = excluded.cf_kind, cf_name = excluded.cf_name`)
    .run(id, name, dir, repo || null, cf.account || null, cf.kind || null, cf.name || null, old?.created_at || Date.now());
  known.delete(id); sitesAt = 0;
  changed([id]);
  return { id };
}
export function remove(id) { q('DELETE FROM projects WHERE id = ?').run(id); known.delete(id); emit('projects'); }
export const folderOf = (id) => one(id)?.path || null;
