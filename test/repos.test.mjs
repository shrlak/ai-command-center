// Which repository a folder belongs to, and that nobody is asked about protected folders on a Mac. All folders and names are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { empty, until, watchDisk } from './helper.mjs';

const dir = empty(), home = path.join(dir, 'me');
Object.assign(process.env, { HOME: home, ACC_GUARD: '1', ACC_PACE: '0.005' });
fs.mkdirSync(home);
const seen = watchDisk();
const { guarded, looked, remoteIn, repoKnown, repoNow, repoOf, startRepos } = await import('../server/repos.mjs');
const { oldLinks, syncClaudeCode } = await import('../server/sources/claude-code.mjs');
const { oldRepos, syncCodex } = await import('../server/sources/codex.mjs');
const { getChat, listChats } = await import('../server/store.mjs');
const { q } = await import('../server/db.mjs');

const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const at = (...p) => path.join(home, ...p);
/** A folder with the few files of Git that matter. */
const git = (folder, ...remotes) => { put(path.join(folder, '.git', 'config'), `[core]\n\tbare = false\n${remotes.map(([n, url]) => `[remote "${n}"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/${n}/*\n`).join('')}`); return folder; };
const origin = (name) => ['origin', `https://github.com/${name}.git`];
const now = new Date().toISOString();
const claudeFile = (id) => path.join(dir, 'claude', 'projects', '-p', `${id}.jsonl`);
const claude = (id, cwd, ...more) => put(claudeFile(id), [{ type: 'user', uuid: `${id}-1`, cwd, timestamp: now, message: { role: 'user', content: `Hello ${id}` } }, ...more].map((l) => `${JSON.stringify(l)}\n`).join(''));
const codexLines = (id, cwd, url) => [{ timestamp: now, type: 'session_meta', payload: { id, cwd, instructions: 'x'.repeat(90_000), git: { branch: 'main', repository_url: url } } }, { timestamp: now, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Hello ${id}` }] } }].map((l) => `${JSON.stringify(l)}\n`).join('');
const codexFile = (id) => path.join(dir, 'codex', 'sessions', '2026', '12', '01', `rollout-${id}.jsonl`);
const repo = (id) => getChat(id).chat.repo;

test('the rule about protected places', () => {
  const on = (p, mac = true) => guarded(p, { home: '/Users/me', mac });
  for (const p of ['/Users/me/Desktop', '/Users/me/Documents/code/app', '/Users/me/documents/app', '/Users/me/Downloads/', '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/app', '/Users/me/Library/CloudStorage/Drive/app', '/Volumes/Disk/app', '/System/Volumes/Data/Users/me/Documents/app', '/Users/me/code/../Documents/app']) assert.equal(on(p), true, p);
  for (const p of ['/Users/me', '/Users/me/code/app', '/Users/me/Documents2/app', '/Users/me/code/Documents', '/Users/you/Documents', '/Users/me/Library/Application Support', '/private/tmp/x', '/', '', null]) assert.equal(on(p), false, String(p));
  assert.equal(on('/Users/me/Documents/app', false), false); // only a Mac asks
});
test('the address of a remote', () => {
  assert.equal(remoteIn('[remote "up"]\n url = a\n[remote "origin"]\n\turl = "b" ; mine\n\turl = c\n'), 'b');
  assert.equal(remoteIn('[Remote "up"]\r\n URL=git@github.com:o/n.git # x\r\n[branch "main"]\r\n url = no\r\n'), 'git@github.com:o/n.git');
  assert.equal(remoteIn('[remote "a"]\nurl = a\n[remote "b"]\nurl = b\n'), null);
  assert.equal(remoteIn('[url "git@github.com:"]\n insteadOf = gh:\n[core]\n url = x\n'), null);
});
test('a folder, a folder inside it, one without a remote, one without Git', async () => {
  const app = git(at('code', 'app'), ['fork', 'https://github.com/you/app'], origin('sample/app')), own = git(at('code', 'own'));
  fs.mkdirSync(path.join(app, 'web', 'src'), { recursive: true }); fs.mkdirSync(at('code', 'plain'));
  assert.deepEqual(await repoOf(app), { repo: 'sample/app', root: app, there: true });
  assert.deepEqual(await repoOf(path.join(app, 'web', 'src')), { repo: 'sample/app', root: app, there: true });
  assert.deepEqual(await repoOf(path.join(app, 'gone', 'deep')), { repo: 'sample/app', root: app, there: true }); // the folder is gone, the repository around it isn't
  assert.deepEqual(await repoOf(own), { repo: null, root: own, there: true });
  assert.deepEqual(await repoOf(git(at('code', 'lab'), ['up', 'ssh://git@gitlab.example.com:22/team/lab.git'])), { repo: 'gitlab.example.com/team/lab', root: at('code', 'lab'), there: true });
  assert.equal(await repoOf(at('code', 'plain')), null);
  assert.equal(await repoOf(null), null); assert.equal(await repoOf('not/a/whole/path'), null);
});
test('a home folder that is a repository itself doesn’t swallow the folders in it', async () => {
  git(home, origin('sample/dotfiles'));
  fs.mkdirSync(at('notes'));
  assert.equal(await repoOf(at('notes')), null);
  assert.equal((await repoOf(home)).repo, 'sample/dotfiles');
});
test('worktrees and submodules, as Git itself makes them', async () => {
  const main = at('code', 'real'), run = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...a], { cwd, stdio: 'ignore' });
  fs.mkdirSync(main, { recursive: true });
  run(main, 'init', '-b', 'main'); run(main, 'remote', 'add', 'origin', 'git@github.com:sample/real.git'); run(main, 'commit', '--allow-empty', '-m', 'one');
  run(main, 'worktree', 'add', at('elsewhere', 'feature')); run(main, 'worktree', 'add', path.join(main, '.claude', 'worktrees', 'quick'));
  assert.deepEqual(await repoOf(at('elsewhere', 'feature')), { repo: 'sample/real', root: main, there: true });
  assert.deepEqual(await repoOf(path.join(main, '.claude', 'worktrees', 'quick', 'src')), { repo: 'sample/real', root: main, there: true });
  assert.deepEqual(await repoOf(path.join(main, '.claude', 'worktrees', 'long-gone')), { repo: 'sample/real', root: main, there: true });
  const part = at('code', 'part'); fs.mkdirSync(part);
  run(part, 'init', '-b', 'main'); run(part, 'commit', '--allow-empty', '-m', 'one'); run(main, 'submodule', 'add', part, 'part');
  run(path.join(main, 'part'), 'remote', 'set-url', 'origin', 'https://github.com/sample/part');
  assert.deepEqual(await repoOf(path.join(main, 'part')), { repo: 'sample/part', root: path.join(main, 'part'), there: true });
});
test('no program is started for it', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(import.meta.dirname, '..', 'server', 'repos.mjs'), 'utf8'), /child_process|cli\.mjs|spawn|exec\w*\(['"`]/);
});
test('protected places are left alone, also behind links and worktrees, until you open that folder’s project', async () => {
  const docs = git(at('Documents', 'code', 'thesis'), origin('sample/thesis'));
  fs.symlinkSync(at('Documents', 'code'), at('short'));
  put(at('trees', 'draft', '.git'), `gitdir: ${path.join(docs, '.git', 'worktrees', 'draft')}\n`);
  put(path.join(docs, '.git', 'worktrees', 'draft', 'commondir'), '../..\n');
  put(at('odd', '.git'), `gitdir: ${at('Desktop', 'odd-git')}\n`);
  claude('d1', path.join(docs, 'chapter')); claude('d2', at('short', 'thesis')); claude('d3', at('trees', 'draft')); claude('d4', at('odd')); claude('d5', '/Volumes/Disk/app');
  seen.length = 0;
  await syncClaudeCode(); await startRepos(oldRepos, oldLinks); await looked();
  for (const p of [path.join(docs, 'chapter'), at('short', 'thesis'), at('trees', 'draft'), at('odd'), docs]) await repoOf(p);
  assert.ok(seen.length > 20);
  assert.deepEqual(seen.filter((p) => guarded(p)), []);
  for (const id of ['d1', 'd2', 'd3', 'd4', 'd5']) assert.equal(repo(`claude-code:${id}`), null, id);
  assert.equal(repoKnown(at('trees', 'draft')).root, docs); // its own file says which folder it belongs to

  assert.deepEqual(await repoOf(docs, { open: true }), { repo: 'sample/thesis', root: docs, there: true });
  assert.ok(seen.some((p) => guarded(p)));
  assert.equal(repo('claude-code:d3'), 'sample/thesis'); // the worktree elsewhere hears of it
  assert.equal(repoNow(path.join(docs, 'chapter')), 'sample/thesis'); // so does the next chat in there, without a look
});
test('chats get the repository of their folder, new ones right away, and an active folder is looked at again', async () => {
  claude('c1', at('code', 'app', 'web')); claude('c2', path.join(at('code', 'app'), '.claude', 'worktrees', 'gone-too')); claude('c3', at('later'));
  fs.mkdirSync(at('later'));
  await syncClaudeCode(); await looked();
  assert.deepEqual(['c1', 'c2', 'c3'].map((id) => repo(`claude-code:${id}`)), ['sample/app', 'sample/app', null]);
  claude('c4', at('code', 'app', 'web')); await syncClaudeCode();
  assert.equal(repo('claude-code:c4'), 'sample/app'); // nothing had to be waited for
  git(at('later'), origin('sample/later')); // made during the chat
  await until(async () => { claude('c3', at('later'), { type: 'user', uuid: String(Math.random()), timestamp: now, message: { role: 'user', content: 'Go on' } }); await syncClaudeCode(); await looked(); return repo('claude-code:c3') === 'sample/later'; });
  git(at('later'), origin('sample/renamed')); // renamed at GitHub
  await until(async () => { await startRepos(); await looked(); return repo('claude-code:c3') === 'sample/renamed'; });
});
test('a folder that no longer exists keeps the repository it had', async () => {
  fs.rmSync(at('later'), { recursive: true });
  await new Promise((r) => setTimeout(r, 400));
  await startRepos(); await looked();
  assert.equal(repo('claude-code:c3'), 'sample/renamed');
  assert.deepEqual([(await repoOf(at('later'))).repo, repoKnown(at('later')).there], ['sample/renamed', false]);
  claude('c5', at('later')); await syncClaudeCode();
  assert.equal(repo('claude-code:c5'), 'sample/renamed');
});
test('what a session says itself counts where the folder says nothing', async () => {
  const link = (name) => ({ type: 'pr-link', sessionId: 'x', prNumber: 3, prRepository: name });
  const far = at('Documents', 'far');
  put(codexFile('x1'), codexLines('x1', far, 'git@github.com:sample/far.git'));
  put(codexFile('x2'), codexLines('x2', at('code', 'app'), 'https://github.com/sample/old-name.git'));
  claude('p1', at('notes'), link('sample/paper')); claude('p2', at('code', 'app'), link('sample/other')); claude('p3', at('notes'), link('not a name')); claude('p4', far);
  await syncClaudeCode(); await syncCodex(); await looked();
  assert.equal(repo('codex:x1'), 'sample/far');
  assert.equal(repo('claude-code:p4'), 'sample/far'); // the same folder, and Codex knows it
  assert.equal(repo('codex:x2'), 'sample/app'); // the folder knows better
  assert.deepEqual(['p1', 'p2', 'p3'].map((id) => repo(`claude-code:${id}`)), ['sample/paper', 'sample/app', null]);
  claude('p5', far); await syncClaudeCode(); assert.equal(repo('claude-code:p5'), 'sample/far');
});
test('chats that an older version read get their clues too, once, from the ends of their files', async () => {
  const far = at('Documents', 'old'), packed = `${codexFile('y2')}.zst`;
  put(codexFile('y1'), codexLines('y1', at('Documents', 'y1'), 'https://github.com/sample/one'));
  fs.writeFileSync(packed, zlib.zstdCompressSync(Buffer.from(codexLines('y2', far, 'https://github.com/sample/two'))));
  claude('y3', at('Documents', 'y3'), ...Array.from({ length: 40 }, (_, i) => ({ type: 'assistant', uuid: `y3-${i}`, timestamp: now, message: { role: 'assistant', content: [{ type: 'text', text: 'word '.repeat(1000) }] } })), { type: 'pr-link', prRepository: 'sample/three' });
  claude('y4', far);
  await syncClaudeCode(); await syncCodex(); await looked();
  q("UPDATE chats SET repo = NULL WHERE id IN ('codex:y1', 'codex:y2', 'claude-code:y3', 'claude-code:y4')").run();
  q("DELETE FROM kv WHERE key = 'repo-clues'").run();
  seen.length = 0;
  await startRepos(oldRepos, oldLinks);
  assert.deepEqual(['codex:y1', 'codex:y2', 'claude-code:y3', 'claude-code:y4'].map(repo), ['sample/one', 'sample/two', 'sample/three', 'sample/two']);
  assert.ok(seen.includes(claudeFile('y3'))); seen.length = 0;
  await startRepos(oldRepos, oldLinks);
  assert.ok(!seen.some((p) => p.endsWith('.jsonl') || p.endsWith('.zst')));
});
test('chats can be asked for by repository, whatever the case', () => {
  assert.equal(listChats({ repo: 'Sample/APP' }).counts.all, 5);
});
