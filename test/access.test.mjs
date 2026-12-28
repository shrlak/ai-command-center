// What a group may open: folders, GitHub repositories and Cloudflare, as many of each as you like.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { KEY } from '../demo/fake-apis.mjs';
import { SEATS, WORK, app } from './helper.mjs';

for (const k of Object.keys(process.env)) if (/^(GH_TOKEN|GITHUB_TOKEN|GIT_CONFIG_.*|CLOUDFLARE_.*)$/.test(k)) delete process.env[k]; // whatever this computer has set for itself
const a = await app();
process.env.ACC_FAKE_TALK = '0';
const { cleanPlaces, prepare, envFor, tidyCopies, describe } = await import('../server/access.mjs'), { q } = await import('../server/db.mjs');
const state = await a.get('state'), dir = (n) => state.projects.find((p) => p.name === n).path;
const [CF, REPO] = [(type, name) => ({ kind: 'cloudflare', account: 'acc1', type, name }), (name) => ({ kind: 'repo', name })], FOLDER = (p) => ({ kind: 'folder', path: p });
const home = path.join(a.dir, 'home'), group = async (places, more) => a.idle((await a.post('rooms', { seats: SEATS, lead: 'claude', text: WORK, places, ...more })).id);
const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)) : []);
const after = (list, k) => list.flatMap((x, i) => (list[i - 1] === k ? [x] : []));

test('only folders, repositories and things at Cloudflare count, each of them once', () => {
  assert.deepEqual(cleanPlaces([{ kind: 'folder', path: '/a/b/../c', extra: 1 }, { kind: 'folder', path: '/a/c' }, REPO('Sample/Notes'), REPO('sample/notes'), CF('worker', 'api'), { kind: 'other' }, null]).map((p) => p.path || p.name), ['/a/c', 'sample/notes', 'api']);
  for (const bad of [{ kind: 'folder', path: 'here' }, { kind: 'folder' }, REPO('../../etc'), REPO('a/..'), REPO('-x'), REPO('a/b/c'), CF('worker', '../x'), CF('worker', '..'), CF('zone', 'x'), { ...CF('worker', 'x'), account: '../1' }]) assert.throws(() => cleanPlaces([bad]), /Pick|repository name/, JSON.stringify(bad));
  assert.equal(cleanPlaces(Array.from({ length: 100 }, (_, i) => FOLDER(`/f/${i}`))).length, 100); assert.throws(() => cleanPlaces(Array.from({ length: 101 }, (_, i) => FOLDER(`/f/${i}`))), /up to 100/);
});
test('all of them are open to every AI: read while they talk, change once the work is carried out', async () => {
  const n = a.calls().length, r = await group([REPO('sample/csv-tools'), FOLDER(dir('Sensor logger')), CF('worker', 'upload-api')]), calls = a.calls().slice(n).filter((c) => c.prompt);
  assert.deepEqual(r.problems, []); assert.deepEqual(r.places.map((p) => p.name), ['sample/csv-tools', path.basename(dir('Sensor logger')), 'upload-api']);
  const others = [state.projects.find((p) => p.repo === 'sample/csv-tools')?.path || path.join(home, 'repos', 'sample', 'csv-tools'), path.join(home, 'cloudflare', 'acc1', 'worker-upload-api')].sort();
  for (const c of calls) { assert.equal(c.cwd, fs.realpathSync(dir('Sensor logger')), 'your own folder comes first'); for (const d of others) assert.ok(c.prompt.includes(d), `${c.id} knows where it is`); if (c.id !== 'chatgpt') assert.deepEqual(after(c.args, '--add-dir').sort(), others, c.id); }
  // The keys go only to the step that carries the work out, and never into a command or a prompt.
  for (const c of calls.slice(0, -1)) assert.deepEqual(c.env, [], `${c.id} only reads`);
  assert.ok(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'GH_TOKEN'].every((k) => calls.at(-1).env.includes(k)), String(calls.at(-1).env)); assert.ok(!JSON.stringify(calls).includes(KEY));
});
test('a repository that isn’t on this computer gets a copy, which holds no key', async () => {
  q("UPDATE projects SET hidden = 1 WHERE repo = 'sample/csv-tools'").run(); q('DELETE FROM rooms').run();
  try {
    const r = await prepare([REPO('sample/csv-tools')]), at = path.join(home, 'repos', 'sample', 'csv-tools'), git = (...x) => execFileSync('git', x, { cwd: at, encoding: 'utf8' });
    assert.deepEqual([r.cwd, r.ready[0].copy, r.problems], [at, true, []]); assert.match(fs.readFileSync(path.join(at, 'merge.py'), 'utf8'), /def merge/);
    assert.ok(!/token|helper|password/i.test(fs.readFileSync(path.join(at, '.git', 'config'), 'utf8'))); const env = envFor([REPO('sample/csv-tools')]); assert.ok(env.GH_TOKEN && !Object.entries(env).some(([k, v]) => k !== 'GH_TOKEN' && v.includes(env.GH_TOKEN)));
    assert.match(describe(r), /the GitHub repository sample\/csv-tools, a copy the app made: .+ \(you are here\)/);
    // A copy with work that isn't at GitHub yet is never thrown away. One without any goes when no group uses it.
    fs.writeFileSync(path.join(at, 'mine.py'), 'x\n'); await tidyCopies(); assert.ok(fs.existsSync(at));
    git('add', '-A'); git('-c', 'user.name=S', '-c', 'user.email=s@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Mine'); await tidyCopies(); assert.ok(fs.existsSync(at), 'a commit counts as well');
    git('reset', '-q', '--hard', 'origin/main'); q("INSERT INTO rooms (id, title, seats, rounds, lead, status, places, created_at, updated_at) VALUES ('uses', 'x', '[]', 0, 'claude', 'idle', ?, 1, 1)").run(JSON.stringify([REPO('Sample/csv-tools')]));
    await tidyCopies(); assert.ok(fs.existsSync(at), 'a group still uses it'); q("DELETE FROM rooms WHERE id = 'uses'").run(); await tidyCopies(); assert.ok(!fs.existsSync(at));
  } finally { q("UPDATE projects SET hidden = NULL WHERE repo = 'sample/csv-tools'").run(); }
});
test('Cloudflare: its code and what’s known about it, without any value of a secret, and nothing outside its folder', async () => {
  const r = await prepare([CF('worker', 'upload-api'), CF('pages', 'robotics-site'), CF('d1', 'members'), CF('r2', 'photos')]), root = path.join(home, 'cloudflare', 'acc1'), all = files(path.join(home, 'cloudflare'));
  assert.deepEqual(r.problems, []); assert.equal(r.ready.length, 4); const text = (n) => fs.readFileSync(path.join(root, n, 'README.md'), 'utf8');
  assert.match(text('worker-upload-api'), /KEY \(plain_text\)/); assert.match(text('pages-robotics-site'), /variable API_KEY \(production\)/); assert.match(text('d1-members'), /CREATE TABLE members/); assert.match(text('r2-photos'), /bytes/);
  assert.ok(all.some((f) => f.startsWith(path.join(root, 'worker-upload-api', 'code')))); assert.ok(all.every((f) => f.startsWith(root + path.sep))); assert.deepEqual(files(home).filter((f) => path.basename(f) === 'out.js' && !f.startsWith(path.join(root, 'worker-upload-api'))), []);
  const server = fs.readFileSync(new URL('../demo/fake-apis.mjs', import.meta.url), 'utf8'), secret = [...server.matchAll(/(?:text|value): '([^']+)'/g)].map((m) => m[1]); assert.ok(secret.length); for (const s of secret) assert.ok(!all.some((f) => fs.readFileSync(f, 'utf8').includes(s)), 'a value was written down');
});
test('what no group uses any more is tidied away, and what’s still in use stays', async () => {
  q('DELETE FROM rooms').run(); await group([CF('worker', 'upload-api')]); await prepare([CF('d1', 'members')]); await tidyCopies();
  assert.deepEqual(fs.readdirSync(path.join(home, 'cloudflare', 'acc1')), ['worker-upload-api']);
});
test('something that can’t be opened is named with the reason, and the group goes on', async () => {
  const gone = path.join(a.dir, 'projects', 'gone'), r = await group([FOLDER(gone), REPO('sample/none'), CF('worker', 'gone'), FOLDER(dir('Sensor logger'))]);
  assert.deepEqual(r.problems.map((p) => p.name), ['gone', 'sample/none', 'Worker gone']); assert.match(r.problems[0].error, /can’t be found/); assert.match(r.problems[1].error, /GitHub doesn’t have it/); assert.equal(r.messages.at(-1).stage, 'final');
  assert.match(a.calls().filter((c) => c.prompt).at(-1).prompt, /sample\/none: not available/);
  await a.post('room/update', { id: r.id, places: [FOLDER(dir('Sensor logger'))] }); const now = await a.get(`room?id=${r.id}`); assert.deepEqual([now.places.length, now.problems], [1, []]);
});
test('you can change the selection later, and a group from before keeps its folder', async () => {
  const { id } = await group([]); assert.deepEqual((await a.get(`room?id=${id}`)).places, []);
  await a.post('room/update', { id, places: [FOLDER(dir('Sensor logger'))] }); const n = a.calls().length; await a.post('room/say', { id, text: '@Claude have a look' }); await a.idle(id); assert.equal(a.calls().slice(n).find((c) => c.prompt).cwd, fs.realpathSync(dir('Sensor logger')));
  await assert.rejects(a.post('room/update', { id, places: [{ kind: 'folder', path: 'x' }] }), /Pick a folder/);
  const p = state.projects.find((x) => x.name === 'Sensor logger'); q("INSERT INTO rooms (id, title, project_id, seats, rounds, lead, status, created_at, updated_at) VALUES ('old', 'x', ?, ?, 2, 'claude', 'idle', 1, 1)").run(p.id, JSON.stringify(SEATS.map((s) => ({ ...s, instructions: '' }))));
  const old = await a.get('room?id=old'); assert.equal(old.places[0].path, p.path); await a.post('room/say', { id: 'old', text: WORK }); assert.equal((await a.idle('old')).messages.at(-1).stage, 'final');
});
