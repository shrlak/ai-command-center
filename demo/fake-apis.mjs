// Stands in for GitHub and Cloudflare in the demo and the tests.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { BIBS } from './things.mjs';
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const ok = (result) => ({ success: true, errors: [], result });
const repo = (name, h, language, description, isPrivate = false) => ({ full_name: `sample/${name}`, private: isPrivate, description, pushed_at: ago(h), language, html_url: `https://github.com/sample/${name}` });
/** What the stand-in services answer. Changing it is like someone pushing, reviewing or deploying. */
export const PAGES = {
  '/user': { login: 'sample' },
  '/user/repos': [repo('sensor-logger', 3, 'C', 'Pressure logger firmware', true), repo('robotics-site', 26, 'HTML', 'Website of the robotics club'), repo('csv-tools', 70, 'Python', 'Small scripts for lab data'), repo('notes', 400, null, null, true)],
  '/repos/sample/sensor-logger/pulls': [{ number: 14, title: 'Add retry to the sensor upload', html_url: 'https://github.com/sample/sensor-logger/pull/14', draft: false, user: { login: 'sample' } }],
  '/repos/sample/sensor-logger/issues': [{ number: 12, title: 'Samples missing after a slow card write', html_url: 'https://github.com/sample/sensor-logger/issues/12' }, { number: 14, title: 'Add retry to the sensor upload', html_url: '#', pull_request: {} }],
  '/repos/sample/sensor-logger/actions/runs': { workflow_runs: [{ name: 'Build firmware', status: 'completed', conclusion: 'success', html_url: 'https://github.com/sample/sensor-logger/actions', updated_at: ago(3) }] },
  '/repos/sample/robotics-site/pulls': [], '/repos/sample/robotics-site/issues': [],
  '/repos/sample/robotics-site/actions/runs': { workflow_runs: [{ name: 'Check links', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/sample/robotics-site/actions', updated_at: ago(25) }] },
  '/repos/sample/notes/pulls': [], '/repos/sample/notes/issues': [], '/repos/sample/notes/actions/runs': { workflow_runs: [] },
  '/repos/robotics-club/notes/pulls': [{ number: 3, title: 'Minutes of the November meeting', html_url: 'https://github.com/robotics-club/notes/pull/3', draft: false, user: { login: 'sample' } }], '/repos/robotics-club/notes/issues': [], '/repos/robotics-club/notes/actions/runs': { workflow_runs: [] },
  '/repos/shrlak/ai-command-center/releases/latest': { tag_name: `v${version}`, assets: [] },
  '/accounts': ok([{ id: 'acc1', name: 'Sample account' }]),
  '/accounts/acc1/workers/scripts': ok([{ id: 'upload-api', modified_on: ago(20) }]),
  '/accounts/acc1/pages/projects': ok([{ name: 'robotics-site', created_on: ago(900), latest_deployment: { created_on: ago(25), latest_stage: { name: 'deploy', status: 'success' } }, domains: ['robotics-site.example'], source: { config: { owner: 'sample', repo_name: 'robotics-site' } } }]),
  '/accounts/acc1/d1/database': ok([{ uuid: 'db1', name: 'members', created_at: ago(700) }]),
  '/accounts/acc1/workers/scripts/upload-api/settings': ok({ bindings: [{ name: 'DB', type: 'd1', id: 'db1' }, { name: 'KEY', type: 'plain_text', text: 'not for anybody' }], compatibility_date: '2026-10-01' }),
  '/accounts/acc1/workers/scripts/upload-api/deployments': ok({ deployments: [{ id: 'd1', source: 'wrangler', created_on: ago(20) }] }),
  '/accounts/acc1/workers/scripts/upload-api/schedules': ok({ schedules: [] }),
  '/accounts/acc1/workers/scripts/upload-api/content/v2': { type: 'multipart/form-data; boundary=sample', raw: '--sample\r\nContent-Disposition: form-data; name="index.js"; filename="index.js"\r\nContent-Type: application/javascript+module\r\n\r\nexport default { fetch: () => new Response("ok") };\r\n--sample\r\nContent-Disposition: form-data; name="x"; filename="../../out.js"\r\nContent-Type: text/plain\r\n\r\nout\r\n--sample--\r\n' },
  '/accounts/acc1/pages/projects/robotics-site': ok({ name: 'robotics-site', domains: ['robotics-site.example'], production_branch: 'main', build_config: { build_command: 'npm run build', destination_dir: 'dist' }, source: { config: { owner: 'sample', repo_name: 'robotics-site' } }, deployment_configs: { production: { env_vars: { API_KEY: { type: 'secret_text', value: 'not for anybody' } } } } }),
  '/accounts/acc1/pages/projects/robotics-site/deployments': ok([{ created_on: ago(25), environment: 'production', url: 'https://robotics-site.example', latest_stage: { name: 'deploy', status: 'success' } }]),
  '/accounts/acc1/d1/database/db1': ok({ uuid: 'db1', name: 'members', num_tables: 1, file_size: 8192 }),
  '/accounts/acc1/d1/database/db1/query': ok([{ results: [{ sql: 'CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT)' }], success: true }]),
  '/accounts/acc1/r2/buckets/photos/objects': ok([{ key: 'team.jpg', size: 48213, last_modified: ago(400) }]),
  '/accounts/acc1/r2/buckets': ok({ buckets: [{ name: 'photos', creation_date: ago(500) }] }),
};
/** The files of releases: path → { data, stopAt }. Like GitHub, the stand-in answers with an address on another server. */
export const FILES = {};
/** What that other server was asked. No token may ever arrive there. */
export const ASKED = [];
/** How long the stand-ins take to answer. off: they don't answer at all, as without internet. */
export const DELAY = { ms: 0, off: false };
/** What doi.org was asked: { doi, headers }. */
export const DOIS = [];
/** The key of the sample, for GitHub and for Cloudflare. No real name looks like it, so a test can tell where it went. */
export const KEY = 'sample-key-7f3a';
export function startFakeApis(token = KEY) {
  const files = http.createServer((req, res) => {
    ASKED.push({ url: req.url, headers: req.headers });
    const f = FILES[req.url];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.data.length });
    if (f.stopAt) res.write(f.data.subarray(0, f.stopAt), () => setTimeout(() => res.destroy(), 50)); else res.end(f.data);
  });
  return new Promise((resolve) => files.listen(0, '127.0.0.1', () => { files.unref(); resolve(); })).then(() => new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      if (DELAY.off) return req.socket.destroy();
      if (DELAY.ms) await new Promise((r) => setTimeout(r, DELAY.ms));
      const p = new URL(req.url, 'http://x').pathname;
      if (p.startsWith('/doi/')) { const doi = decodeURIComponent(p.slice(5)), bib = BIBS[doi]; DOIS.push({ doi, headers: req.headers }); res.writeHead(bib ? 200 : 404, { 'content-type': bib ? 'application/x-bibtex' : 'text/html' }); return res.end(bib || '<h1>DOI not found</h1>'); }
      // The app's own repository is public: it also answers someone who isn't signed in, but not a wrong token.
      const good = req.headers.authorization ? req.headers.authorization === `Bearer ${token}` : /^\/repos\/shrlak\/ai-command-center(\/releases\/|$)/.test(p);
      if (good && FILES[p] && req.headers.accept === 'application/octet-stream') { res.writeHead(302, { location: `http://127.0.0.1:${files.address().port}${p}` }); return res.end(); }
      // Writing an issue. One repository refuses, as GitHub does for a token that may only read there.
      if (good && req.method === 'POST' && /\/issues$/.test(p)) { const no = p.includes('/notes/'), n = 15; res.writeHead(no ? 403 : 201, { 'content-type': 'application/json' }); return res.end(JSON.stringify(no ? { message: 'Resource not accessible by personal access token' } : { number: n, html_url: `https://github.com${p.replace('/repos', '')}/${n}` })); }
      const body = good ? PAGES[p] : { success: false, message: 'Bad credentials', errors: [{ message: 'Invalid token' }] };
      if (body?.raw) { res.writeHead(200, { 'content-type': body.type }); return res.end(body.raw); }
      const text = JSON.stringify(body ?? {}), tag = `"${createHash('sha1').update(text).digest('hex')}"`;
      if (good && req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag }); return res.end(); }
      res.writeHead(good ? (body ? 200 : 404) : 401, { 'content-type': 'application/json', etag: tag });
      res.end(text);
    });
    s.listen(0, '127.0.0.1', () => { s.unref(); resolve({ url: `http://127.0.0.1:${s.address().port}`, close: () => { s.close(); files.close(); } }); });
  }));
}
