// Folders on this computer, GitHub and Cloudflare.
import fs from 'node:fs';
import path from 'node:path';
import { findBin, run } from './cli.mjs';
import { HOME, SCRATCH_DIR, settings } from './config.mjs';
import { emit } from './events.mjs';
import { guarded } from './repos.mjs';

// ---- Folders ----
export function browse(dir) {
  const at = path.resolve(dir || HOME);
  // macOS asks you about some folders before an app may look into them. It should ask when you go there, not because their name is in this list.
  const shut = (e) => !guarded(at) && (guarded(path.join(at, e.name)) || (e.isSymbolicLink() && guarded(path.resolve(at, fs.readlinkSync(path.join(at, e.name))))));
  const folders = fs.readdirSync(at, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules' && (e.isDirectory() || (e.isSymbolicLink() && (shut(e) || isDir(path.join(at, e.name))))))
    .map((e) => ({ name: e.name, path: path.join(at, e.name), git: !shut(e) && fs.existsSync(path.join(at, e.name, '.git')) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const parent = path.dirname(at);
  return { path: at, name: path.basename(at) || at, parent: parent === at ? null : parent, home: HOME, git: fs.existsSync(path.join(at, '.git')), folders };
}
export const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

async function git(dir, ...args) {
  const bin = findBin('git');
  if (!bin) throw new Error('Git isn’t installed on this computer');
  // A repository's own config can name programs to run, so the ones that status and log would start are switched off.
  const r = await run(bin, ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false', '--no-optional-locks', ...args], { cwd: dir, timeout: 15_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n')[0] || 'Git couldn’t read this folder');
  return r.stdout;
}

/** The name of a repository from the address of its remote: “owner/name” at GitHub, “gitlab.com/owner/name” anywhere else. Sign-in data in the address is left out. */
export function repoName(url) {
  const m = String(url || '').trim().match(/^(?:[a-z][a-z\d+.-]*:\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/|(?:[^/@:]*@)?([^/:]+):(?!\/\/))\/*(.+?)(?:\.git)?\/*$/i);
  if (!m || !/^[\w.~-]+(\/[\w.~-]+)+$/.test(m[3])) return null;
  const host = (m[1] || m[2]).toLowerCase();
  // “github.com-work” is a common name for a second SSH key.
  return /^(www\.|ssh\.)?github\.com(-[\w.-]+)?$/.test(host) ? (m[3].split('/').length === 2 ? m[3] : null) : `${host}/${m[3]}`;
}
/** “owner/name” on GitHub, and nothing that would lead to another address there. */
export const REPO = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/;
export const repoFromUrl = (u) => u?.trim().match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] || null;

export async function gitInfo(dir) {
  if (!isDir(dir)) return { missing: true };
  if (!fs.existsSync(path.join(dir, '.git'))) return { git: false };
  const info = { git: true, branch: null, ahead: 0, behind: 0, changed: 0, repo: null, commits: [] };
  for (const l of (await git(dir, 'status', '--porcelain=v2', '--branch')).split('\n')) {
    if (l.startsWith('# branch.head ')) info.branch = l.slice(14);
    else if (l.startsWith('# branch.ab ')) { const m = l.match(/\+(\d+) -(\d+)/); info.ahead = +m[1]; info.behind = +m[2]; }
    else if (l && !l.startsWith('#')) info.changed++;
  }
  try { info.repo = repoFromUrl(await git(dir, 'remote', 'get-url', 'origin')); } catch { /* no remote */ }
  try { info.commits = (await git(dir, 'log', '-5', '--format=%h%x09%ct%x09%s')).trim().split('\n').filter(Boolean).map((l) => { const [hash, t, ...s] = l.split('\t'); return { hash, at: +t * 1000, title: s.join('\t') }; }); } catch { /* no commits yet */ }
  return info;
}

export async function changesIn(dir) {
  if (!isDir(path.join(dir, '.git')) && !fs.existsSync(path.join(dir, '.git'))) return null;
  return (await git(dir, 'status', '--porcelain')).split('\n').filter(Boolean).map((l) => ({ state: l.slice(0, 2).trim(), file: l.slice(3) }));
}

/** Asks a service on the internet. No answer at all becomes a plain sentence. */
const ask = (name, url, headers, body) => fetch(url, { headers, ...(body && { method: 'POST', body }), signal: AbortSignal.timeout(20_000) }).catch(() => { throw new Error(`${name} can’t be reached right now.`); });

// ---- GitHub ----
const GITHUB = process.env.ACC_GITHUB_API || 'https://api.github.com';
let ghState = null, ghToken = null, ghPause = 0;
const answers = new Map(); // path → what GitHub said last, with its tag

/** The saved token, or else the one the GitHub command-line tool gives to other programs of the same person. It stays in memory. */
export async function githubToken() {
  const saved = settings().githubToken;
  if (saved) return saved;
  if (ghToken && Date.now() - ghToken.at < 10 * 60_000) return ghToken.value;
  const bin = findBin('gh');
  const r = bin && await run(bin, ['auth', 'token', '--hostname', 'github.com'], { cwd: SCRATCH_DIR });
  if (r?.code !== 0 || !r.stdout.trim()) throw Object.assign(new Error('GitHub isn’t connected.'), { status: 0 });
  ghToken = { value: r.stdout.trim(), at: Date.now() };
  return ghToken.value;
}
export async function github(p) {
  if (Date.now() < ghPause) throw Object.assign(new Error(`GitHub asked for a break. Next try at ${new Date(ghPause).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`), { status: 429 });
  const token = await githubToken(), last = answers.get(p);
  // With the tag of the last answer, GitHub only sends something if it changed, and an unchanged answer doesn't count against the hourly limit.
  const r = await ask('GitHub', GITHUB + p, { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'ai-command-center', ...(last && { 'if-none-match': last.tag }) });
  if (r.status === 304 && last) return last.data;
  if (!r.ok) {
    const wait = +r.headers.get('retry-after') * 1000 || (r.headers.get('x-ratelimit-remaining') === '0' ? +r.headers.get('x-ratelimit-reset') * 1000 - Date.now() : 0);
    if ((r.status === 403 || r.status === 429) && wait > 0) { ghPause = Date.now() + Math.min(wait, 3_600_000); return github(p); }
    throw Object.assign(new Error(r.status === 401 ? 'GitHub didn’t accept the token. It may have expired.' : r.status === 403 || r.status === 404 ? 'The GitHub token doesn’t have access to this.' : `GitHub answered with an error (${r.status}).`), { status: r.status });
  }
  const data = await r.json(), tag = r.headers.get('etag');
  if (tag) answers.set(p, { tag, data });
  return data;
}

/** A file of a release. GitHub answers with an address on another server, and that one never sees the token. */
export async function githubFile(p, signal) {
  const kind = { accept: 'application/octet-stream', 'user-agent': 'ai-command-center' };
  const r = await fetch(GITHUB + p, { headers: { ...kind, authorization: `Bearer ${await githubToken()}`, 'x-github-api-version': '2022-11-28' }, redirect: 'manual', signal });
  if (r.ok) return r;
  let to = null;
  if (r.status >= 300 && r.status < 400) try { to = new URL(r.headers.get('location')); } catch { /* no address */ }
  if (!to || (to.protocol !== 'https:' && GITHUB.startsWith('https:'))) throw Object.assign(new Error(`GitHub answered with an error (${r.status}).`), { status: r.status });
  const file = await fetch(to, { headers: kind, redirect: 'error', signal });
  if (!file.ok) throw Object.assign(new Error(`GitHub answered with an error (${file.status}).`), { status: file.status });
  return file;
}

export async function githubStatus(fresh) {
  if (ghState && !fresh && Date.now() - ghState.at < 5 * 60_000) return ghState;
  try { const u = await github('/user'); ghState = { connected: true, login: u.login, via: settings().githubToken ? 'token' : 'GitHub CLI', at: Date.now() }; }
  catch (e) { ghState = { connected: false, error: e.status === 0 ? null : e.message, at: Date.now() }; }
  return ghState;
}

let ghAsk = null;
/** What is known about the GitHub sign-in. Nothing waits for GitHub here: a new answer is announced when it arrives. */
/** Writes a new issue. The same token that reads may not be allowed to do this. */
export async function createIssue({ repo, title, body }) {
  if (!REPO.test(repo || '')) throw new Error('Pick a repository.');
  const t = String(title || '').trim();
  if (!t) throw new Error('Give the issue a title.');
  const r = await ask('GitHub', `${GITHUB}/repos/${repo}/issues`, { authorization: `Bearer ${await githubToken()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'ai-command-center', 'content-type': 'application/json' }, JSON.stringify({ title: t.slice(0, 250), body: String(body || '').slice(0, 65_000) }));
  if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? 'The GitHub token may read here, but not write issues. Allow “Issues: Read and write” for it at GitHub, or save the answer as a file.' : r.status === 410 ? 'Issues are turned off in this repository.' : r.status === 401 ? 'GitHub didn’t accept the token. It may have expired.' : `GitHub answered with an error (${r.status}).`);
  const i = await r.json();
  return { number: i.number, url: i.html_url };
}
export function githubNow() {
  const facts = (s) => s && [s.connected, s.login, s.error].join(), before = facts(ghState);
  if (!ghState || Date.now() - ghState.at > 5 * 60_000) ghAsk ??= githubStatus(true).then((s) => { if (facts(s) !== before) emit('settings'); }).finally(() => { ghAsk = null; });
  return ghState || { connected: false, checking: true };
}

export async function repos() {
  const list = [];
  for (let page = 1; page <= 5; page++) {
    const r = await github(`/user/repos?per_page=100&sort=pushed&page=${page}`);
    list.push(...r);
    if (r.length < 100) break;
  }
  return list.map((r) => ({ name: r.full_name, private: r.private, description: r.description, pushedAt: Date.parse(r.pushed_at) || null, language: r.language, url: r.html_url }));
}

export async function repoInfo(name) {
  if (!REPO.test(name || '')) throw new Error('That isn’t a GitHub repository name.');
  const [pulls, issues, runs] = await Promise.allSettled([github(`/repos/${name}/pulls?state=open&per_page=20`), github(`/repos/${name}/issues?state=open&per_page=50`), github(`/repos/${name}/actions/runs?per_page=1`)]);
  if (pulls.status === 'rejected' && issues.status === 'rejected') throw pulls.reason;
  const val = (r, f) => (r.status === 'fulfilled' ? f(r.value) : null);
  return {
    url: `https://github.com/${name}`,
    pulls: val(pulls, (l) => l.map((p) => ({ number: p.number, title: p.title, url: p.html_url, draft: !!p.draft, by: p.user?.login }))),
    issues: val(issues, (l) => l.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, url: i.html_url }))),
    run: val(runs, (r) => { const w = r.workflow_runs?.[0]; return w ? { name: w.name, state: w.status === 'completed' ? w.conclusion : w.status, url: w.html_url, at: Date.parse(w.updated_at) } : null; }),
  };
}

// ---- Cloudflare ----
const CF = process.env.ACC_CLOUDFLARE_API || 'https://api.cloudflare.com/client/v4';
let cfCache = null;

const cfAsk = (p, body) => {
  const token = settings().cloudflareToken;
  if (!token) throw new Error('Cloudflare isn’t connected.');
  return ask('Cloudflare', CF + p, { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) }, body && JSON.stringify(body));
};
/** The code of a Worker: one file or several in one answer. */
export async function cfFiles(p) {
  const r = await cfAsk(p), kind = r.headers.get('content-type') || '';
  if (!r.ok) throw new Error(r.status === 403 ? 'The Cloudflare token doesn’t have permission for this.' : `Cloudflare answered with an error (${r.status}).`);
  if (!kind.startsWith('multipart/form-data')) return [{ name: 'worker.js', data: Buffer.from(await r.arrayBuffer()) }];
  const files = [];
  for (const [name, v] of await r.formData()) files.push({ name: (typeof v === 'string' ? name : v.name || name).replace(/^[/\\]+/, ''), data: typeof v === 'string' ? v : Buffer.from(await v.arrayBuffer()) });
  return files;
}
export async function cf(p, body) {
  const r = await cfAsk(p, body);
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.success) throw new Error(r.status === 401 || r.status === 400 ? 'Cloudflare didn’t accept the token.' : r.status === 403 ? 'The Cloudflare token doesn’t have permission for this.' : d?.errors?.[0]?.message || `Cloudflare answered with an error (${r.status}).`);
  return d.result;
}

export async function cloudflare(fresh) {
  if (!settings().cloudflareToken) return { connected: false };
  if (cfCache && !fresh && Date.now() - cfCache.at < 2 * 60_000) return cfCache;
  try {
    const accounts = await cf('/accounts?per_page=20');
    const items = [];
    const gaps = new Set();
    await Promise.all(accounts.map(async (a) => {
      // R2 wraps its list in { buckets }, unlike the others.
      const get = async (what, p, map) => { try { const r = await cf(p); items.push(...(Array.isArray(r) ? r : r.buckets).map(map)); } catch { gaps.add(what); } };
      await Promise.all([
        get('Workers', `/accounts/${a.id}/workers/scripts`, (w) => ({ kind: 'worker', name: w.id, account: a.id, at: Date.parse(w.modified_on) || null, state: null, url: null })),
        get('Pages', `/accounts/${a.id}/pages/projects`, (w) => ({ kind: 'pages', name: w.name, account: a.id, at: Date.parse(w.latest_deployment?.created_on || w.created_on) || null, state: w.latest_deployment?.latest_stage?.status || null, url: w.domains?.[0] ? `https://${w.domains[0]}` : w.subdomain ? `https://${w.subdomain}` : null, repo: w.source?.config?.owner ? `${w.source.config.owner}/${w.source.config.repo_name}` : null })),
        get('D1', `/accounts/${a.id}/d1/database`, (w) => ({ kind: 'd1', name: w.name, account: a.id, at: Date.parse(w.created_at) || null, state: null, url: null })),
        get('R2', `/accounts/${a.id}/r2/buckets`, (w) => ({ kind: 'r2', name: w.name, account: a.id, at: Date.parse(w.creation_date) || null, state: null, url: null })),
      ]);
    }));
    cfCache = { connected: true, accounts: accounts.map((a) => ({ id: a.id, name: a.name })), items: items.sort((x, y) => (y.at || 0) - (x.at || 0)), gaps: [...gaps], at: Date.now() };
  } catch (e) { cfCache = { connected: false, error: e.message, at: Date.now() }; }
  return cfCache;
}
export const forget = () => { cfCache = null; ghState = null; ghToken = null; ghPause = 0; answers.clear(); };
