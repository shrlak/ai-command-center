// Claude Code in the cloud: finding the chats, telling them apart, bringing their messages over, and writing into them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { app, put, until, zip } from './helper.mjs';

process.env.ACC_PACE = '0.05';
const { calls, get, post } = await app(), chatOf = (n) => get(`chat?id=${encodeURIComponent(id(n))}`);
const cloud = await import('../server/sources/claude-cloud.mjs'), { screenOf } = await import('../server/screen.mjs');
const { q } = await import('../server/db.mjs'), { getChat, listChats, readChat } = await import('../server/store.mjs');
const { importFile } = await import('../server/sources/imports.mjs'), { SCRATCH_DIR, saveSettings } = await import('../server/config.mjs');
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

const FILE = process.env.ACC_FAKE_CLOUD, sid = (n) => `session_01Test${String(n).padStart(12, '0')}`, id = (n) => `claude-cloud:${sid(n)}`;
const world = (w) => put(process.env.ACC_FAKE_WORLD, w), there = () => JSON.parse(fs.readFileSync(FILE, 'utf8')).chats;
// This is Claude Code from before it could be asked what’s archived. test/archive.test.mjs has the one that can.
const set = (chats) => put(FILE, { chats, shelf: 'old' }), change = (n, fn) => { const all = there(); fn(all.find((c) => c.id === sid(n))); set(all); };
const chat = (n, title, repo, age, ...turns) => ({ id: sid(n), title, repo, branch: repo && `claude/branch-${n}`, lines: (turns.length ? turns : [['you', `Question ${n}`], ['claude', `Answer ${n}`]]).map(([by, text, more], i, all) => ({ by, text, at: Date.now() - age - (all.length - 1 - i) * 1000, ...more })) });
const fetchAll = async (max = 30) => { for (let n = 0; n < max; n++) { const p = await until(() => cloud.nextLoad('main', 0.0001) || (q('SELECT COUNT(*) n FROM cloud WHERE gone < 2 AND (loaded_at IS NULL OR stale = 1) AND next_at IS NULL').get().n ? null : 'none')); if (p === 'none') return; await p; } };
const texts = (n) => getChat(id(n)).messages.map((m) => `${m.role === 'user' ? 'you' : 'claude'}: ${m.text}`);
const screen = (name) => cloud.readList(screenOf(fs.readFileSync(path.join(import.meta.dirname, 'cloud-screens', `${name}.txt`), 'utf8'), 400, 60));

test('reads what the real tool draws', () => {
  const { rows } = screen('list');
  assert.equal(rows.length, 20);
  assert.deepEqual(rows.map((r) => r.n), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual([rows[0], rows[3], rows[5].title, rows[19].ago], [{ n: 1, on: true, ago: '7m ago', title: 'Plan the spring garden', key: 'Plan the spring garden#1' }, { n: 4, on: false, ago: '3h ago', title: 'Fix the login page', key: 'Fix the login page#2' }, 'Emoji 🚀 in a title 👩‍💻 here', '1w ago']);
  assert.ok(rows[4].title.length > 150, 'a long title is there in full');
  assert.deepEqual(screen('picked'), { told: { id: 'session_01AAAAAAAAAAAAAAAAAAAAA2', repo: 'example/garden' } });
  assert.deepEqual(screen('trust'), { ask: false, on: false }, 'a question about another folder is none of the app’s business');
  assert.equal(cloud.readList([[...'nothing yet']]), null);
  // The same list while one of the chats runs under Remote Control, and with a column nobody has heard of yet.
  const drawn = (...lines) => cloud.readList(lines.map((l) => [...l]));
  assert.deepEqual(drawn('  Teleport', '', '        Updated  Origin          Session title', '', '  ❯ 1.  59s ago                  Plan the spring garden', '    2.  3m ago   Remote Control  my-laptop-kind-otter', '    10. 2d ago                   Fix  the login page', '', '  ↑/↓ to navigate · enter to resume · esc to cancel'), { why: 'changed' }, 'a row is missing');
  assert.deepEqual(drawn('        Updated  Origin          Session title', '  ❯ 1.  59s ago                  Plan the spring garden', '    2.  3m ago   Remote Control  my-laptop-kind-otter', '  enter to resume'), { rows: [
    { n: 1, on: true, ago: '59s ago', title: 'Plan the spring garden', key: 'Plan the spring garden#1' }, { n: 2, on: false, ago: '3m ago', title: 'my-laptop-kind-otter', key: 'my-laptop-kind-otter#1', remote: true }] });
  assert.deepEqual(drawn('        Updated  Weather  Origin          Session title', '  ❯ 1.  59s ago  Sunny                    Plan the garden', '  enter to resume').rows.map((r) => [r.ago, r.title, r.remote]), [['59s ago', 'Plan the garden', undefined]]);
  assert.deepEqual(drawn('        When     Name', '  ❯ 1.  59s ago  Plan the garden', '  enter to resume'), { why: 'changed' }, 'it says so right away and doesn’t blame the service');
});

test('tells chats with the same name apart', () => {
  const r = (n, title, lo, hi = lo) => ({ n, title, lo, hi, key: `${title}#${n}` }), k = (key, title, lo, hi = lo, place = null) => ({ id: key, title, lo, hi, place });
  const ids = (rows, known, told) => { const m = cloud.match(rows, known, told); return rows.map((x) => m.get(x)?.id ?? null); };
  assert.deepEqual(ids([r(1, 'A', 10), r(2, 'B', 5)], [k('a', 'A', 10), k('b', 'B', 5)]), ['a', 'b']);
  assert.deepEqual(ids([r(1, 'A', 90)], [k('a', 'A', 10, 10, 3)]), ['a'], 'the only one of that name in the last list, and something happened in it');
  assert.deepEqual(ids([r(1, 'A', 90)], [k('a', 'A', 10)]), [null], 'an old one that wasn’t in the list could also be a new chat');
  assert.deepEqual(ids([r(1, 'A', 5, 9), r(2, 'A', 5, 9)], [k('x', 'A', 7, 7, 2), k('y', 'A', 8, 8, 1)]), ['y', 'x'], 'nothing moved, so the order is the same');
  assert.deepEqual(ids([r(1, 'A', 90), r(2, 'A', 7)], [k('x', 'A', 7, 7, 2), k('y', 'A', 8, 8, 1)]), [null, 'x'], 'one of the two moved');
  assert.deepEqual(ids([r(1, 'A', 90), r(2, 'A', 7)], [k('x', 'A', 7, 7, 2), k('y', 'A', 8, 8, 1)], new Map([['A#1', 'y']])), ['y', 'x'], 'once Claude Code has said which one it is');
  const s = cloud.span('3h ago', 10 * HOUR, 10 * HOUR + 5);
  assert.deepEqual(s, { lo: 6 * HOUR, hi: 7 * HOUR + 5 });
  assert.equal(cloud.span('3h', 0, 0), null);
});

test('brings every chat over with its repository, branch and messages', async () => {
  set([chat(1, 'Fix the logger', 'sample/sensor-logger', 3 * MIN, ['you', 'Please fix it.'], ['claude', 'On it.', { more: true }], ['you', 'And add a test.', { midway: true }], ['claude', 'Both done.']),
    chat(2, 'Same name', 'sample/robotics-site', 2 * HOUR), chat(3, 'Same name', null, 2 * HOUR + 60_000), chat(4, 'Long one', null, 3 * DAY, ['you', 'Summary', { cut: true }], ['claude', 'Going on.'])]);
  assert.equal(await cloud.syncClaudeCloud(), 4);
  assert.deepEqual(listChats().chats.filter((c) => c.source === 'claude-cloud').sort((a, b) => a.id.localeCompare(b.id)).map((c) => [c.id, c.title, c.repo, c.messages, c.url]), [
    [id(1), 'Fix the logger', 'sample/sensor-logger', 0, `https://claude.ai/code/${sid(1)}`], [id(2), 'Same name', 'sample/robotics-site', 0, `https://claude.ai/code/${sid(2)}`],
    [id(3), 'Same name', null, 0, `https://claude.ai/code/${sid(3)}`], [id(4), 'Long one', null, 0, `https://claude.ai/code/${sid(4)}`]]);
  assert.deepEqual((await chatOf(4)).cloud, { here: false, error: null, cut: false, gone: false });
  await fetchAll();
  assert.deepEqual(texts(1), ['you: Please fix it.', 'claude: On it.', 'you: And add a test.', 'claude: Both done.']);
  const c = getChat(id(1)).chat, long = (await chatOf(4));
  assert.deepEqual([c.branch, c.repo, c.cwd, c.status, c.unread, c.resume], ['claude/branch-1', 'sample/sensor-logger', null, 'waiting', false, `claude --teleport ${sid(1)}`]);
  assert.ok(Math.abs(c.updatedAt - (Date.now() - 3 * MIN)) < 30_000, 'the time is that of the last message');
  assert.deepEqual([long.cloud, long.same, texts(4)], [{ here: true, error: null, cut: true, gone: false }, true, ['claude: Going on.']]);
  assert.deepEqual(cloud.cloudCount(), { total: 4, here: 4, away: 0 });
  assert.deepEqual(fs.readdirSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects')).filter((d) => /scratch-cloud/.test(d)).flatMap((d) => fs.readdirSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', d))), [], 'no copy stays behind');
});

test('asks nothing twice, and fetches only what has news', async () => {
  assert.equal(await cloud.syncClaudeCloud(), 0);
  const before = q('SELECT loaded_at FROM cloud WHERE id = ?').get(sid(2)).loaded_at;
  await fetchAll();
  assert.equal(q('SELECT loaded_at FROM cloud WHERE id = ?').get(sid(2)).loaded_at, before);
  change(2, (c) => c.lines.push({ by: 'you', text: 'One more thing.', at: Date.now() - 2000 }, { by: 'claude', text: 'Sure.', at: Date.now() - 1000 }));
  await cloud.syncClaudeCloud(); await fetchAll();
  assert.deepEqual(texts(2).slice(-2), ['you: One more thing.', 'claude: Sure.']);
  assert.equal(getChat(id(2)).chat.unread, true, 'that is new to you');
  change(1, (c) => { c.title = 'Fix the logger, for good'; });
  await cloud.syncClaudeCloud();
  assert.equal(getChat(id(1)).chat.title, 'Fix the logger, for good');
  assert.equal(listChats({ limit: 200 }).chats.filter((c) => c.source === 'claude-cloud').length, 4, 'a new name is not a new chat');
});

test('the chat in front of you is followed without waiting for the list', async () => {
  const more = (text) => change(2, (c) => c.lines.push({ by: 'claude', text, at: Date.now() - 500 }));
  await fetchAll();
  more('A look nobody waits for.');
  assert.equal(cloud.nextLoad('main', 0.0001), null, 'the list hasn’t said anything, and you aren’t looking at it');
  assert.equal(getChat(id(2)).messages.at(-1).text, 'Sure.');
  await post('chat/read', { id: id(2), on: true });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return texts(2).at(-1) === 'claude: A look nobody waits for.'; });
  assert.equal(getChat(id(2)).chat.unread, false, 'you saw it come in');
  assert.equal(cloud.nextLoad('main', 1000), null, 'not again before its turn');
  assert.equal(cloud.nextLoad('widget', 0.0001), null, 'and only while the window is open');
  await post('chat/read', { id: id(2), on: false });
  assert.equal(cloud.nextLoad('main', 0.0001), null, 'nor once you’ve left it');
});

test('writes into a chat, and the answer arrives there', async () => {
  change(1, (c) => { c.next = ['It is tested now.']; });
  assert.deepEqual(await post('chat/say', { id: id(1), text: 'Did you test it?' }), { id: id(1) });
  const sent = await until(async () => { const d = (await chatOf(1)); return d.turns.at(-1)?.state === 'done' && d; });
  assert.equal(sent.chat.status, 'working', 'Claude is at it, although the message hasn’t turned up yet');
  const call = calls().findLast((c) => c.args.includes('--cloud'));
  assert.deepEqual([call.args.slice(0, 3), call.prompt], [['-p', '--cloud', sid(1)], 'Did you test it?']);
  await until(async () => { await cloud.nextLoad('main', 0.0001); return texts(1).at(-1) === 'claude: It is tested now.'; });
  assert.deepEqual(texts(1).slice(-2), ['you: Did you test it?', 'claude: It is tested now.']);
  assert.equal(getChat(id(1)).chat.status, 'waiting');
});

test('says why a message didn’t arrive', async () => {
  world({ cloud: { fails: true } });
  await post('chat/say', { id: id(2), text: 'Hello?' });
  const t = await until(async () => { const x = (await chatOf(2)).turns.at(-1); return x?.state === 'failed' && x; });
  assert.deepEqual([t.error, t.gone], ['Claude’s service didn’t answer. The app tries again by itself.', false]);
  world({});
  await post('chat/drop', { id: id(2), turn: t.id });
  change(2, (c) => { c.archived = true; });
  await post('chat/say', { id: id(2), text: 'Hello?' });
  const g = await until(async () => { const x = (await chatOf(2)).turns.at(-1); return x?.state === 'failed' && x; });
  assert.deepEqual([g.error, g.gone], ['This chat is archived at claude.ai, so nothing can be added to it.', true]);
});

test('an archived chat counts as done, and comes back', async () => {
  assert.equal(getChat(id(2)).chat.status, 'done', 'Claude Code has just said so');
  change(3, (c) => { c.archived = true; });
  await cloud.syncClaudeCloud();
  assert.notEqual(getChat(id(3)).chat.status, 'done', 'once can be a hiccup');
  await cloud.syncClaudeCloud();
  for (const n of [2, 3]) {
    assert.equal(getChat(id(n)).chat.status, 'done');
    assert.deepEqual([(await chatOf(n)).same, (await chatOf(n)).cloud.gone], [false, true]);
    change(n, (c) => { c.archived = false; });
  }
  await cloud.syncClaudeCloud();
  for (const n of [2, 3]) assert.equal(getChat(id(n)).chat.status, 'waiting');
});

test('a chat under Remote Control in the list doesn’t keep the others from coming in', async () => {
  const before = there(), far = { ...chat(50, 'my-laptop-kind-otter', null, 30_000), remote: true };
  set([...before, far, chat(51, 'Newer than that', 'sample/sensor-logger', 5000)]);
  assert.equal(await cloud.syncClaudeCloud(), 1);
  await cloud.syncClaudeCloud(); await fetchAll();
  assert.deepEqual([texts(51), getChat(id(51)).chat.repo], [['you: Question 51', 'claude: Answer 51'], 'sample/sensor-logger']);
  assert.equal(getChat(id(50)), null, 'it runs on your computer, and comes from there');
  assert.ok(!there().some((c) => c.opened), 'the app never opens it');
  assert.ok([1, 2, 3, 4].every((n) => getChat(id(n)).chat.status !== 'done'), 'nothing counts as gone');
  // Archived at claude.ai is still noticed while such a chat is in the list.
  change(51, (c) => { c.archived = true; }); await cloud.syncClaudeCloud(); await cloud.syncClaudeCloud();
  assert.equal(getChat(id(51)).chat.status, 'done');
  set(before); q('DELETE FROM cloud WHERE id = ?').run(sid(51));
});

test('a chat whose last reply was cut off doesn’t look busy for good, and archived stays archived', async () => {
  const before = there(), at = Date.now() - 3 * HOUR;
  set([...before, { ...chat(60, 'Cut off', null, 3 * HOUR, ['you', 'Do it.'], ['claude', 'On it.', { more: true }]) }]);
  await cloud.syncClaudeCloud(); await fetchAll();
  const c = () => getChat(id(60)).chat; assert.equal(texts(60).length, 2); assert.ok(Math.abs(c().updatedAt - at) < 5 * MIN, 'the time of its last message, not of fetching it'); assert.equal(c().status, 'waiting');
  // Claude Code still lists it once it's archived. Writing in it tells.
  change(60, (x) => { x.archived = x.listed = true; });
  await assert.rejects(cloud.sendToCloud(sid(60), 'Hello?'), /is archived at claude.ai/); assert.equal(c().status, 'done');
  await cloud.syncClaudeCloud(); await cloud.syncClaudeCloud(); assert.equal(c().status, 'done', 'being in the list says nothing');
  change(60, (x) => { x.archived = false; x.lines.push({ by: 'you', text: 'Go on.', at: Date.now() - 2000 }, { by: 'claude', text: 'Done.', at: Date.now() - 1000 }); });
  await cloud.syncClaudeCloud(); await fetchAll(); assert.equal(c().status, 'waiting', 'something new happened, so it’s back');
  set(before); q('DELETE FROM cloud WHERE id = ?').run(sid(60)); q('DELETE FROM chats WHERE id = ?').run(id(60));
});

test('takes a list of older chats, and fetches those one by one', async () => {
  const old = Array.from({ length: 22 }, (_, i) => chat(100 + i, `Old ${i}`, i % 2 ? 'sample/old-things' : null, (30 + i) * DAY)), from = Date.now() - 100 * DAY;
  old[3].archived = true;
  set([...there(), ...old]);
  const row = (c) => [c.id.slice(8), c.repo ? 0 : -1, 0, Math.floor((c.lines.at(-1).at - from) / MIN), c.archived ? 1 : 0, c.title];
  const file = path.join(path.dirname(FILE), 'cloud-list.json');
  fs.writeFileSync(file, JSON.stringify({ kind: 'claude-code-cloud', from, repos: ['sample/old-things'], chats: [...old.map(row), [sid(1).slice(8), 0, 0, 5, 0, 'An older name'], ['../x', 0, 0, 5, 0, 'Not an id']] }));
  const r = await importFile(file);
  assert.deepEqual([r.claude, r.added], [23, 22]);
  assert.equal(getChat(id(1)).chat.title, 'Fix the logger, for good', 'what the list says is older than what the app knows');
  assert.equal(getChat(id(103)).chat.status, 'done');
  await cloud.syncClaudeCloud(); await fetchAll();
  assert.deepEqual(cloud.cloudCount(), { total: 26, here: 26, away: 0 });
  assert.deepEqual([texts(121), getChat(id(121)).chat.repo, getChat(id(121)).chat.unread], [['you: Question 121', 'claude: Answer 121'], 'sample/old-things', false]);
  assert.notEqual(getChat(id(121)).chat.status, 'done', 'one that isn’t among the newest 20 is still there');
});

test('a chat that moved to another repository, and one that was deleted', async () => {
  change(101, (c) => { c.repo = 'sample/new-home'; });
  set(there().filter((c) => c.id !== sid(102)));
  for (const n of [101, 102]) cloud.wantCloud(id(n), { again: true });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return q('SELECT gone FROM cloud WHERE id = ?').get(sid(102)).gone; });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return q('SELECT repo FROM cloud WHERE id = ?').get(sid(101)).repo === 'sample/new-home'; });
  assert.equal(getChat(id(102)).chat.status, 'done');
  assert.deepEqual(texts(102), ['you: Question 102', 'claude: Answer 102'], 'what the app has, it keeps');
});

test('a chat that can’t be fetched says why, in Claude Code’s own words, and comes later', async () => {
  set([...there(), chat(300, 'Out of reach', 'sample/old-things', 20 * MIN)]);
  await cloud.syncClaudeCloud();
  world({ cloud: { fails: true } });
  cloud.wantCloud(id(300), { again: true });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return q('SELECT error FROM cloud WHERE id = ?').get(sid(300)).error; });
  assert.equal((await chatOf(300)).cloud.error, 'Claude Code couldn’t fetch this chat. It says: “Unable to connect to API” The app tries again by itself.');
  world({});
  await fetchAll();
  await until(async () => { cloud.wantCloud(id(300), { again: true }); await cloud.nextLoad('main', 0.0001); return texts(300).length; });
  assert.deepEqual([texts(300), (await chatOf(300)).cloud.error], [['you: Question 300', 'claude: Answer 300'], null]);
});

test('a chat that Claude opens only on trusted devices says what to do, and holds nothing up', async () => {
  set([{ ...chat(310, 'On my computer', 'sample/old-things', 5 * MIN), trusted: true }, chat(311, 'The next one', 'sample/old-things', 6 * MIN), ...there()]);
  await cloud.syncClaudeCloud(); await fetchAll();
  const { cloud: before } = await chatOf(310);
  assert.match(before.error, /only opens on a trusted device.*claude \/login/); assert.equal(before.trust, true); assert.equal(cloud.cloudCount().away, 1, 'Settings doesn’t promise that it comes by itself');
  assert.deepEqual(texts(311), ['you: Question 311', 'claude: Answer 311']);
  change(310, (c) => { c.trusted = false; });
  await post('cloud/fetch', { id: id(310) });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return texts(310).length; });
  const { cloud: after } = await chatOf(310);
  assert.deepEqual([after.error, after.trust], [null, undefined]);
});

test('says when signing in doesn’t help, or when nothing can be registered right now', async () => {
  const on = (n, refusal) => ({ ...chat(n, `Refused ${n}`, 'sample/old-things', 5 * MIN), trusted: true, refusal });
  set([on(314, 'This session requires a trusted device, and this computer isn\'t recognized as one. Sign in with `/login` in Claude Code on this computer to enroll it (`claude auth login` does not enroll), then try again.'),
    on(315, 'This session requires a trusted device, and it still refused this computer after its trusted-device enrollment was renewed. Open the session at claude.ai/code or in the Claude app instead.'),
    on(316, 'This session requires a trusted device, and this computer isn\'t one. Open it at claude.ai/code or in the Claude app to verify your device and keep using the session.'),
    on(317, 'This session requires a trusted device, and enrolling devices is paused right now. Try again later.'), ...there()]);
  await cloud.syncClaudeCloud(); await fetchAll();
  const is = async (n) => { const { error, trust, says, elsewhere } = (await chatOf(n)).cloud; return [/Signing in once more doesn’t change that|within 10 minutes|isn’t registering any computers/.exec(error)?.[0], !!trust, !!elsewhere, says]; };
  assert.deepEqual((await is(314)).slice(0, 3), ['within 10 minutes', true, false]); assert.match((await is(314))[3], /does not enroll/);
  for (const n of [315, 316]) assert.deepEqual(await is(n), ['Signing in once more doesn’t change that', false, true, undefined]);
  assert.deepEqual(await is(317), ['isn’t registering any computers', false, false, undefined]);
});

test('such a chat comes in by itself after the sign-in, while it’s open or when it’s opened again', async () => {
  set([{ ...chat(312, 'Also on my computer', 'sample/old-things', 5 * MIN), trusted: true }, ...there()]);
  await cloud.syncClaudeCloud(); await fetchAll(); await cloud.nextLoad('main', 0.0001);
  const error = () => q('SELECT error, tries FROM cloud WHERE id = ?').get(sid(312));
  assert.match(error().error, /trusted device/);
  // The words 1.4.0 has stored are understood as well.
  q('UPDATE cloud SET error = ?, next_at = ? WHERE id = ?').run('Claude Code couldn’t fetch this chat. It says: “elevated session requires a trusted device” The app tries again by itself.', Date.now() + 9 * 3600e3, sid(312));
  assert.equal((await chatOf(312)).cloud.trust, true);
  readChat(id(312), true); // you're looking at it
  await post('cloud/fetch', { id: id(312) });
  const before = error().tries;
  await until(async () => { await cloud.nextLoad('main', 0.0001); return error().tries >= before + 2; }); // it goes on trying while the steps are on the screen
  change(312, (c) => { c.trusted = false; });
  await until(async () => { await cloud.nextLoad('main', 0.0001); return texts(312).length; });
  assert.equal((await chatOf(312)).cloud.error, null);
  readChat(id(312), false);
});

test('asks before it lets Claude Code use its folder, unless the AIs may do everything', async () => {
  saveSettings({ may: 'read' });
  world({ cloud: { trust: true } });
  await assert.rejects(cloud.syncClaudeCloud(), { why: 'ask' });
  cloud.allowFolder();
  assert.equal(await cloud.syncClaudeCloud(), 0);
  assert.equal(JSON.parse(fs.readFileSync(process.env.ACC_FAKE_WORLD, 'utf8')).cloud.trust, false);
  saveSettings({ may: 'all' });
});

test('the session that talks with Duet isn’t one of your chats', async () => {
  const { kvSet } = await import('../server/db.mjs'); kvSet('duet', { bridge: sid(900).replace('session_', 'cse_') });
  set([...there(), chat(900, 'AI Command Center', null, 2 * MIN), chat(901, 'AI Command Center', null, 40 * MIN)]);
  await cloud.syncClaudeCloud();
  assert.equal(getChat(id(900)), null); assert.equal(getChat(id(901)).chat.title, 'AI Command Center', 'one of your own with this name is');
});

test('says what is wrong when there is no list', async () => {
  world({ cloud: { fails: true } }); await assert.rejects(cloud.syncClaudeCloud(), { why: 'service' });
  world({ cloud: { screen: ['', '  Something new'.padEnd(20), '  Welcome to Claude Code'] } }); await assert.rejects(cloud.syncClaudeCloud(), { why: 'first' });
  world({ cloud: { screen: ['  Teleport', '        Updated  Session title', '  1.  soon   A chat', '  enter to resume'] } }); await assert.rejects(cloud.syncClaudeCloud(), { why: 'changed' });
  world({});
  assert.ok(!fs.readdirSync(path.join(SCRATCH_DIR, 'cloud')).some((f) => /\.log$/.test(f) && Date.now() - parseInt(f, 10) > MIN), 'logs don’t pile up');
});

test('on a trusted device such a chat opens and takes your messages', async () => {
  const was = there(); set([{ ...chat(320, 'Here on this computer', 'sample/old-things', 5 * MIN), trusted: 'here', next: ['Seen.'] }, chat(321, 'Any other', 'sample/old-things', 6 * MIN), ...was]);
  await cloud.syncClaudeCloud(); await fetchAll();
  assert.deepEqual([texts(320), texts(321).length, (await chatOf(320)).cloud.error], [['you: Question 320', 'claude: Answer 320'], 2, null]);
  await post('chat/say', { id: id(320), text: 'Can you see this?' });
  await until(async () => (await chatOf(320)).turns.at(-1)?.state === 'done');
  assert.equal(there().find((c) => c.id === sid(320)).lines.filter((l) => l.text === 'Can you see this?').length, 1, 'sent once');
});
