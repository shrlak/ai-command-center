// Grok from version 2 on: it keeps its chats in a database, and the app has Grok's own service play them back.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WORK, app, put, until } from './helper.mjs';

const world = (more = {}) => put(process.env.ACC_FAKE_WORLD, { grok: { version: '2.0.25', ...more } });
process.env.ACC_PACE = '0.05';
const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { q, kvSet } = await import('../server/db.mjs');
const { checkProvider } = await import('../server/limits.mjs');
const { inUse, providerBin } = await import('../server/cli.mjs');
const { stoppedAtLimit } = await import('../server/again.mjs');
const { grokFiles, grokHosted, ownSessions, syncGrok } = await import('../server/sources/grok.mjs');
const { grokText, grokUser, hostNote, hostStep, hostSteps, hostTurn } = await import('../demo/fakes/resume.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 12 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

const MODEL = 'grok-9.6', cwd = path.join(a.dir, 'projects', 'notes');
const check = () => checkProvider('grok', { now: true });
const open = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
const texts = (d) => d.messages.map((m) => `${m.role === 'user' ? 'you' : 'ai'}: ${m.text}`);
const settled = (id) => until(async () => { const d = await open(id); return !d.turns.some((t) => t.state === 'working') && d; });
const calls = (from = 0) => a.calls().slice(from).filter((c) => c.id === 'grok');
const row = (id) => q('SELECT * FROM chats WHERE id = ?').get(id);
const dirOf = (sid) => path.join(grokHosted(), sid);
/** Writes a chat the way the new Grok does. turn: what a finished turn used. */
function write(sid, steps, { turns = [], runs = false, touch = true, ...about } = {}) {
  hostStep(sid, ...steps); if (touch) fs.writeFileSync(path.join(dirOf(sid), 'grok-last-active-at'), new Date().toISOString());
  const c = { title: 'A test', cwd, model: MODEL, created: Date.now() - 60_000, updated: Date.now(), ...about };
  for (const turn of turns) hostNote(sid, c, { runs, turn });
  hostNote(sid, c, { runs });
}
/** Two changes within a few milliseconds can have the same time on Linux, so there's a short break after each reading. */
const sync = async () => { const n = await syncGrok(); await new Promise((r) => setTimeout(r, 12)); return n; };
async function make(steps, more) { const sid = randomUUID(); write(sid, steps(sid), more); await sync(); return { sid, id: `grok:${sid}` }; }
const talk = (s, n = 1, from = 0) => Array.from({ length: n }, (_, i) => [grokUser(s, `Question ${from + i}`, from + i, MODEL), grokText(s, `Answer ${from + i}`)]).flat();
let old; // a chat from before the update

test('after the update to the new Grok the old chats are still there, and its week is read the new way', async () => {
  old = (await a.get('chats?provider=grok')).chats.find((c) => c.title === 'Faster import for big files');
  // One message of it had to wait for the limit, still in the old Grok. Its first try is in Grok's file, but not in the app.
  world({ version: '1.0.116', out: Date.now() + 3600_000 }); await a.post('chat/may', { id: old.id, may: 'all' }); await a.post('chat/say', { id: old.id, text: 'Is it worth it?' });
  await until(async () => (await open(old.id)).again); world({ version: '1.0.116' }); await check(); await a.post('again/now', { kind: 'chat', id: old.id });
  await until(async () => { const x = await open(old.id); return !x.turns.length && !x.again && x.chat.status === 'waiting'; });
  const before = texts(await open(old.id)); assert.equal(before.filter((t) => t === 'you: Is it worth it?').length, 1); assert.equal(before.length, 5);
  world({ week: 40 }); await check();
  const g = (await a.get('state')).providers.grok;
  assert.equal(g.status.state, 'ready'); assert.equal(g.status.version, '2.0.25'); assert.equal(g.status.plan, 'Grok Premium'); assert.deepEqual(g.limits.map((l) => [l.label, l.left]), [['Weekly', 60]]); assert.ok(g.limits[0].resetsAt > Date.now());
  world({ week: 0 }); await check(); assert.equal((await a.get('state')).providers.grok.limits[0].left, 100, 'a week that nobody used yet');
  world({ unconfirmed: true }); await check(); assert.match((await a.get('state')).providers.grok.status.limitsError, /can’t be reached/);
  world({ week: 40 }); await check();
  await sync(); assert.deepEqual(texts(await open(old.id)), before);
});
test('its chats come in with name, folder, model, level, times and what they used', async () => {
  const at = Date.now() - 5 * 60_000, c = await make((s) => [grokUser(s, 'Which card is fastest?', 0, MODEL, at), grokText(s, 'The blue one.', at + 2000)], { title: 'Fast cards', level: 'low', turns: [hostTurn(MODEL, {}, 't1', at + 3000)] }), d = await open(c.id);
  assert.deepEqual(texts(d), ['you: Which card is fastest?', 'ai: The blue one.']); assert.equal(d.messages[0].ts, at);
  assert.equal(d.chat.title, 'Fast cards'); assert.equal(d.chat.cwd, cwd); assert.deepEqual(d.model.noted, { model: MODEL, level: 'low' }); assert.equal(d.chat.status, 'waiting'); assert.equal(d.chat.resume, `grok --resume ${c.sid}`); assert.equal(row(c.id).updated_at, at + 3000);
  assert.deepEqual({ ...q('SELECT input, cached, output, model FROM usage WHERE chat_id = ?').get(c.id) }, { input: 2000, cached: 7000, output: 600, model: MODEL });
});
test('you see that it works, and the answer once it’s there', async () => {
  const c = await make((s) => talk(s), { turns: [hostTurn(MODEL)] });
  write(c.sid, [grokUser(c.sid, 'And now?', 1, MODEL)], { runs: true });
  const busy = await until(async () => { const d = await open(c.id); return d.chat.status === 'working' && d; }); // the app notices by itself
  assert.equal(busy.messages.at(-1).text, 'And now?'); assert.equal(busy.elsewhere, 'busy');
  write(c.sid, [grokText(c.sid, 'Now it’s done.')], { turns: [hostTurn(MODEL)] });
  const done = await until(async () => { const d = await open(c.id); return d.chat.status === 'waiting' && d; });
  assert.deepEqual(texts(done).slice(2), ['you: And now?', 'ai: Now it’s done.']); assert.equal(q('SELECT COUNT(*) n FROM usage WHERE chat_id = ?').get(c.id).n, 2);
  // A mark that stays or goes on its own is noticed as well.
  fs.writeFileSync(path.join(dirOf(c.sid), 'grok-started-run'), 'x'); await sync(); assert.equal(row(c.id).turn, 'working');
  fs.rmSync(path.join(dirOf(c.sid), 'grok-started-run')); await sync(); assert.equal(row(c.id).turn, 'waiting');
});
test('a long chat comes in whole, and later only what’s new is asked for', async () => {
  const c = await make((s) => talk(s, 230)); // 460 steps, more than two pages
  assert.equal(row(c.id).message_count, 460); assert.deepEqual(texts(await open(c.id)).slice(-2), ['you: Question 229', 'ai: Answer 229']);
  const { newest } = JSON.parse(q('SELECT state FROM files WHERE path = ?').get(path.join(dirOf(c.sid), 'meta.json')).state); assert.deepEqual([newest.from, newest.turn], [458, 229]);
  write(c.sid, talk(c.sid, 1, 230)); await sync();
  assert.equal(row(c.id).message_count, 462); assert.equal(await sync(), 0, 'nothing is read twice');
  assert.deepEqual(q('SELECT text FROM messages WHERE chat_id = ? ORDER BY seq').all(c.id).map((m) => m.text), Array.from({ length: 231 }, (_, i) => [`Question ${i}`, `Answer ${i}`]).flat(), 'and all in their order');
});
test('after going back in Grok, the app forgets the same messages', async () => {
  const c = await make((s) => talk(s, 3)), file = path.join(dirOf(c.sid), 'store.jsonl');
  fs.writeFileSync(file, hostSteps(c.sid).slice(0, 2).map((l) => `${JSON.stringify(l)}\n`).join(''));
  write(c.sid, [grokUser(c.sid, 'Another question', 1, MODEL), grokText(c.sid, 'Another answer')]); await sync();
  assert.deepEqual(texts(await open(c.id)), ['you: Question 0', 'ai: Answer 0', 'you: Another question', 'ai: Another answer']);
});
test('helpers and the app’s own questions stay out, and a chat that Grok’s list forgot comes in', async () => {
  const helper = await make(talk, { hidden: true, touch: false }), lost = await make(talk, { hidden: true, title: 'Not in the list' }), mine = randomUUID();
  assert.equal(row(helper.id), undefined); assert.equal(row(lost.id).title, 'Not in the list'); assert.equal(row(lost.id).message_count, 2); assert.equal(row(lost.id).cwd, cwd);
  kvSet('grok-own', [...ownSessions(), mine]); write(mine, talk(mine)); await sync(); assert.equal(row(`grok:${mine}`), undefined);
  kvSet('grok-own', ownSessions().filter((x) => x !== mine)); fs.rmSync(dirOf(mine), { recursive: true });
  const empty = await make(() => []); assert.equal(row(empty.id), undefined, 'nothing was said yet');
});
test('an old chat goes on in the new Grok as the same chat, with its times', async () => {
  const before = (await open(old.id)).messages, n = a.calls().length;
  assert.equal((await a.post('chat/say', { id: old.id, text: 'Yes, measure it.' })).id, old.id);
  const d = await settled(old.id), [call] = calls(n);
  assert.equal(call.prompt, 'Yes, measure it.'); assert.ok(call.args.includes('--always-approve'));
  assert.deepEqual(texts(d).slice(0, before.length + 1), [...before.map((m) => `${m.role === 'user' ? 'you' : 'ai'}: ${m.text}`), 'you: Yes, measure it.']); assert.match(d.messages.at(-1).text, /With 5 million rows/);
  assert.deepEqual(d.messages.slice(0, before.length).map((m) => m.ts), before.map((m) => m.ts), 'the new Grok doesn’t know when that was, the app does'); assert.ok(d.messages.every((m) => m.ts));
  assert.equal(grokFiles(old.id.slice(5)).length, 2); await sync(); assert.equal((await open(old.id)).messages.length, d.messages.length, 'the old file no longer counts');
  assert.equal((await a.get('chats?provider=grok&limit=200')).chats.filter((c) => c.id === old.id).length, 1); assert.equal(d.chat.title, old.title);
  await a.post('chat/say', { id: old.id, text: 'Once more' }); const again = await settled(old.id); assert.equal(texts(again).filter((t) => t === 'you: Once more').length, 1); assert.equal(texts(again).filter((t) => t === 'you: Yes, measure it.').length, 1);
});
test('a chat that stopped at the limit in its own window is recognized, and any other failure isn’t', async () => {
  const failed = () => hostTurn(MODEL, { inputTokens: 0, cachedReadTokens: 0, outputTokens: 0 }, `failed:${randomUUID()}`), back = Date.now() + 5 * 3600_000, one = (s) => [grokUser(s, 'Go', 0, MODEL)];
  const other = await make(one, { turns: [failed()] }); assert.equal(stoppedAtLimit('grok', other.sid), null, 'there’s still something left');
  world({ out: back }); const c = await make(one, { turns: [failed()] });
  assert.deepEqual(stoppedAtLimit('grok', c.sid), { provider: 'grok', name: 'Grok', at: back }); assert.equal((await a.get('state')).providers.grok.limits[0].left, 0, 'the ring knows at once'); assert.equal((await open(c.id)).stopped.provider, 'grok');
  const long = await make(one, { turns: [hostTurn(MODEL, {}, 'failed:x', Date.now() - 5 * 3600_000)] }); assert.equal(stoppedAtLimit('grok', long.sid), null, 'nobody knows why something failed hours ago');
  world({ week: 40 }); await check(); await sync(); assert.equal(stoppedAtLimit('grok', c.sid).at, back, 'it still stopped there');
  write(c.sid, [grokUser(c.sid, 'Go on', 1, MODEL)], { runs: true }); await sync(); assert.equal(stoppedAtLimit('grok', c.sid), null, 'you went on yourself');
});
test('a used-up week waits for the reset in the app too', async () => {
  const back = Date.now() + 3 * 3600_000; world({ out: back }); await a.post('chat/say', { id: old.id, text: 'And with 10 million rows?' });
  const d = await until(async () => { const x = await open(old.id); return x.again && x; }); assert.deepEqual(d.again.providers, ['grok']);
  world({ week: 40 }); await check(); await a.post('again/now', { kind: 'chat', id: old.id });
  const done = await until(async () => { const x = await open(old.id); return !x.turns.length && !x.again && x; });
  assert.equal(texts(done).filter((t) => t === 'you: And with 10 million rows?').length, 1); assert.match(done.messages.at(-1).text, /With 5 million rows/);
});
test('in a group it has its seat and leaves nothing behind', async () => {
  const n = a.calls().length, before = fs.readdirSync(grokHosted()).length;
  const r = await a.idle((await a.post('rooms', { seats: [{ provider: 'claude', role: 'planner' }, { provider: 'grok', role: 'critic' }], lead: 'grok', text: WORK })).id);
  assert.ok(r.messages.every((m) => m.status === 'done' && (m.text || m.stage === 'pass'))); assert.equal(r.messages.at(-1).author, 'grok'); assert.equal(calls(n).length, r.messages.filter((m) => m.author === 'grok').length); assert.deepEqual(ownSessions(), []); assert.equal(fs.readdirSync(grokHosted()).length, before);
});
test('Grok’s service runs only while there’s something to ask', async () => {
  // The app also looks at Grok's limits now and then, which has nothing to do with this. If reading the chats started the service each time, this would never be true.
  const bin = providerBin('grok'); await until(async () => { if (inUse(bin)) return false; await sync(); return inUse(bin) === 0; });
  await make(talk); await until(() => inUse(bin) === 0);
});
test('back on the old Grok, its new chats stay readable in the app', async () => {
  const c = await make(talk), bin = providerBin('grok'), use = (p) => a.post('settings', { binPaths: { grok: p } }), had = (await a.get('state')).settings.binPaths.grok, another = path.join(a.dir, 'another-grok.mjs');
  fs.writeFileSync(another, `import ${JSON.stringify(`file://${bin}`)};\n`);
  world({ version: '1.0.116' }); await use(another); await check();
  write(c.sid, talk(c.sid, 1, 1)); await until(() => inUse(bin) === 0); assert.equal(await sync(), 0); assert.equal(row(c.id).message_count, 2);
  assert.equal((await a.get('sync')).sources.find((s) => s.key === 'grok').error, null, 'that’s no error');
  world({ week: 40 }); await use(had); await check(); await sync(); assert.equal(row(c.id).message_count, 4, 'and everything comes in once the new one is back');
});
