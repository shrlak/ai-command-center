// Chats arranged by repository, and projects that are there by themselves. All folders, names and chats are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { SLOW, empty, until, watchDisk } from './helper.mjs';

// Stands in for GitHub and writes down what it's asked.
const asked = [];
const github = http.createServer((req, res) => { asked.push(req.url.split('?')[0]); res.setHeader('content-type', 'application/json'); res.end(req.url.includes('/actions/') ? '{"workflow_runs":[]}' : '[]'); });
await new Promise((r) => github.listen(0, '127.0.0.1', r)); after(() => github.close());
const dir = empty(), home = path.join(dir, 'me');
Object.assign(process.env, { HOME: home, ACC_GUARD: '1', ACC_PACE: '0.001', ACC_GITHUB_API: `http://127.0.0.1:${github.address().port}`, GITHUB_TOKEN: 'sample' });
fs.mkdirSync(home);
const { db, kvGet, kvSet, q } = await import('../server/db.mjs');
const { chatsByPlace, chatsOf, find, nowAt, nowhere, removed } = await import('../server/found.mjs');
const { looked, repoNow, repoOf, startRepos } = await import('../server/repos.mjs');
const { importJson } = await import('../server/sources/imports.mjs');
const { addMessages, getChat, listChats, markChat, summarize, upsertChat } = await import('../server/store.mjs');
const projects = await import('../server/projects.mjs');
const { browse } = await import('../server/places.mjs');

const need = (v, text) => { if (!v) throw new Error(text); return v; };
const at = (...p) => path.join(home, ...p), MIN = 60_000, T = Date.now() - 100 * MIN;
const PROVIDER = { codex: 'chatgpt', antigravity: 'gemini', 'chatgpt-export': 'chatgpt', 'gemini-export': 'gemini' };
/** A chat, so many minutes after T. The repository of its folder comes along if it's known, as with the real ones. */
function chat(id, minute, more = {}) {
  const source = more.source || 'claude-code', full = `${source}:${id}`;
  upsertChat({ id: full, provider: PROVIDER[source] || 'claude', source, nativeId: id, title: id, createdAt: T, updatedAt: T + minute * MIN, turn: 'done', repo: more.cwd && repoNow(more.cwd), ...more });
  addMessages(full, [{ mid: '1', role: 'user', text: `Hello ${id}`, ts: T }, { mid: '2', role: 'assistant', text: `Yes, ${id}`, ts: T + minute * MIN }]); summarize(full);
  return full;
}
/** A folder with Git, and the address of its remote. */
const git = (folder, name) => { fs.mkdirSync(path.join(folder, '.git'), { recursive: true }); fs.writeFileSync(path.join(folder, '.git', 'config'), name ? `[remote "origin"]\n\turl = https://github.com/${name}.git\n` : '[core]\n\tbare = false\n'); return folder; };
const folder = (...p) => { const f = at(...p); fs.mkdirSync(f, { recursive: true }); return f; };
const look = async () => { await startRepos(); await looked(); };
const clear = () => { db.exec('DELETE FROM chats; DELETE FROM messages; DELETE FROM projects; DELETE FROM rooms'); };
/** The sections in short: name, number of chats, and the titles that are shown. */
const page = (o = {}) => chatsByPlace(o).groups.map((g) => `${g.owner ? `${g.owner}|` : ''}${g.name} ${g.count}: ${g.chats.map((c) => c.title).join(' ')}`);
const names = () => find().map((p) => `${p.kind} ${p.name} ${p.chats}`);
const one = (name) => find().find((p) => p.name === name);

test('folders that stand for nothing', () => {
  const no = (f, data = '/Users/me/.ai-command-center') => nowhere(f, { home: '/Users/me', data });
  for (const f of ['/', '/Users', '/Users/me', '/Users/me/.ai-command-center/scratch', '/private/tmp/x', '/tmp', '/var/folders/a/b/T/c']) assert.equal(no(f), true, f);
  for (const f of ['/Users/me/code', '/Users/me/Documents', '/Users/meadow', '/Volumes/Disk/app']) assert.equal(no(f), false, f);
  assert.equal(no('/tmp/sample/code', '/tmp/sample/home'), false); // the sample data as a whole is in a temporary folder
});

test('chats by repository, then by folder, then by project on a website', async () => {
  const site = git(folder('code', 'site'), 'sample/Site'), notes = git(folder('code', 'notes'), 'sample/notes'), club = git(folder('club', 'notes'), 'club/notes'), own = git(folder('code', 'own'));
  chat('s1', 1, { cwd: site }); chat('s2', 2, { cwd: path.join(site, 'web') }); chat('s3', 3, { cwd: path.join(site, '.claude', 'worktrees', 'gone') });
  chat('s4', 4, { source: 'codex', repo: 'SAMPLE/site' }); chat('s5', 5, { source: 'antigravity', cwd: site });
  chat('n1', 9, { cwd: notes }); chat('c1', 8, { cwd: club, source: 'codex' });
  chat('o1', 20, { cwd: own }); chat('o2', 21, { cwd: path.join(own, 'src') });
  chat('p1', 30, { cwd: folder('plain') });
  chat('w1', 40, { source: 'claude-export', project: 'Thesis', projectKey: 'claude:t', turn: null }); chat('w2', 41, { source: 'gemini-export', turn: null });
  chat('h1', 42, { cwd: home });
  await look();
  assert.deepEqual(page(), ['sample|notes 1: n1', 'club|notes 1: c1', 'Site 5: s5 s4 s3', 'plain 1: p1', 'own 2: o2 o1', 'Thesis 1: w1', 'null 2: h1 w2']);
  const g = chatsByPlace({}).groups;
  assert.deepEqual(g.map((x) => x.kind), ['repo', 'repo', 'repo', 'folder', 'folder', 'claude', null]);
  assert.deepEqual([g[2].key, g[2].project], ['repo:sample/site', one('Site').id]);
  assert.equal(g[6].project, null);
});
test('a section that’s open shows all its chats, and pinned ones come first', () => {
  assert.equal(page({ open: new Map([['repo:sample/site', 200]]) })[2], 'Site 5: s5 s4 s3 s2 s1');
  q("UPDATE chats SET pinned = 1 WHERE id = 'claude-code:s1'").run();
  assert.equal(page()[2], 'Site 5: s1 s5 s4');
  q('UPDATE chats SET pinned = 0').run();
  chat('n2', 1, { cwd: at('code', 'notes') }); chat('n3', 2, { cwd: at('code', 'notes') }); chat('n4', 3, { cwd: at('code', 'notes') });
  assert.equal(page()[0], 'sample|notes 4: n1 n4 n3 n2', 'a button for just one more chat would take as much room as the chat');
});
test('search and filters keep working, and the counts fit them', () => {
  assert.deepEqual(page({ search: 's5' }), ['Site 1: s5']);
  assert.deepEqual(page({ provider: 'chatgpt' }), ['notes 1: c1', 'Site 1: s4'].map((x) => (x.startsWith('notes') ? `club|${x}` : x)));
  assert.deepEqual(page({ kind: 'regular' }), ['Thesis 1: w1', 'null 1: w2']);
  q("UPDATE chats SET done_at = ? WHERE id IN ('claude-code:p1', 'claude-code:s2')").run(Date.now());
  const done = chatsByPlace({ status: 'done' });
  assert.deepEqual(done.groups.map((g) => [g.name, g.count, g.chats[0].status]), [['Site', 1, 'done'], ['plain', 1, 'done']]);
  const all = chatsByPlace({}).counts;
  assert.deepEqual(done.counts, all); assert.deepEqual(all, listChats({}).counts); assert.equal(all.all, chatsByPlace({}).groups.reduce((n, g) => n + g.count, 0));
  assert.deepEqual(chatsByPlace({ search: 'nothing like this' }), { groups: [], sections: 0, counts: { all: 0, working: 0, waiting: 0, quiet: 0, done: 0, unread: 0 } });
});
test('what is at work comes on top of the few, and the counts stay right', () => {
  const busy = ['s1', 's2'].map((id) => `claude-code:${id}`), was = busy.map((id) => db.prepare('SELECT turn, updated_at FROM chats WHERE id = ?').get(id));
  for (const id of busy) db.prepare("UPDATE chats SET turn = 'working', updated_at = ? WHERE id = ?").run(Date.now(), id);
  const g = chatsByPlace({}).groups.find((x) => x.name === 'Site'); assert.deepEqual([g.count, g.few, g.chats.length, g.chats.filter((c) => c.status === 'working').length], [5, 3, 5, 2]);
  assert.deepEqual(g.chats.map((c) => c.updatedAt), g.chats.map((c) => c.updatedAt).sort((x, y) => y - x), 'the newest first');
  busy.forEach((id, i) => db.prepare('UPDATE chats SET turn = ?, updated_at = ? WHERE id = ?').run(was[i].turn, was[i].updated_at, id));
});
test('only so many sections at once', () => { const { groups, sections } = chatsByPlace({ limit: 2 }); assert.deepEqual([groups.length, sections], [2, 7]); });

test('every repository, folder and website project with chats is a project', () => {
  assert.deepEqual(names(), ['claude Thesis 1', 'folder plain 1', 'folder own 2', 'repo notes 4', 'repo notes 1', 'repo Site 5']);
  const s = one('Site');
  assert.deepEqual([s.repo.toLowerCase(), s.path, s.there, s.auto], ['sample/site', at('code', 'site'), true, 'repo']);
  assert.deepEqual(names(), names()); assert.equal(one('Site').id, s.id, 'it stays the same one');
  assert.deepEqual(listChats(chatsOf(s.id)).chats.map((c) => c.title), ['s5', 's4', 's3', 's2', 's1']);
  assert.deepEqual(listChats(chatsOf(one('Thesis').id)).chats.map((c) => c.title), ['w1']);
});
test('what you add is used instead, never as well', async () => {
  const s = one('Site'), room = () => q('SELECT project_id FROM rooms').get().project_id;
  q("INSERT INTO rooms (id, title, project_id, seats, rounds, lead, status, created_at, updated_at) VALUES ('r', 'r', ?, '[]', 1, 'claude', 'done', 1, 1)").run(s.id);
  const { id } = await projects.save({ path: at('code', 'site'), name: 'My site' }, need);
  assert.equal(id, s.id, 'it takes the place of the one that was found'); assert.equal(room(), id);
  assert.deepEqual(names().filter((n) => /site/i.test(n)), ['repo My site 5']); assert.equal(one('My site').auto, null);
  // A folder around others has all that happened in there. The repositories in it stay projects of their own.
  const code = await projects.save({ path: at('code'), name: 'All my code' }, need);
  assert.deepEqual(names(), ['claude Thesis 1', 'folder plain 1', 'folder All my code 10', 'repo notes 4', 'repo notes 1', 'repo My site 5']);
  assert.equal(listChats(chatsOf(code.id)).counts.all, 10);
  assert.ok(page().includes('All my code 2: o2 o1'), 'and a folder without a repository belongs to it');
  projects.remove(code.id);
  assert.ok(names().includes('folder own 2')); assert.ok(!names().some((n) => n.includes('All my code')));
  // Two for the same place, as it was always possible.
  const twin = await projects.save({ path: at('code', 'site'), repo: 'sample/Site', name: 'Twin' }, need);
  assert.notEqual(twin.id, id); assert.deepEqual(names().filter((n) => /site|twin/i.test(n)).sort(), ['repo My site 5', 'repo Twin 5']);
  assert.equal(chatsByPlace({}).groups.filter((g) => g.count === 5).length, 1);
  assert.deepEqual(projects.remove(twin.id), { back: false });
});
test('what you remove stays away until you add it again or bring it back', async () => {
  const thesis = one('Thesis').id;
  assert.deepEqual(projects.remove(thesis), { back: true });
  assert.ok(!one('Thesis')); chat('w3', 45, { source: 'claude-export', project: 'Thesis', projectKey: 'claude:t', turn: null }); assert.ok(!one('Thesis'));
  const g = chatsByPlace({}).groups.find((x) => x.key === 'claude:t');
  assert.deepEqual([g.name, g.count, g.project], ['Thesis', 2, null], 'its chats are still here, under its name');
  assert.deepEqual(removed().map((r) => [r.name, r.kind]), [['Thesis', 'claude']]);
  projects.restore(thesis); assert.equal(one('Thesis').id, thesis); assert.deepEqual(removed(), []);
  // One of yours goes, and the one that would be found instead doesn't come.
  const mine = one('My site').id;
  assert.deepEqual(projects.remove(mine), { back: true }); assert.ok(!names().some((n) => /site/i.test(n)));
  assert.deepEqual(removed().map((r) => r.name), ['Site']); assert.equal(q('SELECT project_id FROM rooms').get().project_id, null);
  const { id } = await projects.save({ repo: 'sample/site' }, need);
  assert.equal(find().find((p) => p.id === id).path, at('code', 'site'), 'its folder is known'); assert.deepEqual(removed(), []);
});
test('editing one that was found makes it yours', async () => {
  const p = one('plain');
  await projects.save({ id: p.id, name: 'Plain things', path: p.path, repo: '', cloudflare: null }, need);
  chat('p2', 50, { cwd: at('plain') });
  assert.deepEqual([one('Plain things').id, one('Plain things').auto, one('Plain things').chats], [p.id, null, 2]); assert.ok(!one('plain'));
  // A project on a website can get a folder. Then it has the chats of both.
  const t = one('Thesis');
  await projects.save({ id: t.id, name: 'Thesis', path: folder('thesis'), repo: '', cloudflare: null }, need);
  chat('t1', 51, { cwd: at('thesis') });
  assert.deepEqual(names().filter((n) => /thesis/i.test(n)), ['folder Thesis 3']); assert.equal((await projects.view(t.id)).web, 'claude');
  assert.equal(page().filter((n) => /thesis/i.test(n)).length, 1);
});
test('a folder that becomes a repository stays the same project', async () => {
  const own = one('own').id;
  git(at('code', 'own'), 'sample/own'); await repoOf(at('code', 'own')); await repoOf(at('code', 'own', 'src')); await new Promise((r) => setTimeout(r, 700));
  await look();
  assert.deepEqual([one('own').id, one('own').kind, one('own').repo], [own, 'repo', 'sample/own']);
  // Another copy of a repository that's here already: both are one project, and an open page finds the way.
  const copy = folder('copy'); chat('x1', 60, { cwd: copy }); await look();
  const old = one('copy').id;
  q("UPDATE rooms SET project_id = ?").run(old);
  git(copy, 'sample/own'); await new Promise((r) => setTimeout(r, 700)); await look();
  assert.ok(!one('copy')); assert.deepEqual([one('own').id, one('own').chats, one('own').path], [own, 3, copy], 'its folder is the one used last');
  assert.equal(nowAt(old), own); assert.equal(q('SELECT project_id FROM rooms').get().project_id, own); assert.equal((await projects.view(old)).id, own);
  fs.rmSync(copy, { recursive: true }); await new Promise((r) => setTimeout(r, 700)); await look();
  assert.equal(one('own').path, at('code', 'own'), 'one that’s gone isn’t its folder'); assert.equal(one('own').chats, 3);
});

test('protected folders are read only while their project is open', async () => {
  clear();
  const lab = folder('Documents', 'lab'), other = folder('code', 'lab'), touched = watchDisk(), inLab = () => touched.filter((p) => p.includes('Documents'));
  for (const f of [lab, other]) { execFileSync('git', ['init', '-q', '-b', 'main', f]); execFileSync('git', ['-C', f, 'remote', 'add', 'origin', `https://github.com/${f === lab ? 'sample/lab' : 'club/lab'}.git`]); }
  chat('l1', 1, { cwd: lab }); chat('l2', 2, { cwd: path.join(lab, 'src') }); chat('l3', 3, { cwd: other });
  await look();
  assert.deepEqual(names(), ['repo lab 1', 'folder src 1', 'folder lab 1'], 'nobody looked, so they are under the names of their folders');
  const branches = () => projects.list().map((p) => [p.path, p.now.branch]);
  projects.list(); projects.refresh();
  await until(() => branches().find(([p, b]) => p === other && b === 'main'));
  assert.deepEqual(branches().find(([p]) => p === lab), [lab, null]);
  // Not even when you look for a folder in your home folder. Its name is in the list, and that's all.
  assert.deepEqual(browse(home).folders.find((f) => f.name === 'Documents'), { name: 'Documents', path: at('Documents'), git: false });
  assert.deepEqual(inLab(), []);
  const v = await projects.view(find().find((p) => p.path === lab).id);
  assert.deepEqual([v.repo, v.kind, v.git.branch], ['sample/lab', 'repo', 'main']);
  assert.deepEqual(names(), ['repo lab 1', 'repo lab 2'], 'and the folder in it belongs to it');
  assert.equal(listChats({ repo: 'sample/lab' }).counts.all, 2);
  assert.ok(inLab().length); assert.equal(browse(at('Documents')).folders[0].git, true, 'there you are asked, because you went there');
});
test('GitHub isn’t asked about every project all the time', async () => {
  clear();
  for (let i = 0; i < 25; i++) chat(`m${i}`, i, { source: 'codex', repo: `sample/many${i}` });
  chat('g', 30, { source: 'codex', repo: 'gitlab.com/sample/other' });
  const mine = await projects.save({ repo: 'sample/many0' }, need);
  asked.length = 0; projects.list(); projects.refresh();
  await until(() => asked.length >= 30); await new Promise((r) => setTimeout(r, 100));
  const about = [...new Set(asked.map((u) => u.split('/')[3]))].sort();
  assert.deepEqual(about, ['many0', ...Array.from({ length: 9 }, (_, i) => `many${24 - i}`)].sort(), 'the ten used last, one of which isn’t on GitHub, and your own');
  assert.equal(asked.length, 30);
  // Soon after: only your own again. After a while: the found ones too.
  asked.length = 0; await new Promise((r) => setTimeout(r, 150)); projects.refresh(); await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([...new Set(asked.map((u) => u.split('/')[3]))], ['many0']);
  await new Promise((r) => setTimeout(r, 700)); asked.length = 0; projects.refresh(); await until(() => asked.length >= 30);
  // One that's open is asked about, wherever it is in the list.
  const v = await projects.view(one('many3').id); assert.deepEqual(v.github.pulls, []);
  assert.equal((await projects.view(one('other').id)).github, null); assert.ok(mine.id);
});

test('ChatGPT’s export marks the chats of a project, but doesn’t name it', async () => {
  clear();
  const talk = (id, minute, more) => ({ conversation_id: id, title: `About ${id}`, create_time: (T + minute * MIN) / 1000, update_time: (T + minute * MIN) / 1000, current_node: 'a', mapping: { a: { id: 'a', parent: null, message: { id: `${id}-1`, author: { role: 'user' }, create_time: (T + minute * MIN) / 1000, content: { content_type: 'text', parts: [`Hello ${id}`] } } } }, ...more });
  const list = [talk('q1', 1, { gizmo_id: 'g-p-1a' }), talk('q2', 2, { gizmo_id: 'g-custom', conversation_template_id: 'g-p-1a' }), talk('q3', 3, { gizmo_id: 'g-custom', conversation_template_id: 'g-custom' }), talk('q4', 4, { gizmo_id: null }), talk('q5', 5, { conversation_template_id: 'g-p-2b' })];
  // An older version of the app didn't read this. The same file once more adds it.
  importJson(list.map(({ gizmo_id, conversation_template_id, ...c }) => c)); assert.deepEqual(names(), []); importJson(list);
  const all = () => projects.list().map((p) => [p.name, p.unnamed, p.hint, p.chats, p.url]);
  assert.deepEqual(all(), [['ChatGPT project', true, 'About q5', 1, 'https://chatgpt.com/g/g-p-2b/project'], ['ChatGPT project', true, 'About q2', 2, 'https://chatgpt.com/g/g-p-1a/project']]);
  assert.deepEqual(chatsByPlace({}).groups.map((g) => [g.name, g.owner, g.count]), [['ChatGPT project', null, 1], ['ChatGPT project', null, 2], [null, null, 2]], 'without a name there’s nothing to tell apart');
  assert.equal(getChat('chatgpt-export:q1').chat.project, null);
  // The name that you give stays, whatever comes in later.
  const { id } = projects.list()[1];
  await projects.save({ id, name: 'Workshop' }, need); importJson(list);
  assert.deepEqual(all().map(([name, un, , n, url]) => [name, un, n, url]), [['ChatGPT project', true, 1, 'https://chatgpt.com/g/g-p-2b/project'], ['Workshop', false, 2, 'https://chatgpt.com/g/g-p-1a/project']]);
  assert.equal(getChat('chatgpt-export:q1').chat.project, 'Workshop');
});
test('you can choose the project of a website chat, and no export changes that', async () => {
  const [other, mine] = projects.list(), key = (id) => getChat(`chatgpt-export:${id}`).chat.projectKey;
  markChat('chatgpt-export:q4', { project: mine.id }); markChat('chatgpt-export:q1', { project: null });
  importJson([{ conversation_id: 'q1', title: 'About q1', create_time: T / 1000, update_time: (T + 9 * MIN) / 1000, gizmo_id: 'g-p-1a', current_node: 'a', mapping: { a: { id: 'a', parent: null, message: { id: 'q1-1', author: { role: 'user' }, content: { content_type: 'text', parts: ['Hello again'] } } } } }]);
  assert.deepEqual([key('q4'), key('q1'), getChat('chatgpt-export:q1').chat.project], ['chatgpt:g-p-1a', null, null]);
  assert.deepEqual(names(), ['chatgpt ChatGPT project 1', 'chatgpt Workshop 2']);
  // Only on the same website, and only for chats from there.
  chat('k1', 1, { source: 'claude-export', turn: null }); chat('k2', 1, { cwd: at('code', 'site') });
  markChat('claude-export:k1', { project: other.id }); markChat('claude-code:k2', { project: other.id });
  assert.deepEqual([getChat('claude-export:k1').chat.projectKey, getChat('claude-code:k2').chat.projectKey], [null, null]);
});

test('Claude’s projects come with an export, also those without chats', async () => {
  clear();
  const iso = (m) => new Date(T + m * MIN).toISOString(), talk = (uuid, more) => ({ uuid, name: uuid, created_at: iso(0), updated_at: iso(1), chat_messages: [{ uuid: `${uuid}-1`, sender: 'human', text: 'Hello', created_at: iso(0) }], ...more });
  // What an older version of the app stored: only names.
  chat('old1', 1, { source: 'claude-export', project: 'Trip' }); chat('old2', 2, { source: 'claude-export', project: 'project-id:u9' }); chat('old3', 3, { source: 'claude-export' });
  kvSet('claude-projects', { u1: 'Trip' }); q("DELETE FROM kv WHERE key IN ('project-keys', 'web-projects')").run();
  assert.deepEqual(names(), ['claude Claude project 1', 'claude Trip 1'], 'the name of the other one isn’t known yet');
  assert.deepEqual(chatsByPlace({}).groups.map((g) => [g.key, g.name]), [['claude:u9', 'Claude project'], ['claude:u1', 'Trip'], ['', null]]);
  importJson([talk('new1', { project_uuid: 'u1' }), talk('new2', { project_uuid: 'u2' }), talk('new3', {}),
    { uuid: 'u1', name: 'Trip', description: 'A week in May', prompt_template: 'Short answers.', docs: [{ uuid: 'f', filename: 'Map.pdf', content: 'x'.repeat(50) }] },
    { uuid: 'u2', name: 'Empty soon', description: '', prompt_template: '', docs: [] }, { uuid: 'u3', name: 'Study plan', docs: [] }, { uuid: 'u9', name: 'Old one', docs: [] }, { uuid: 'u4', name: 'How to use it', is_starter_project: true, docs: [] }]);
  assert.deepEqual(names().sort(), ['claude Empty soon 1', 'claude Old one 1', 'claude Study plan 0', 'claude Trip 2']);
  const v = await projects.view(one('Trip').id);
  assert.deepEqual([v.web, v.url, v.text], ['claude', 'https://claude.ai/project/u1', { about: 'A week in May', instructions: 'Short answers.', files: ['Map.pdf'] }]);
  assert.equal((await projects.view(one('Study plan').id)).text, null); assert.ok(!JSON.stringify(kvGet('web-projects')).includes('xxxxx'), 'the files themselves stay in the export');
  // One that was deleted at claude.ai is still in the next export, with everything taken out. It goes away here too, unless you have chats of it.
  const gone = (uuid) => ({ uuid, name: '', description: '', is_starter_project: false, prompt_template: '', docs: [{ uuid: 'f', filename: '', content: '' }] });
  importJson([gone('u1'), gone('u3'), gone('u7'), talk('new4', { project_uuid: 'u8' }), gone('u8')]);
  assert.deepEqual(names().sort(), ['claude Claude project 1', 'claude Empty soon 1', 'claude Old one 1', 'claude Trip 2']);
  const trip = await projects.view(one('Trip').id);
  assert.deepEqual([trip.url, trip.text.about], [null, 'A week in May'], 'its page there is gone, what was known about it stays');
});

test('5,000 chats in 120 places', () => {
  clear();
  db.exec('BEGIN');
  for (let i = 0; i < 5000; i++) { const p = i % 120, repo = p < 40 ? `sample/r${p}` : null; upsertChat({ id: `claude-code:b${i}`, provider: 'claude', source: 'claude-code', nativeId: `b${i}`, title: `b${i}`, updatedAt: T + i, cwd: at('big', `f${p}`, i % 3 ? 'src' : ''), repo, messageCount: 2, lastRole: 'assistant' }); }
  db.exec('COMMIT');
  chatsByPlace({});
  const t = performance.now(), { groups, sections } = chatsByPlace({}), took = performance.now() - t, u = performance.now();
  projects.list(); const listed = performance.now() - u;
  assert.deepEqual([groups.length, sections], [60, 120]); assert.equal(groups[0].count, 42);
  assert.deepEqual(groups.slice(0, 7).map((g) => g.chats.length), [3, 3, 3, 3, 3, 1, 1]); // so many sections stay easy to scan
  assert.equal(chatsByPlace({ open: new Map([[groups[6].key, 200]]) }).groups[6].chats.length, 42); assert.equal(chatsByPlace({ open: new Map([[groups[6].key, 10]]) }).groups[6].chats.length, 10);
  assert.ok(took < 400 * SLOW && listed < 400 * SLOW, `${Math.round(took)} and ${Math.round(listed)} ms`);
  console.log(`# ${Math.round(took)} ms for the page, ${Math.round(listed)} ms for the projects`);
});
