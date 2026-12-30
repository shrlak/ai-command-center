// The week in review: chats, answers, files and tokens of each project, how far the limits went, and the weekly notice. All names and numbers are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, app, until } from './helper.mjs';

Object.assign(process.env, { TZ: 'America/New_York', ACC_PACE: '0.001' }); // the clocks change there on November 1, 2026
const a = await app();
const { db, kvSet, q } = await import('../server/db.mjs');
const { addMessages, addUsage, summarize, upsertChat } = await import('../server/store.mjs');
const { keepReading } = await import('../server/pace.mjs'), { listen } = await import('../server/events.mjs'), notices = await import('../server/notices.mjs'), week = await import('../server/week.mjs');
const { saveSettings } = await import('../server/config.mjs');
db.exec('DELETE FROM rooms; DELETE FROM room_messages; DELETE FROM usage; DELETE FROM peaks; DELETE FROM readings; DELETE FROM library; DELETE FROM library_days; DELETE FROM queue');
const news = []; listen((type, data) => { if (type === 'notice') news.push(data); });
const HOUR = 3_600_000, DAY = 24 * HOUR, day = (y, m, d, h = 0) => new Date(y, m - 1, d, h).getTime(), MON = day(2026, 10, 26), get = (at = MON) => a.get(`week?start=${at}`), projects = (await a.get('state')).projects, logger = projects.find((p) => p.name === 'Sensor logger'), site = projects.find((p) => p.name === 'Robotics site');
const fails = (job, text) => assert.rejects(job, (e) => { assert.match(e.message, text); return true; });
/** A chat; list: [who, when] for each message. */
function chat(id, provider, cwd, list, more = {}) {
  const source = { claude: 'claude-code', chatgpt: 'codex', gemini: 'antigravity', grok: 'grok' }[provider], full = `${source}:${id}`;
  upsertChat({ id: full, provider, source, nativeId: id, title: id, cwd, createdAt: list[0][1], updatedAt: list.at(-1)[1], turn: 'done', ...more });
  addMessages(full, list.map(([role, ts], i) => ({ mid: `${i}`, role: role === 'you' ? 'user' : 'assistant', text: `${role} ${i}`, ts }))); summarize(full);
  return full;
}
let n = 0; const spend = (provider, chatId, ts, tokens, more) => addUsage({ id: `u${++n}`, provider, source: 'x', chatId, ts, input: tokens - 100, cached: 5_000_000, output: 100, ...more });
const { dayOf } = await import('../server/library.mjs'), file = (p, ids, at) => q('INSERT INTO library_days (day, path, chat, room) VALUES (?, ?, ?, ?)').run(dayOf(at), p, ids.chat || '', ids.room || '');

test('a week with nothing in it', async () => {
  const w = await get(day(2026, 3, 2));
  assert.deepEqual(w.totals, { chats: 0, answers: 0, files: 0, groups: 0, tokens: 0, was: { chats: 0, answers: 0, files: 0, groups: 0, tokens: 0 } }); assert.deepEqual([w.projects, w.queue, w.has], [[], null, false]);
  assert.deepEqual(w.days.map((d) => d.answers), [0, 0, 0, 0, 0, 0, 0]); assert.ok(w.ais.every((x) => x.highest === null && x.full === null && !x.projects.length));
  assert.match((await a.get(`week/text?start=${day(2026, 3, 2)}`)).text, /^# March 2 to March 8, 2026\n\n0 chats, 0 answers, 0 files and 0 groups, with 0 tokens\./);
});

let c1, c2, c3, group;
test('the days of a week, also when the clocks change', async () => {
  const w = await get(); assert.equal(w.end, day(2026, 11, 2)); assert.equal(w.end - w.start, 7 * DAY + HOUR);
  assert.deepEqual(w.days.map((d) => d.at), [26, 27, 28, 29, 30, 31, 32].map((d) => day(2026, 10, d))); assert.equal((await get(MON + 5 * HOUR)).start, MON, 'from the first moment of that day');
  const now = await a.get('week'); assert.equal(new Date(now.start).getDay(), 1); assert.ok(now.start <= Date.now() && now.end > Date.now()); assert.equal(week.monday(day(2026, 11, 1, 23)), MON); assert.equal(week.monday(MON), MON);
});

test('answers, chats and tokens, each for its project', async () => {
  c1 = chat('Fix the logger', 'claude', logger.path, [['you', day(2026, 10, 26, 9)], ['ai', day(2026, 10, 26, 9) + 1], ['ai', day(2026, 10, 26, 9) + 2], ['you', day(2026, 11, 1, 23)], ['ai', day(2026, 11, 1, 23) + 60_000]]); // two pieces of one answer count once, and the last hour of Sunday counts
  c2 = chat('Menu', 'chatgpt', site.path, [['you', MON - 60_000], ['ai', MON], ['you', day(2026, 11, 2)], ['ai', day(2026, 11, 2) + 5]]); // one answer at the first moment, one after the end
  c3 = chat('A question', 'gemini', null, [['you', day(2026, 10, 28, 12)], ['ai', day(2026, 10, 28, 12) + 5]]);
  chat('Only asked', 'claude', logger.path, [['you', day(2026, 10, 29, 12)]]); chat('Last week', 'claude', logger.path, [['you', day(2026, 10, 20)], ['ai', day(2026, 10, 20) + 5]]);
  spend('claude', c1, day(2026, 10, 26, 9), 6000); spend('claude', c1, day(2026, 11, 1, 23), 2000); spend('chatgpt', c2, MON, 1000); spend('gemini', c3, day(2026, 10, 28, 12), 500); spend('claude', null, day(2026, 10, 30), 2000); spend('claude', 'claude-code:deleted', day(2026, 10, 30), 500); spend('claude', c1, MON - 1, 700); spend('chatgpt', c2, day(2026, 11, 2), 900);
  const w = await get();
  assert.deepEqual(w.totals, { chats: 4, answers: 4, files: 0, groups: 0, tokens: 12_000, was: { chats: 2, answers: 1, files: 0, groups: 0, tokens: 700 } });
  assert.deepEqual(w.projects.map((p) => [p.name, p.chats, p.answers, p.tokens, p.share]), [['Sensor logger', 2, 2, 8000, 0.667], ['Robotics site', 1, 1, 1000, 0.083], ['Everything else', 1, 1, 3000, 0.25]]);
  assert.deepEqual(w.projects[0].top, [{ id: c1, title: 'Fix the logger', kind: 'chat' }, { id: 'claude-code:Only asked', title: 'Only asked', kind: 'chat' }]); assert.equal(w.projects.at(-1).id, null);
  const claude = w.ais.find((x) => x.provider === 'claude'); assert.deepEqual([claude.answers, claude.tokens, claude.was], [2, 10_500, { answers: 1, tokens: 700 }]); assert.deepEqual(claude.projects, [{ id: logger.id, name: 'Sensor logger', share: 0.762 }, { id: null, name: 'Everything else', share: 0.238 }]);
  assert.deepEqual(w.days.map((d) => d.answers), [2, 0, 1, 0, 0, 0, 1]); assert.equal(w.has, true);
  // The week after: what came later belongs there.
  assert.deepEqual((await get(day(2026, 11, 2))).totals.answers, 1); assert.equal((await get(day(2026, 11, 2))).totals.was.tokens, 12_000);
});

test('groups: their answers, their project, and what they used', async () => {
  group = randomUUID(); const t = day(2026, 10, 27, 10);
  q("INSERT INTO rooms (id, title, project_id, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, 'Which sensor?', ?, ?, 1, 'claude', '[]', 'idle', ?, ?)").run(group, site.id, JSON.stringify(SEATS), t, t);
  const say = (author, stage, text, status, at) => Number(q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, created_at) VALUES (?, ?, 'message', ?, ?, ?, ?)").run(group, author, stage, text, status, at).lastInsertRowid);
  say('you', null, 'Which one?', 'done', t); const m = say('claude', 'opening', 'This one', 'done', t + 1); say('chatgpt', 'opening', 'That one', 'done', t + 2); say('gemini', 'pass', '', 'done', t + 3); say('gemini', 'discussion', '', 'failed', t + 4); say('duet', 'discussion', 'Both', 'done', t + 5);
  spend('claude', null, t + 1, 3000, { id: `room:${m}`, source: 'group-chat' }); spend('claude', null, t + 1, 400, { id: 'room:999999', source: 'group-chat' });
  const w = await get(), s = w.projects.find((p) => p.name === 'Robotics site');
  assert.deepEqual([w.totals.groups, w.totals.answers, w.totals.chats], [1, 7, 4]); assert.deepEqual([s.groups, s.chats, s.answers, s.tokens], [1, 1, 4, 4000]); assert.deepEqual(s.top[0], { id: group, title: 'Which sensor?', kind: 'group' });
  assert.equal(w.projects.at(-1).tokens, 3400); assert.equal(w.ais.find((x) => x.provider === 'claude').answers, 4, 'Duet answers on Claude’s plan'); assert.ok(!w.ais.some((x) => x.provider === 'duet'));
});

test('files, each counted once', async () => {
  const at = day(2026, 10, 27); file('/w/a.c', { chat: c1 }, at); file('/w/a.c', { room: group }, at); file('/w/b.c', { chat: c1 }, at); file('/w/b.c', { chat: c1 }, at + DAY); file('/w/old.c', { chat: c1 }, MON - 5); file('/w/b.c', { chat: c1 }, day(2026, 11, 2)); file('/w/x.c', { chat: 'claude-code:deleted' }, at);
  const w = await get(); assert.equal(w.totals.files, 2); assert.equal(w.totals.was.files, 1); assert.deepEqual(w.projects.map((p) => [p.name, p.files]), [['Sensor logger', 2], ['Robotics site', 1], ['Everything else', 0]]);
});

test('going on in a new chat or group doesn’t count twice, and nobody gets the answers of another AI', async () => {
  const t = day(2026, 9, 9, 10), was = chat('Bearings', 'claude', null, Array.from({ length: 10 }, (_, i) => [i % 2 ? 'ai' : 'you', t + i * 1000])), before = await get(day(2026, 9, 7)); assert.deepEqual([before.totals.chats, before.totals.answers], [1, 5]);
  // What carryOn() in continue.mjs writes: copies with their old times, then what’s new.
  upsertChat({ id: 'app:on', provider: 'chatgpt', source: 'app', nativeId: 'on', title: 'Bearings', createdAt: t, updatedAt: t + 60_000, turn: 'done' }); q("INSERT INTO messages (chat_id, mid, seq, role, text, ts) SELECT 'app:on', 'e' || seq, seq, role, text, ts FROM messages WHERE chat_id = ?").run(was);
  assert.deepEqual((await get(day(2026, 9, 7))).totals, before.totals); addMessages('app:on', [{ mid: 'u1', role: 'user', text: 'And now?', ts: t + 50_000 }, { mid: 'a1', role: 'assistant', text: 'Now this.', ts: t + 60_000 }]); summarize('app:on');
  const w = await get(day(2026, 9, 7)); assert.deepEqual([w.totals.chats, w.totals.answers], [2, 6]); assert.deepEqual(w.ais.filter((x) => x.answers).map((x) => [x.provider, x.answers]), [['claude', 5], ['chatgpt', 1]]);
  // One answer of a comparison is kept in a group of its own.
  const { keepOne } = await import('../server/rooms.mjs'), r = randomUUID(); q("INSERT INTO rooms (id, title, seats, rounds, lead, context_chats, status, mode, created_at, updated_at) VALUES (?, 'Compare', ?, 0, 'claude', '[]', 'idle', 'compare', ?, ?)").run(r, JSON.stringify(SEATS), t, t);
  for (const [who, text] of [['you', 'q'], ['claude', 'a'], ['gemini', 'b']]) q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, created_at) VALUES (?, ?, 'message', 'compare', ?, 'done', ?)").run(r, who, text, t + 1);
  const two = (await get(day(2026, 9, 7))).totals; assert.deepEqual([two.groups, two.answers], [1, 8]); const kept = keepOne(r, 'claude'); assert.deepEqual((await get(day(2026, 9, 7))).totals, two);
  for (const id of [r, kept]) { q('DELETE FROM room_messages WHERE room_id = ?').run(id); q('DELETE FROM rooms WHERE id = ?').run(id); } for (const id of [was, 'app:on']) { q('DELETE FROM messages WHERE chat_id = ?').run(id); q('DELETE FROM chats WHERE id = ?').run(id); }
});

test('the highest of each limit, for weeks whose readings are long gone', async () => {
  const at = (d, h) => day(2026, 10, d, h), put = (key, label, used, t, reset) => keepReading('claude', { key, label, used, resetsAt: reset }, t);
  put('five_hour', '5-hour', 40.4, at(26, 10), at(26, 14)); put('five_hour', '5-hour', 100, at(26, 13), at(26, 14) + 30_000); put('five_hour', '5-hour', 100, at(26, 13) + 60_000, at(26, 14)); put('five_hour', '5-hour', 99.6, at(29, 13), at(29, 14)); // full in two windows
  put('seven_day', 'Weekly', 100, at(30, 1), day(2026, 11, 3)); put('seven_day', 'Weekly', 100, at(31, 1), day(2026, 11, 3)); // one window, full on two days
  put('other:extra', 'Extra usage', 100, at(30, 1), day(2026, 11, 30)); put('five_hour', '5-hour', 0, at(28, 1), at(28, 5)); put('five_hour', '5-hour', null, at(28, 1), at(28, 5)); put('five_hour', '5-hour', 12, at(28, 1), null); keepReading('chatgpt', { key: 'codex:300', label: '5-hour', used: 61.6, resetsAt: at(28, 5) }, at(28, 3));
  const ai = (w, p) => { const { highest, full } = w.ais.find((x) => x.provider === p); return { highest, full }; };
  assert.deepEqual(ai(await get(), 'claude'), { highest: { key: 'five_hour', label: '5-hour', used: 100 }, full: 3 }); assert.deepEqual(ai(await get(), 'chatgpt'), { highest: { key: 'codex:300', label: '5-hour', used: 62 }, full: 0 }); assert.deepEqual(ai(await get(MON - 7 * DAY), 'claude'), { highest: null, full: null });
  // Two months on, the readings are gone, but not what the review needs. After more than a year that goes too.
  put('five_hour', '5-hour', 5, day(2026, 12, 29), day(2026, 12, 29, 3)); assert.equal(q('SELECT COUNT(*) n FROM readings WHERE at < ?').get(day(2026, 11, 30)).n, 0); assert.equal(ai(await get(), 'claude').full, 3);
  put('five_hour', '5-hour', 5, day(2027, 12, 1), day(2027, 12, 1, 3)); assert.deepEqual(ai(await get(), 'claude'), { highest: null, full: null });
  // The readings from before this version are taken over at the first start.
  db.exec('DELETE FROM peaks; DELETE FROM readings'); q('INSERT INTO readings (provider, key, at, used, resets_at) VALUES (?, ?, ?, ?, ?)').run('claude', 'five_hour', at(27, 3), 77, at(27, 5));
  q("INSERT OR REPLACE INTO limits (provider, key, label, used, resets_at, checked_at, origin) VALUES ('claude', 'five_hour', '5-hour', 5, ?, ?, 'x')").run(at(27, 5), at(27, 3));
  const child = `const { week } = await import(${JSON.stringify(new URL('../server/week.mjs', import.meta.url).href)}); const w = week(${MON}); console.log(JSON.stringify([w.totals.answers, w.ais.find((x) => x.provider === 'claude').highest])); process.exit();`, run = () => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', child], { encoding: 'utf8', env: process.env }).trim().split('\n').at(-1));
  assert.deepEqual(run(), [7, { key: 'five_hour', label: '5-hour', used: 77 }]); assert.deepEqual(run(), [7, { key: 'five_hour', label: '5-hour', used: 77 }]); assert.equal(q('SELECT COUNT(*) n FROM peaks').get().n, 1);
});

test('the queue and failed builds, only as far as anybody knows', async () => {
  assert.equal((await get()).queue, null);
  for (const [i, [state, at]] of [['done', MON], ['done', MON + 5], ['failed', MON + 6], ['stopped', MON + 7], ['done', MON - 1], ['waiting', null]].entries()) db.prepare("INSERT INTO queue (id, state, finished_at, n, title, text, setup, created_at) VALUES (?, ?, ?, 1, 'x', 'x', '{}', 1)").run(`q${i}`, state, at);
  assert.deepEqual((await get()).queue, { done: 2, failed: 1 });
  const b = (at) => ({ repo: 'a/b', name: 'CI', title: 'x', url: 'https://github.com', at }); kvSet('notices:failed', [b(MON + 5), b(MON - 5)]); assert.deepEqual((await get()).builds, { failed: 1 });
  kvSet('notices:failed', Array.from({ length: 30 }, (_, i) => b(MON + (i + 1) * 60_000))); assert.equal((await get()).builds, null, 'the list may have lost some'); assert.deepEqual((await get(day(2026, 11, 2))).builds, { failed: 0 }); kvSet('notices:failed', [b(MON + 5)]);
});

test('as a text to save', async () => {
  q("UPDATE chats SET title = 'Fix | the logger' WHERE id = ?").run(c1); q('UPDATE projects SET name = ? WHERE id = ?').run('Sensor | logger', logger.id);
  const { name, text } = await a.get(`week/text?start=${MON}`); assert.equal(name, 'Week of 2026-10-26.md');
  assert.match(text, /^# October 26 to November 1, 2026\n\n4 chats, 7 answers, 2 files and 1 group, with 15 thousand tokens\.\nThe week before: 2 chats, 1 answer, 1 file and 0 groups, with 700 tokens\.\n/);
  assert.match(text, /\| Sensor \\\| logger \| 2 \| 2 \| 2 \| 52% \|\n/); assert.match(text, /- \*\*Claude\*\*: 4 answers, 14 thousand tokens\. Highest limit: 5-hour, 77% used\. Most of it went to /); assert.match(text, /- Sunday: 1 answer\n/); assert.match(text, /Queue: 2 done, 1 failed\.\n1 build failed on GitHub\.\n$/); assert.ok(!/!|undefined|NaN|null/.test(text));
  q('UPDATE projects SET name = ? WHERE id = ?').run('Sensor logger', logger.id);
});

test('the weekly notice: at its time, once, and never during quiet hours', async () => {
  await fails(a.post('settings', { notify: { weekly: 'sunday' } }), /Pick a day and a time/); await fails(a.post('settings', { notify: { weekly: 'sun 25:00' } }), /Pick/); await fails(a.post('settings', { notify: { weekly: 5 } }), /Pick/);
  assert.equal((await a.get('state')).settings.notify.weekly, ''); await a.post('settings', { notify: { weekly: 'sun 18:00' } }); assert.equal((await a.get('state')).settings.notify.weekly, 'sun 18:00');
  const at = (d, h, m = 0) => new Date(2026, 10, d, h, m), sent = () => news.splice(0).filter((x) => x.id === 'weekly');
  notices.weekly(at(1, 17, 59)); notices.weekly(at(2, 18)); assert.deepEqual(sent(), []);
  notices.weekly(at(1, 18, 5)); notices.weekly(at(1, 18, 6)); assert.deepEqual(sent(), [{ id: 'weekly', title: 'Your week', body: '7 answers, 2 files and 1 group, most of it for “Sensor logger”.', to: '#/usage/week' }]);
  notices.weekly(at(8, 21, 1)); assert.deepEqual(sent(), [], 'too late to be news'); await a.post('settings', { notify: { quiet: [{ days: [0], from: '17:00', to: '19:00' }] } }); notices.weekly(at(8, 18, 30)); assert.deepEqual(sent(), []);
  notices.weekly(at(8, 19, 5)); assert.equal(sent().length, 1, 'after the quiet hours');
  // On Monday morning it's about the week that's over, and without names if you don't want any.
  await a.post('settings', { notify: { weekly: 'mon 08:00', quiet: [], text: false } }); notices.weekly(at(2, 8)); assert.equal(sent()[0].body, '7 answers, 2 files and 1 group.');
  await a.post('settings', { notify: { on: false } }); notices.weekly(at(9, 8)); assert.deepEqual(sent(), []); await a.post('settings', { notify: { on: true, weekly: '' } }); notices.weekly(at(9, 8)); assert.deepEqual(sent(), []);
  assert.equal(week.weekLine(day(2026, 3, 6)), 'No answers this week.');
});

test('the notice comes by itself', async () => {
  const now = new Date(Date.now() - 60_000), days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']; news.length = 0;
  saveSettings({ notify: { weekly: `${days[now.getDay()]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` } }); notices.startNotices();
  if (now.getDate() === new Date().getDate()) { await until(() => news.some((x) => x.id === 'weekly')); await new Promise((r) => setTimeout(r, 200)); assert.equal(news.filter((x) => x.id === 'weekly').length, 1); }
});

test('what can’t be right isn’t taken', async () => { for (const s of ['x', 'NaN', '1e99']) await fails(a.get(`week?start=${s}`), /Say which week/); await fails(a.get('week/text?start=x'), /Say which week/); });

test('a long history is quick', async () => {
  db.exec('BEGIN'); for (let i = 0; i < 1500; i++) { const t = day(2026, 6, 1) + i * HOUR; chat(`h${i}`, 'claude', logger.path, [['you', t], ['ai', t + 5], ['you', t + 9], ['ai', t + 20]]); spend('claude', `claude-code:h${i}`, t, 1000); } db.exec('COMMIT');
  const t = performance.now(); assert.equal((await get(day(2026, 7, 6))).totals.answers, 336); assert.ok(performance.now() - t < 600, `${performance.now() - t} ms`);
});
