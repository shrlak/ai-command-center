// What a group works with: folders on this computer, GitHub repositories, and what you have at Cloudflare. As many of each as you like.
// Every AI reads files, so each of them becomes a folder: a repository its copy on this computer, and a Worker its code and what Cloudflare says about it.
import fs from 'node:fs';
import path from 'node:path';
import { findBin, run } from './cli.mjs';
import { DATA_DIR, settings } from './config.mjs';
import { q } from './db.mjs';
import { REPO, cf, cfFiles, changesIn, githubToken, isDir } from './places.mjs';

/** More than anyone picks by hand. It keeps “Select all” from filling the disk. */
export const MOST = 100;
export const CF_KINDS = { worker: 'Worker', pages: 'Pages site', d1: 'database', r2: 'bucket' };
export const keyOf = (p) => (p.kind === 'folder' ? `folder:${p.path}` : p.kind === 'repo' ? `repo:${p.name.toLowerCase()}` : `cloudflare:${p.account}:${p.type}:${p.name}`);
const text = (s, most = 200) => (typeof s === 'string' && s.length <= most && !/[\u0000-\u001f\u007f]/.test(s) ? s.trim() : '');

/** Only what this app knows how to open, each of them once. */
export function cleanPlaces(list) {
  const out = new Map();
  for (const p of Array.isArray(list) ? list : []) {
    let c = null;
    if (p?.kind === 'folder') { const at = text(p.path, 2000); if (!at || !path.isAbsolute(at)) throw new Error('Pick a folder on this computer.'); c = { kind: 'folder', path: path.resolve(at), name: text(p.name) || path.basename(path.resolve(at)) || at }; }
    else if (p?.kind === 'repo') { if (!REPO.test(text(p.name))) throw new Error('That isn’t a GitHub repository name.'); c = { kind: 'repo', name: p.name.trim() }; }
    else if (p?.kind === 'cloudflare') { if (!Object.hasOwn(CF_KINDS, p.type) || !/^[\da-z]{1,64}$/i.test(p.account || '') || !text(p.name) || /[/\\]|^\.+$/.test(p.name)) throw new Error('Pick something from your Cloudflare account.'); c = { kind: 'cloudflare', account: p.account, type: p.type, name: text(p.name) }; }
    if (c) out.set(keyOf(c), c);
  }
  if (out.size > MOST) throw new Error(`A group can work with up to ${MOST} places. Pick fewer.`);
  return [...out.values()];
}
/** Everything that belongs to a project, from its row. */
export function placesOf(project) {
  if (!project) return [];
  return cleanPlaces([project.path ? { kind: 'folder', path: project.path, name: project.name } : project.repo && REPO.test(project.repo) && { kind: 'repo', name: project.repo }, project.cf_name && { kind: 'cloudflare', account: project.cf_account, type: project.cf_kind, name: project.cf_name }].filter(Boolean));
}
/** The project these places belong to, so the group shows up there. */
export function projectOf(places) {
  for (const p of places) {
    const r = p.kind === 'folder' ? q('SELECT id FROM projects WHERE path = ? AND hidden IS NULL').get(p.path) : p.kind === 'repo' ? q('SELECT id FROM projects WHERE lower(repo) = ? AND hidden IS NULL').get(p.name.toLowerCase()) : null;
    if (r) return r.id;
  }
  return null;
}

// ---- GitHub repositories ----
const COPIES = path.join(DATA_DIR, 'repos'), GIT = process.env.ACC_GITHUB_GIT || 'https://github.com';
const FROM = 'credential.https://github.com.helper';
const quoted = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
/** How git signs in to GitHub, without the token being written down anywhere: not in a command, and not in the copy's settings. */
const signIn = (helper) => { const n = Number(process.env.GIT_CONFIG_COUNT) || 0; return { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: String(n + 2), [`GIT_CONFIG_KEY_${n}`]: FROM, [`GIT_CONFIG_VALUE_${n}`]: '', [`GIT_CONFIG_KEY_${n + 1}`]: FROM, [`GIT_CONFIG_VALUE_${n + 1}`]: helper }; };
const BY_TOKEN = '!f() { test "$1" = get && printf "username=x-access-token\\npassword=%s\\n" "$GH_TOKEN"; }; f';
async function git(cwd, args, env, timeout = 60_000, signal) {
  const bin = findBin('git');
  if (!bin) throw new Error('Git isn’t installed on this computer.');
  const r = await run(bin, ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env, timeout, signal });
  if (r.code !== 0) throw new Error(/not found|does not (exist|appear)|could not read (username|from remote)/i.test(r.stderr) ? 'GitHub doesn’t have it, or your sign-in can’t open it.' : /could not resolve|unable to access|timed out/i.test(r.stderr) ? 'GitHub can’t be reached right now.' : (r.stderr.trim().split('\n').at(-1) || 'Git couldn’t get it.').replace(/^(fatal|error): /i, '').slice(0, 200));
  return r.stdout.trim();
}
/** Where the work in a place happens, so two that would get in each other's way can be told. */
export const spotOf = (p) => (p.kind === 'folder' ? p.path : p.kind === 'repo' ? folderOf(p.name) || copyOf(p.name) : keyOf(p));
const fresh = new Map(), FRESH = 5 * 60_000; // what was brought up to date when
/** The folder you already have it in, or else a copy of the app's own. */
export const folderOf = (name) => q('SELECT path FROM projects WHERE lower(repo) = ? AND path IS NOT NULL AND hidden IS NULL ORDER BY id').all(name.toLowerCase()).map((r) => r.path).find(isDir) || null;
export const copyOf = (name) => path.join(COPIES, ...name.toLowerCase().split('/'));
async function repo({ name }, signal) {
  const mine = folderOf(name);
  if (mine) return { path: mine, copy: false };
  const dir = copyOf(name);
  if (Date.now() - (fresh.get(dir) || 0) < FRESH && isDir(dir)) return { path: dir, copy: true };
  const token = await githubToken().catch(() => null), env = token ? { GH_TOKEN: token, ...signIn(BY_TOKEN) } : { GIT_TERMINAL_PROMPT: '0' };
  if (!isDir(path.join(dir, '.git'))) {
    // Next to its place first, so a copy that was cut off never looks finished.
    const part = `${dir}.part-${process.pid}`;
    fs.rmSync(part, { recursive: true, force: true }); fs.mkdirSync(path.dirname(dir), { recursive: true });
    try { await git(path.dirname(dir), ['clone', '--quiet', '--depth', '50', `${GIT}/${name}.git`, part], env, 5 * 60_000, signal); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(part, dir); } finally { fs.rmSync(part, { recursive: true, force: true }); }
  } else {
    // Work that isn't at GitHub yet stays as it is. Only a copy without any moves on.
    try { await git(dir, ['fetch', '--quiet', 'origin'], env, 2 * 60_000, signal); if (!(await git(dir, ['status', '--porcelain']))) await git(dir, ['merge', '--quiet', '--ff-only', '@{u}']); } catch (e) { return { path: dir, copy: true, old: e.message }; }
  }
  fresh.set(dir, Date.now());
  return { path: dir, copy: true };
}
/** So “git push” and “gh” work in the step that carries the work out. */
function githubEnv() {
  const saved = settings().githubToken, gh = findBin('gh');
  return saved ? { GH_TOKEN: saved, ...signIn(BY_TOKEN) } : gh ? signIn(`!${quoted(gh)} auth git-credential`) : {};
}

// ---- Cloudflare ----
const SEEN = path.join(DATA_DIR, 'cloudflare');
const day = (t) => { const d = new Date(t); return Number.isNaN(+d) ? 'unknown' : d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; };
const table = (rows) => rows.map((r) => `- ${r}`).join('\n') || '- none';
/** What Cloudflare says about one of your things, as text. Values of variables and secrets are never among it, only their names. */
const READ = {
  async worker(at, name, add) {
    await add('Bindings and settings', async () => { const s = await cf(`${at}/workers/scripts/${name}/settings`); return `${table((s.bindings || []).map((b) => `${b.name} (${b.type}${b.type === 'd1' || b.type === 'r2_bucket' || b.type === 'kv_namespace' ? `: ${b.bucket_name || b.database_name || b.id || b.namespace_id || ''}` : ''})`))}\n\nCompatibility date: ${s.compatibility_date || 'not set'}`; });
    await add('Last deployments', async () => table(((await cf(`${at}/workers/scripts/${name}/deployments`)).deployments || []).slice(0, 10).map((d) => `${day(d.created_on)}, from ${d.source || 'unknown'}`)));
    await add('Runs on a schedule', async () => table(((await cf(`${at}/workers/scripts/${name}/schedules`)).schedules || []).map((s) => s.cron)));
    return cfFiles(`${at}/workers/scripts/${name}/content/v2`);
  },
  async pages(at, name, add) {
    await add('Settings', async () => { const p = await cf(`${at}/pages/projects/${name}`); const vars = Object.entries(p.deployment_configs || {}).flatMap(([k, v]) => Object.keys(v?.env_vars || {}).map((n) => `variable ${n} (${k})`)); return table([`addresses: ${(p.domains || []).join(', ') || p.subdomain || 'none'}`, `built from: ${p.source?.config?.owner ? `${p.source.config.owner}/${p.source.config.repo_name}, branch ${p.production_branch}` : 'direct uploads'}`, `build command: ${p.build_config?.build_command || 'none'}`, `output folder: ${p.build_config?.destination_dir || 'none'}`, ...vars]); });
    await add('Last deployments', async () => table((await cf(`${at}/pages/projects/${name}/deployments?per_page=10`)).map((d) => `${day(d.created_on)}, ${d.environment}, ${d.latest_stage?.name || ''} ${d.latest_stage?.status || ''}, ${d.url || ''}`)));
  },
  async d1(at, name, add) {
    const db = (await cf(`${at}/d1/database?name=${name}`)).find((d) => encodeURIComponent(d.name) === name);
    if (!db) throw new Error('It isn’t there any more.');
    await add('Size', async () => { const d = await cf(`${at}/d1/database/${db.uuid}`); return table([`id: ${db.uuid}`, `tables: ${d.num_tables ?? 'unknown'}`, `bytes: ${d.file_size ?? 'unknown'}`]); });
    await add('Tables', async () => { const r = await cf(`${at}/d1/database/${db.uuid}/query`, { sql: "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY type DESC, name" }); return `\`\`\`sql\n${(r[0]?.results || []).map((x) => `${x.sql};`).join('\n')}\n\`\`\``; });
  },
  async r2(at, name, add) {
    await add('The first 200 files in it', async () => table((await cf(`${at}/r2/buckets/${name}/objects?per_page=200`)).map((o) => `${o.key}, ${o.size} bytes, ${day(o.last_modified)}`)));
  },
};
const pictureOf = ({ account, type, name }) => path.join(SEEN, account, `${type}-${name.replace(/[^\w.-]/g, '_')}`);
async function site(place) {
  const { account, type, name } = place, dir = pictureOf(place);
  if (Date.now() - (fresh.get(dir) || 0) < FRESH && isDir(dir)) return { path: dir };
  const parts = [`# ${name}\n\nA ${CF_KINDS[type]} at Cloudflare, as it was on ${day(Date.now())}. This folder is only a picture of it: changing a file here changes nothing at Cloudflare.`];
  let good = 0, why = null;
  const add = async (title, get) => { try { parts.push(`## ${title}\n\n${await get()}`); good++; } catch (e) { why ??= e; parts.push(`## ${title}\n\nNot known. ${e.message}`); } };
  let files = [];
  try { files = await READ[type](`/accounts/${account}`, encodeURIComponent(name), add) || []; good += files.length ? 1 : 0; } catch (e) { why ??= e; parts.push(`## The rest\n\nNot known. ${e.message}`); }
  if (!good) { if (isDir(dir)) return { path: dir, old: why.message }; throw why; }
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // A name from outside may never lead out of this folder.
  for (const f of files) { const to = path.join(dir, 'code', f.name); if (!to.startsWith(path.join(dir, 'code') + path.sep)) continue; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.data); }
  fs.writeFileSync(path.join(dir, 'README.md'), `${parts.join('\n\n')}\n${files.length ? '\nIts code is in the folder “code”.\n' : ''}`);
  fresh.set(dir, Date.now());
  return { path: dir };
}

// ---- For a group ----
const MAKE = { async folder(p) { if (!isDir(p.path)) throw new Error('It can’t be found. It may have been moved or renamed.'); return { path: p.path }; }, repo, cloudflare: site };
export const nameOf = (p) => (p.kind === 'cloudflare' ? `${CF_KINDS[p.type]} ${p.name}` : p.name);
/**
 * Gets everything ready. ready: what can be used, each with its folder. problems: what can't, and why.
 * The first folder is where the AIs start, so your own come before a repository's copy, and Cloudflare last.
 */
export async function prepare(places, { onStart = () => {}, signal } = {}) {
  const rows = new Array(places.length), order = [...places.entries()], todo = [...order];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next; (next = todo.shift()) && !signal?.aborted;) {
      const [i, p] = next;
      try { onStart(p); rows[i] = { place: p, ...await MAKE[p.kind](p, signal) }; } catch (e) { rows[i] = { place: p, error: e.message }; }
    }
  }));
  const rank = (r) => (r.place.kind === 'folder' ? 0 : r.place.kind === 'cloudflare' ? 3 : r.copy ? 2 : 1), good = rows.filter((r) => r?.path).sort((a, b) => rank(a) - rank(b)), at = new Set();
  const ready = good.filter((r) => !at.has(r.path) && at.add(r.path)), names = new Map();
  // Two folders called “site” need more than their name to be told apart.
  for (const r of ready) names.set(path.basename(r.path), (names.get(path.basename(r.path)) || 0) + 1);
  for (const r of ready) r.label = r.place.kind === 'repo' ? r.place.name : names.get(path.basename(r.path)) > 1 ? path.join(path.basename(path.dirname(r.path)), path.basename(r.path)) : path.basename(r.path);
  return { ready, cwd: ready[0]?.path || null, dirs: ready.slice(1).map((r) => r.path), problems: rows.filter((r) => r?.error || r?.old).map((r) => ({ key: keyOf(r.place), name: nameOf(r.place), error: r.error || r.old, old: !r.error })) };
}
/** What the commands of the step that carries the work out need to reach GitHub and Cloudflare as you. */
export function envFor(places) {
  const sites = places.filter((p) => p.kind === 'cloudflare'), token = settings().cloudflareToken, accounts = new Set(sites.map((p) => p.account));
  return { ...(places.some((p) => p.kind === 'repo') ? githubEnv() : {}), ...(sites.length && token ? { CLOUDFLARE_API_TOKEN: token, ...(accounts.size === 1 ? { CLOUDFLARE_ACCOUNT_ID: [...accounts][0] } : {}) } : {}) };
}
/** What isn't committed yet, in all of these folders. With more than one, each file says where it is. */
export async function changesAcross(ready) {
  const work = ready.filter((r) => r.place.kind !== 'cloudflare');
  const all = (await Promise.all(work.map(async (r) => (await changesIn(r.path).catch(() => null))?.map((c) => (work.length > 1 ? { ...c, file: `${r.label}/${c.file.replace(' -> ', ` -> ${r.label}/`)}` } : c))))).filter(Boolean);
  return all.length ? all.flat() : null;
}
/** For the AIs: what there is, and where. here: the one who reads this can open files. */
export function describe({ ready, problems }, here = true) {
  const what = (r) => (r.place.kind === 'folder' ? `the folder “${r.place.name}”` : r.place.kind === 'repo' ? `the GitHub repository ${r.place.name}${r.copy ? ', a copy the app made' : ''}` : `the Cloudflare ${CF_KINDS[r.place.type]} “${r.place.name}”, what Cloudflare says about it`);
  return [...ready.map((r, i) => `  - ${what(r)}${here ? `: ${r.path}${i ? '' : ' (you are here)'}` : ''}`), ...problems.filter((p) => !p.old).map((p) => `  - ${p.name}: not available. ${p.error}`)].join('\n');
}
/** Copies of repositories, and of what's at Cloudflare, that no group uses any more. A copy with anything in it that GitHub doesn't have stays. */
export async function tidyCopies() {
  // Work that starts later needs its copies, too.
  const later = ['queue', 'saved', 'schedule'].flatMap((t) => q(`SELECT setup FROM ${t}`).all()).map((r) => { try { const s = JSON.parse(r.setup); return { places: JSON.stringify(s.places || placesOf(s.projectId && q('SELECT * FROM projects WHERE id = ?').get(s.projectId))) }; } catch { return { places: '[]' }; } });
  const used = new Set([...q('SELECT places FROM rooms WHERE places IS NOT NULL').all(), ...later].flatMap((r) => { try { return JSON.parse(r.places).map((p) => (p.kind === 'repo' ? copyOf(p.name) : p.kind === 'cloudflare' ? pictureOf(p) : null)); } catch { return []; } }));
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)); } catch { return []; } };
  for (const dir of dirs(SEEN).flatMap(dirs)) if (!used.has(dir)) fs.rmSync(dir, { recursive: true, force: true });
  for (const dir of dirs(COPIES).flatMap(dirs)) {
    if (used.has(dir)) continue;
    // One that was cut off long ago goes. A new one may still be on its way.
    if (/\.part-\d+$/.test(dir)) { if (Date.now() - fs.statSync(dir).mtimeMs > 24 * 3600_000) fs.rmSync(dir, { recursive: true, force: true }); continue; }
    try { if (await git(dir, ['status', '--porcelain', '--ignored']) || await git(dir, ['stash', 'list']) || await git(dir, ['log', '--branches', '--not', '--remotes', '--format=%h', '-1'])) continue; fs.rmSync(dir, { recursive: true, force: true }); } catch { /* it stays */ }
  }
}
