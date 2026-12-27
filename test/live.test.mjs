// Everything arrives by itself: each test changes one thing outside the app and waits for the open page to hear about it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { SLOW, app, put, until } from './helper.mjs';

process.env.ACC_PACE = '0.05';
const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { DELAY, PAGES } = await import('../demo/fake-apis.mjs');
startBackground();

// An open page: it listens, and only asks again when it is told that something changed.
const events = [];
const page = http.get({ host: '127.0.0.1', port: a.port, path: '/api/events', headers: { host: `localhost:${a.port}` } }, (res) => { let s = ''; res.setEncoding('utf8').on('data', (d) => { s += d; let i; while ((i = s.indexOf('\n\n')) >= 0) { const l = s.slice(0, i); s = s.slice(i + 2); if (l.startsWith('data: ')) events.push(JSON.parse(l.slice(6))); } }); });
page.on('error', () => {});
after(() => page.destroy());

/** Makes a change, then waits for an event of `type` after which `check` holds. Fails if it takes longer than `ms`. */
async function arrives(what, type, change, check, ms = 1500) {
  events.length = 0;
  const start = Date.now();
  await change();
  let seen = 0;
  await until(async () => { const n = events.filter((e) => e.type === type).length; if (n === seen) return false; seen = n; return check(); }, ms + 4000)
    .catch((e) => { throw new Error(`${what} never arrived. Events: ${events.map((x) => x.type).join(' ') || 'none'}. ${e.message}`); });
  const took = Date.now() - start;
  console.log(`# ${what}: ${took} ms`);
  assert.ok(took <= ms * SLOW, `${what} took ${took} ms, more than ${ms * SLOW}`);
}
const chat = async (title) => { const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === title); return c && { ...c, all: (await a.get(`chat?id=${encodeURIComponent(c.id)}`)).messages }; };
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
const line = (file, o) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(o)}\n`); };
const now = () => new Date().toISOString();
const claude = path.join(a.dir, 'claude', 'projects'), codex = path.join(a.dir, 'codex', 'sessions'), agy = path.join(a.dir, 'antigravity');

await until(async () => (await a.get('chats')).counts.all >= 8 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready' && p.limits.length));
await until(async () => (await a.get('sync')).sources.every((s) => s.state === (s.key === 'downloads' ? 'off' : 'live')));
await new Promise((r) => setTimeout(r, 1200));

test('Claude Code: a reply in a running session', async () => {
  const file = files(claude).find((f) => fs.readFileSync(f, 'utf8').includes('Tests for the CSV importer'));
  await arrives('Claude Code reply', 'chats', () => line(file, { type: 'assistant', uuid: randomUUID(), timestamp: now(), message: { id: 'm1', role: 'assistant', model: 'sample', stop_reason: 'end_turn', content: [{ type: 'text', text: 'An empty table it is. All 14 tests pass.' }], usage: { input_tokens: 5, output_tokens: 5 } } }),
    async () => (await chat('Tests for the CSV importer')).all.at(-1).text === 'An empty table it is. All 14 tests pass.');
});
test('Claude Code: a new session in a folder it never worked in', async () => {
  const file = path.join(claude, '-new-folder', `${randomUUID()}.jsonl`);
  await arrives('Claude Code new folder', 'chats', () => { line(file, { type: 'ai-title', aiTitle: 'A brand new session' }); line(file, { type: 'user', uuid: randomUUID(), timestamp: now(), cwd: '/new/folder', message: { role: 'user', content: 'Hello there' } }); },
    async () => (await chat('A brand new session'))?.status === 'working', 2500);
});
test('Claude Code: every line of a long reply that comes in pieces', async () => {
  const file = files(claude).find((f) => f.includes('-new-folder'));
  await arrives('40 lines in 2 seconds', 'chats', async () => { for (let i = 1; i <= 40; i++) { line(file, { type: 'assistant', uuid: `p${i}`, timestamp: now(), message: { id: `r${i}`, role: 'assistant', model: 'sample', stop_reason: i < 40 ? 'tool_use' : 'end_turn', content: [{ type: 'text', text: `Step ${i}` }] } }); await new Promise((r) => setTimeout(r, 50)); } },
    async () => { const c = await chat('A brand new session'); return c.all.length === 41 && c.all.at(-1).text === 'Step 40' && c.status === 'waiting'; }, 3500);
});
test('Codex: a reply, and the plan’s limits that come with it', async () => {
  const file = files(codex).find((f) => fs.readFileSync(f, 'utf8').includes('Add retry to the sensor upload'));
  assert.notEqual((await a.get('live')).limits.chatgpt.short.left, 56);
  // ChatGPT itself says the same from now on. A look at the plan that happens to end just now then changes nothing.
  put(process.env.ACC_FAKE_WORLD, { chatgpt: { short: 44 } });
  await arrives('Codex reply', 'chats', () => { line(file, { timestamp: now(), type: 'event_msg', payload: { type: 'task_started' } }); line(file, { timestamp: now(), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Kept on the card and sent later.' }] } }); line(file, { timestamp: now(), type: 'event_msg', payload: { type: 'token_count', info: {}, rate_limits: { primary: { used_percent: 44, window_minutes: 300, resets_at: Date.now() / 1000 + 9000 } } } }); line(file, { timestamp: now(), type: 'event_msg', payload: { type: 'task_complete' } }); },
    async () => { const l = (await a.get('live')).limits.chatgpt; return (await chat('Add retry to the sensor upload')).all.at(-1).text === 'Kept on the card and sent later.' && l.short.left === 56; });
});
test('Codex: the first session of a new day', async () => {
  const file = path.join(codex, '2031', '01', '09', `rollout-${randomUUID()}.jsonl`);
  await arrives('Codex new day', 'chats', () => { line(file, { timestamp: now(), type: 'session_meta', payload: { id: randomUUID(), cwd: '/x' } }); line(file, { timestamp: now(), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Good morning Codex' }] } }); },
    async () => !!(await chat('Good morning Codex')), 2500);
});
test('Antigravity: a new message and a new title', async () => {
  const file = files(agy).find((f) => f.endsWith('transcript.jsonl'));
  await arrives('Antigravity', 'chats', () => { line(file, { step_index: 9, type: 'PLANNER_RESPONSE', content: 'The captions are in.', created_at: now() }); const db = new DatabaseSync(path.join(agy, 'conversation_summaries.db')); db.prepare('UPDATE conversation_summaries SET title = ?, last_modified_time = ?').run('Photo page with captions', now()); db.close(); },
    async () => (await chat('Photo page with captions'))?.all.at(-1).text === 'The captions are in.');
});
test('Antigravity: reading its database doesn’t set off another reading', async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const before = (await a.get('sync')).sources.find((s) => s.key === 'antigravity').checkedAt;
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await a.get('sync')).sources.find((s) => s.key === 'antigravity').checkedAt, before);
});
test('an export dropped into the import folder', async () => {
  await arrives('Import folder', 'chats', () => fs.writeFileSync(path.join(a.dir, 'home', 'import', 'conversations.json'), JSON.stringify([{ uuid: 'late', name: 'Dropped in later', created_at: now(), updated_at: now(), chat_messages: [{ uuid: 'x', sender: 'human', text: 'Hi', created_at: now() }] }])),
    async () => !!(await chat('Dropped in later')), 5000);
});
test('plan limits of all three', async () => {
  await arrives('Limits', 'limits', () => put(process.env.ACC_FAKE_WORLD, { claude: { short: 71, week: 33 }, chatgpt: { short: 25, week: 60 }, gemini: { short: 50, week: 40 } }),
    async () => { const l = (await a.get('live')).limits; return l.claude.short.left === 29 && l.claude.long.left === 67 && l.chatgpt.short.left === 75 && l.gemini.short.left === 50; }, 12_000);
});

const project = async (name) => (await a.get('state')).projects.find((p) => p.name === name);
test('a project on screen: files, commits, pull requests, builds and deployments', async () => {
  const p = await project('Robotics site'), look = () => a.get(`project?id=${p.id}`);
  const first = await look();
  assert.equal(first.git.changed, 1); assert.equal(first.site.state, 'success');
  await arrives('A changed file', 'project', () => fs.writeFileSync(path.join(p.path, 'new.html'), 'x'), async () => (await look()).git.changed === 2, 4000);
  const git = (...x) => execFileSync('git', ['-c', 'user.name=S', '-c', 'user.email=s@example.com', '-c', 'commit.gpgsign=false', ...x], { cwd: p.path, stdio: 'ignore' });
  await arrives('A commit', 'project', () => { git('add', '-A'); git('commit', '-m', 'Add a page'); }, async () => { const g = (await look()).git; return g.changed === 0 && g.commits[0].title === 'Add a page'; }, 4000);
  await arrives('A pull request', 'project', () => { PAGES['/repos/sample/robotics-site/pulls'].push({ number: 3, title: 'New photo page', html_url: 'https://github.com/x', draft: false, user: { login: 'sample' } }); }, async () => (await look()).github.pulls[0]?.title === 'New photo page', 4000);
  const run = PAGES['/repos/sample/robotics-site/actions/runs'].workflow_runs[0];
  await arrives('A build that starts', 'project', () => { run.status = 'in_progress'; run.conclusion = null; }, async () => (await look()).github.run.state === 'in_progress', 4000);
  await arrives('A build that passes', 'project', () => { run.status = 'completed'; run.conclusion = 'success'; }, async () => (await look()).github.run.state === 'success', 4000);
  const stage = PAGES['/accounts/acc1/pages/projects'].result[0].latest_deployment.latest_stage;
  await arrives('A deployment', 'project', () => { stage.status = 'active'; }, async () => (await look()).site.state === 'active' && (await project('Robotics site')).now.site.state === 'active', 4000);
});
test('a slow GitHub doesn’t hold up a project, and its answer arrives by itself', async () => {
  DELAY.ms = 2500;
  const { id } = await a.post('projects', { name: 'Slow', path: path.join(a.dir, 'projects', 'sensor-logger'), repo: 'sample/sensor-logger' }), look = () => a.get(`project?id=${id}`);
  const start = Date.now(), [one, two] = await Promise.all([look(), look()]);
  assert.ok(Date.now() - start < 2300, 'the page came before GitHub answered');
  for (const p of [one, two]) { assert.equal(p.git.branch, 'main'); assert.equal(p.github, undefined); }
  await arrives('GitHub’s late answer', 'project', () => {}, async () => (await look()).github?.pulls?.length === 1, 4000);
  DELAY.ms = 0;
  await a.post('project/delete', { id });
});
test('GitHub gone for a moment: the last answer stays, and it comes back', async () => {
  const p = await project('Sensor logger'), look = () => a.get(`project?id=${p.id}`);
  assert.equal((await look()).github.pulls.length, 1);
  const kept = ['pulls', 'issues', 'actions/runs'].map((k) => [`/repos/sample/sensor-logger/${k}`, PAGES[`/repos/sample/sensor-logger/${k}`]]);
  await arrives('GitHub away', 'project', () => { for (const [k] of kept) delete PAGES[k]; }, async () => { const g = (await look()).github; return !!g.late && g.pulls.length === 1; }, 4000);
  Object.assign(PAGES, Object.fromEntries(kept)); await until(async () => !(await look()).github.late);
  await arrives('No internet', 'project', () => { DELAY.off = true; }, async () => { const g = (await look()).github; return g.late === 'GitHub can’t be reached right now.' && g.pulls.length === 1; }, 4000);
  await arrives('GitHub back', 'project', () => { DELAY.off = false; }, async () => !(await look()).github.late, 4000);
});

test('this computer: memory, its pressure, and the speed of the network', async () => {
  // Replaced in one step, so a reading never sees half a file.
  const GB = 2 ** 30, F = process.env.ACC_FAKE_SYSTEM, set = (o) => put(F, o);
  set({ app: 5 * GB, wired: 2 * GB, compressed: GB, files: 3 * GB, purgeable: 0, swap: GB / 2, level: 1, available: 64, down: 1000, up: 500 });
  await until(async () => { const { now } = await a.get('system'); return now?.memory.used === 8 * GB && now.network?.down === 0 && now.network.up === 0; }); // every part of a reading has seen these
  await arrives('Memory and network', 'system', () => set({ app: 9 * GB, wired: 2 * GB, compressed: 3 * GB, files: GB, purgeable: 0, swap: 4 * GB, level: 2, available: 21, down: 1000 + 8e6, up: 500 + 2e6 }),
    // The change can fall between the parts of one reading, so memory and speed may arrive with different ones.
    async () => { const { now: { memory: m }, history } = await a.get('system'); return m.used === 14 * GB && m.level === 'warning' && m.pressure === 79 && Math.abs(m.swap - 4 * GB) < 1e7 && history.some((n, i) => { const secs = i && (n.at - history[i - 1].at) / 1000; return Math.abs(n.down * secs - 8e6) < 10 && Math.abs(n.up * secs - 2e6) < 10; }); }, 5000);
  const e = events.findLast((x) => x.type === 'system');
  assert.equal(e.now.memory.total, 16 * GB, 'the page gets the numbers with the message');
  assert.ok((await a.get('system')).history.length >= 2);
});
