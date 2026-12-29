// What came with version 2: files on a message, handing a chat on, answers side by side, scheduled work, the summary, notices, the forecast and issues.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, app, held, until } from './helper.mjs';

process.env.ACC_PACE = '0.02';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { listen } = await import('../server/events.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

const enc = encodeURIComponent, find = async (title) => (await a.get('chats?limit=200')).chats.find((c) => c.title === title), open = (id) => a.get(`chat?id=${enc(id)}`);
const done = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
const upload = async (name, bytes) => { const r = await a.raw('POST', '/api/attach', { body: bytes, headers: { 'x-command-center': '1', 'x-file-name': enc(name) } }); if (r.status !== 200) throw new Error(r.json.error); return r.json; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('files: each AI gets the path and may open the folder, Codex also gets the picture', async () => {
  const pic = await upload('../wiring:plan.png', PNG), txt = await upload('Messwerte ü.csv', 'a,b\n1,2\n');
  assert.equal(pic.name, '.._wiring_plan.png'.replace(/^\.+/, '')); assert.ok(pic.image && !txt.image);
  assert.equal(path.dirname(path.dirname(pic.path)), path.join(process.env.ACC_HOME, 'attachments'));
  const n = a.calls().length, { id } = await a.post('rooms', { seats: SEATS, places: [], text: 'What do you see?', files: [pic.path, txt.path], mode: 'compare' });
  const room = await a.idle(id), calls = a.calls().slice(n);
  assert.match(room.messages[0].text, /^What do you see\?\n\nAttached files:\n- .+plan\.png\n- .+Messwerte ü\.csv$/);
  for (const ai of ['claude', 'chatgpt', 'gemini']) {
    const c = calls.find((x) => x.id === ai && x.prompt.includes('What do you see?')); assert.ok(c, ai); assert.ok(c.prompt.includes(pic.path), ai);
    const all = [...c.args, c.cwd].join('\n'); assert.ok(all.includes(path.dirname(pic.path)) && all.includes(path.dirname(txt.path)), `${ai} may open both`);
    assert.equal(c.args.includes('-i') && c.args[c.args.indexOf('-i') + 1] === pic.path, ai === 'chatgpt', ai);
  }
  const shown = await a.raw('GET', `/api/attachment?path=${enc(pic.path)}`); assert.equal(shown.status, 200); assert.equal(shown.headers['content-type'], 'image/png');
  for (const p of [txt.path, '/etc/passwd', `${pic.path}/../../../data.db`, path.join(process.env.ACC_HOME, 'attachments', 'x.png')]) assert.equal((await a.raw('GET', `/api/attachment?path=${enc(p)}`)).status, 404, p);
  await assert.rejects(a.post('rooms', { seats: SEATS, text: 'x', files: ['/etc/passwd'] }), /no longer there/);
  await assert.rejects(upload('empty.txt', ''), /empty/);
  const comma = await upload('pump, front.png', 'x'), list = await upload('a, b.csv', 'x'); assert.deepEqual([path.basename(comma.path), path.basename(list.path)], ['pump_ front.png', 'a, b.csv'], 'Codex takes a comma for the start of the next picture');
  const gone = await upload('gone.txt', 'x'); await a.post('attach/drop', { path: gone.path }); assert.ok(!fs.existsSync(gone.path));
  await a.post('attach/drop', { path: path.join(process.env.ACC_HOME, 'data.db') }); assert.ok(fs.existsSync(path.join(process.env.ACC_HOME, 'data.db')));
});

test('files: a chat that goes on takes them too, and shows your message once', async () => {
  const c = await find('Tests for the CSV importer'), pic = await upload('shot.png', PNG), n = a.calls().length;
  const { id } = await a.post('chat/say', { id: c.id, text: '', files: [pic.path] }), d = await done(id);
  assert.equal(d.messages.filter((m) => m.role === 'user' && m.text.includes(pic.path)).length, 1);
  assert.ok(a.calls().slice(n).some((x) => x.prompt.startsWith('Have a look at this.') && x.args.join('\n').includes(path.dirname(pic.path))));
});

test('hand over: another AI reads everything, works in the same folder, and each message keeps its writer', async () => {
  const c = await find('Tests for the CSV importer'), before = await open(c.id), n = a.calls().length;
  const { id } = await a.post('chat/hand', { id: c.id, to: 'chatgpt', text: 'Go on, please.' });
  assert.notEqual(id, c.id);
  const d = await done(id), call = a.calls().slice(n).find((x) => x.id === 'chatgpt' && x.prompt.includes('Go on, please.'));
  assert.equal(d.chat.provider, 'chatgpt'); assert.equal(d.chat.cwd, c.cwd); assert.equal(call.cwd, fs.realpathSync(c.cwd));
  assert.match(call.prompt, /Until now Claude answered/); assert.match(call.prompt, /^\[Claude\]$/m); assert.ok(!/^\[ChatGPT\]$/m.test(call.prompt));
  assert.ok(d.messages.length > before.messages.length); assert.equal((await open(c.id)).messages.length, before.messages.length, 'the first chat stays as it was');
  // And on to a third one: now two others have written.
  const { id: third } = await a.post('chat/hand', { id, to: 'gemini' }); await done(third);
  const last = a.calls().findLast((x) => x.id === 'gemini' && x.prompt.includes('Please go on from here.'));
  assert.match(last.prompt, /^\[Claude\]$/m); assert.match(last.prompt, /^\[ChatGPT\]$/m); assert.match(last.prompt, /Until now ChatGPT answered/);
  assert.deepEqual((await open(third)).from.voices.map((v) => v.provider), ['claude', 'chatgpt']);
  // Your next message in the second chat goes on there, with the same writers.
  await a.post('chat/say', { id, text: 'One more thing.' }); await done(id);
  const again = a.calls().findLast((x) => x.id === 'chatgpt' && x.prompt.includes('One more thing.')); assert.match(again.prompt, /^\[Claude\]$/m); assert.match(again.prompt, /^\[ChatGPT\]$/m);
  await assert.rejects(a.post('chat/hand', { id, to: 'chatgpt' }), /already in this chat/); await assert.rejects(a.post('chat/hand', { id, to: 'nobody' }), /Pick an AI/);
});

test('side by side: everyone answers at once and alone, and you go on with one', async () => {
  const n = a.calls().length, id = await held(async () => {
    const r = await a.post('rooms', { seats: SEATS, places: [], text: 'Name a sensor.', mode: 'compare' });
    await until(async () => (await a.get(`room?id=${r.id}`)).messages.filter((m) => m.status === 'writing').length === 3); return r.id;
  });
  const room = await a.idle(id); assert.equal(room.mode, 'compare'); assert.deepEqual(room.messages.map((m) => m.author).sort(), ['chatgpt', 'claude', 'gemini', 'you']); assert.ok(room.messages.every((m) => m.kind === 'message'));
  await a.post('room/say', { id, text: 'And why that one?' }); const two = await a.idle(id); assert.equal(two.messages.length, 8);
  const mine = a.calls().slice(n).findLast((x) => x.id === 'claude' && x.prompt.includes('And why that one?')).prompt;
  assert.ok(mine.includes('Name a sensor.')); assert.ok(!/\[(ChatGPT|Gemini)/.test(mine) && !/Gemini|ChatGPT/.test(mine), 'nobody hears of the others');
  await assert.rejects(held(async () => { await a.post('room/say', { id, text: 'Again' }); await a.post('room/keep', { id, provider: 'gemini' }); }), /Wait until/); await a.idle(id);
  const { id: one } = await a.post('room/keep', { id, provider: 'gemini' }), kept = await a.get(`room?id=${one}`);
  assert.deepEqual(kept.seats.map((s) => s.provider), ['gemini']); assert.equal(kept.mode, null); assert.deepEqual([...new Set(kept.messages.map((m) => m.author))], ['you', 'gemini']);
  await a.post('room/say', { id: one, text: 'Tell me more.' }); assert.equal((await a.idle(one)).messages.at(-1).author, 'gemini');
  await a.post('room/say', { id, text: '@ChatGPT only you' }); assert.equal((await a.idle(id)).messages.at(-1).author, 'chatgpt');
});

test('scheduled work: the next time, a start, a missed one, and what can go wrong', async () => {
  const { addTask, listSchedule, lookAtSchedule, nextTime } = await import('../server/schedule.mjs');
  const at = (s) => new Date(s).getTime(); // 2026-12-28 is a Monday
  assert.equal(nextTime({ days: [1, 2, 3, 4, 5], time: '08:05' }, at('2026-12-28T08:04')), at('2026-12-28T08:05')); assert.equal(nextTime({ days: [1, 2, 3, 4, 5], time: '08:05' }, at('2026-12-28T08:05')), at('2026-12-29T08:05'));
  assert.equal(nextTime({ days: [1], time: '08:05' }, at('2026-12-28T09:00')), at('2027-01-04T08:05')); assert.equal(nextTime({ days: [0], time: '00:00' }, at('2026-12-28T09:00')), at('2027-01-03T00:00'));
  const base = { seats: [SEATS[0]], places: [], text: 'Check the sensor log.' }, news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  for (const [when, why] of [[{ time: '25:00', days: [1] }, /time/], [{ time: '08:00', days: [] }, /at least one day/], [{ time: '08:00', date: '2020-01-01' }, /already passed/], [{ time: '08:00' }, /Enter a day/]]) await assert.rejects(a.post('schedule', { ...base, when }), why);
  await assert.rejects(a.post('schedule', { ...base, text: ' ', when: { time: '08:00', days: [1] } }), /Describe the work/);
  const { id } = await a.post('schedule', { ...base, when: { time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] } }), task = () => listSchedule().find((t) => t.id === id);
  const due = task().nextAt; assert.ok(due > Date.now());
  lookAtSchedule(due + 60_000); assert.ok(task().last, 'it started'); assert.equal(task().nextAt, nextTime({ days: [0, 1, 2, 3, 4, 5, 6], time: '08:00' }, due + 60_000));
  const room = await a.idle(task().last.id); assert.equal(room.messages[0].text, 'Check the sensor log.'); assert.equal(room.messages.at(-1).author, 'claude');
  const next = task().nextAt, first = task().last.id; lookAtSchedule(next + 5 * 3_600_000); assert.equal(task().missedAt, next); assert.equal(task().last.id, first, 'much too late: you decide'); assert.ok(news.some((x) => /didn’t start/.test(x.title)));
  await a.post('schedule/run', { id }); assert.equal(task().missedAt, null); assert.notEqual(task().last.id, first); await a.idle(task().last.id);
  await a.post('schedule/pause', { id, on: true }); lookAtSchedule(task().nextAt + 60_000); assert.ok(task().paused); await a.post('schedule/pause', { id, on: false }); assert.ok(!task().paused);
  const soon = new Date(Date.now() + 26 * 3_600_000), date = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  await a.post('schedule/when', { id, when: { date, time: '10:30' } }); assert.equal(task().days, null); assert.equal(task().nextAt, new Date(`${date}T10:30`).getTime());
  const once = task().nextAt; lookAtSchedule(once + 1000); assert.equal(task().nextAt, null, 'once is once'); lookAtSchedule(once + 90_000_000); await a.idle(task().last.id);
  await a.post('schedule/delete', { id }); assert.ok(!task()); await assert.rejects(a.post('schedule/run', { id }), /no longer exists/);
  const bad = addTask({ seats: [{ provider: 'nobody' }], text: 'x', when: { time: '09:00', days: [1] } }); await assert.rejects(a.post('schedule/run', { id: bad }), /Pick at least one AI/); assert.match(listSchedule().find((t) => t.id === bad).error, /Pick at least one AI/); await a.post('schedule/delete', { id: bad });
});

test('since yesterday: everything that got an answer or waits for you, and nothing older', async () => {
  const t = await a.get('today'), all = (await a.get('chats?limit=200')).chats, from = new Date(); from.setDate(from.getDate() - 1); from.setHours(0, 0, 0, 0);
  assert.equal(t.from, from.getTime()); const ids = new Set([...t.waiting, ...t.done].map((c) => c.id));
  assert.ok(t.done.length + t.waiting.length > 0); assert.ok(t.groups.length > 0);
  for (const c of all) if (c.updatedAt < t.from) assert.ok(!ids.has(c.id), 'older ones stay out');
  assert.equal(new Set([...t.waiting, ...t.done].map((c) => c.id)).size, t.waiting.length + t.done.length, 'nothing twice');
  assert.deepEqual(t.usage.map((u) => u.id).slice(0, 3), ['claude', 'chatgpt', 'gemini']); assert.ok(t.usage[0].tokens > 0);
});

test('notices: an answer, a question of quiet hours, and what you switched off', async () => {
  const { notify, quietNow } = await import('../server/notices.mjs'), news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  const night = [{ days: [2], from: '18:00', to: '21:30' }, { days: [5], from: '23:00', to: '07:00' }], on = (s) => quietNow(night, new Date(s));
  assert.deepEqual(['2026-12-29T17:59', '2026-12-29T18:00', '2026-12-29T21:29', '2026-12-29T21:30', '2026-12-30T19:00', '2027-01-01T23:30', '2027-01-02T06:59', '2027-01-02T07:00', '2027-01-01T06:00'].map(on), [false, true, true, false, false, true, true, false, false]);
  const c = await find('Unit tests for the filter'); await a.post('chat/say', { id: c.id, text: 'Ready?' }); await until(() => news.some((x) => x.id === `chat:${c.id}`));
  const n = news.find((x) => x.id === `chat:${c.id}`); assert.equal(n.title, c.title); assert.match(n.subtitle, /ChatGPT answered/); assert.ok(n.body.length > 0 && n.body.length <= 221); assert.equal(n.to, `#/chats/${enc(c.id)}`);
  assert.equal(news.filter((x) => x.id === n.id).length, 1, 'once');
  await a.post('settings', { notify: { text: false } }); news.length = 0; const { id } = await a.post('rooms', { seats: SEATS, places: [], text: 'Hello all', mode: 'compare' }); await a.idle(id); await until(() => news.some((x) => x.id === `group:${id}`));
  const g = news.find((x) => x.id === `group:${id}`); assert.equal(g.title, 'All answers are there'); assert.ok(!g.body && !g.subtitle, 'nothing of what was said');
  // Quiet now: held back, and one summary later.
  const now = new Date(), hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  await a.post('settings', { notify: { text: true, quiet: [{ days: [0, 1, 2, 3, 4, 5, 6], from: hm(new Date(now - 7_200_000)), to: hm(new Date(+now + 7_200_000)) }] } }); news.length = 0;
  notify('replies', { id: 'x', title: 'x' }); notify('replies', { id: 'y', title: 'y' }); notify('limits', { id: 'z', title: 'z' }); assert.equal(news.length, 0);
  await a.post('settings', { notify: { quiet: [] } }); await until(() => news.some((x) => x.id === 'quiet')); assert.match(news.find((x) => x.id === 'quiet').body, /2 new replies, 1 change to a limit/);
  news.length = 0; await a.post('settings', { notify: { replies: false } }); notify('replies', { id: 'x', title: 'x' }); await a.post('settings', { notify: { replies: true, on: false } }); notify('limits', { id: 'x', title: 'x' }); assert.equal(news.length, 0); await a.post('settings', { notify: { on: true } });
  for (const bad of [{ quiet: [{ days: [9], from: '10:00', to: '11:00' }] }, { quiet: [{ days: [1], from: '10', to: '11:00' }] }, { quiet: 'x' }, { daily: '8' }]) await assert.rejects(a.post('settings', { notify: bad }));
  // The daily one, at its time and only once.
  await a.post('settings', { notify: { daily: hm(new Date(Date.now() - 60_000)) } }); if (new Date().getHours() || new Date().getMinutes()) { await until(() => news.some((x) => x.id === 'daily')); await new Promise((r) => setTimeout(r, 1000)); assert.equal(news.filter((x) => x.id === 'daily').length, 1); assert.equal(news.find((x) => x.id === 'daily').to, '#/home/today'); }
  await a.post('settings', { notify: { daily: '' } });
});

test('notices: a question can be answered right there, but only if all of it can be read', async () => {
  const { emit } = await import('../server/events.mjs'), news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
  // Handed over before, so there are two of that name.
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Tests for the CSV importer' && x.source === 'claude-code'), ask = (what, id = Math.random().toString(36).slice(2)) => { news.length = 0; emit('chat-delta', { id: c.id, turn: { ask: { id, verb: 'run', what } } }); return news[0]; };
  // The real way: the AI asks, the notice carries what the app needs for “Allow”, and the answer counts once.
  await a.post('chat/say', { id: c.id, text: 'Run the tests, true', may: 'run' }); const n = await until(() => news.find((x) => x.id === `ask:${c.id}`));
  assert.deepEqual([n.title, n.subtitle, n.body, n.to], [c.title, 'Claude wants to run a command', 'python -m pytest', `#/chats/${enc(c.id)}`]); assert.equal(n.ask, (await open(c.id)).turns[0].ask.id);
  await new Promise((r) => setTimeout(r, 300)); assert.equal(news.filter((x) => x.id === n.id).length, 1, 'once');
  await a.post('chat/answer', { id: c.id, ask: n.ask, yes: true }); await done(c.id); await assert.rejects(a.post('chat/answer', { id: c.id, ask: n.ask, yes: true }), /no longer open/);
  // Cut off, or shown differently from what would run: no buttons, only the way to the chat.
  assert.ok(ask('ls').ask); for (const what of [`echo ${'x'.repeat(300)}`, 'rm *.txt', 'ls  >  out', 'ls\nrm notes.txt', 'echo `whoami`']) { const x = ask(what); assert.equal(x.id, `ask:${c.id}`); assert.equal(x.ask, undefined, what); }
  await a.post('settings', { notify: { text: false } }); const hidden = ask('ls'); assert.ok(!hidden.ask && !hidden.body, 'what isn’t shown can’t be allowed'); await a.post('settings', { notify: { text: true } });
  await a.post('settings', { notify: { questions: false } }); assert.equal(ask('ls'), undefined); await a.post('settings', { notify: { questions: true } });
});

test('the forecast: when a limit runs out at this pace', async () => {
  const { keepReading, runsOut } = await import('../server/pace.mjs'), H = 3_600_000, now = Date.now(), reset = now + 3 * H, put = (key, list, r = reset) => list.forEach(([ago, used]) => keepReading('claude', { key, used, resetsAt: r }, now - ago * 60_000));
  put('t1', [[60, 40], [30, 55], [0, 70]]); assert.ok(Math.abs(runsOut('claude', 't1', now) - (now + H)) < 90_000, '30% in an hour, 30% left');
  put('t2', [[60, 10], [0, 12]]); assert.equal(runsOut('claude', 't2', now), null, 'lasts until the reset');
  put('t3', [[5, 10], [0, 60]]); assert.equal(runsOut('claude', 't3', now), null, 'five minutes say too little');
  put('t4', [[200, 40], [140, 70]]); assert.equal(runsOut('claude', 't4', now), null, 'nobody is using it now');
  put('t5', [[60, 90]], now - 10 * 60_000); put('t5', [[0, 5]]); assert.equal(runsOut('claude', 't5', now), null, 'a new window starts over');
  put('t6', [[60, 95], [0, 100]]); assert.equal(runsOut('claude', 't6', now), null, 'used up is no forecast');
  put('t7', [[24 * 60, 20], [12 * 60, 50], [0, 80]], now + 4 * 24 * H); assert.ok(Math.abs(runsOut('claude', 't7', now) - (now + 8 * H)) < 90_000, 'the weekly one over a day');
});

test('GitHub: an issue from an answer, and plain words when the token may not', async () => {
  const made = await a.post('github/issue', { repo: 'sample/sensor-logger', title: 'Use two buffers', body: '# Why' }); assert.ok(made.number > 14); assert.match(made.url, /^https:\/\/github\.com\/sample\/sensor-logger\/issues\/\d+$/);
  await assert.rejects(a.post('github/issue', { repo: 'sample/notes', title: 'x' }), /may read here, but not write issues/); await assert.rejects(a.post('github/issue', { repo: '../x', title: 'x' }), /Pick a repository/); await assert.rejects(a.post('github/issue', { repo: 'sample/sensor-logger', title: ' ' }), /title/);
});
