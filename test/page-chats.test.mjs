// Your chats, used through the app's own pages in a real browser: found, read, answered, limited, continued.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { SLOW, app, put, until } from './helper.mjs';

process.env.ACC_PACE = '0.01'; // the cloud is asked every few seconds, not every few minutes
const a = await app();
const { startBackground } = await import('../server/index.mjs'), again = await import('../server/again.mjs'), cloud = await import('../server/sources/claude-cloud.mjs');
const { sampleCloud } = await import('../demo/cloud.mjs');
put(process.env.ACC_FAKE_CLOUD, sampleCloud(Date.now()));
startBackground();
const all = async () => (await a.get('chats?limit=200')).chats;
await until(async () => (await all()).filter((c) => c.source !== 'claude-cloud' || c.messages).length === 32 && Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1));
const open = await browser(a.port);

const HOUR = 3600_000, chat = async (title, source) => (await all()).find((c) => c.title === title && (!source || c.source === source));
const at = (c) => `#/chats/${encodeURIComponent(c.id)}`, world = (w = {}) => put(process.env.ACC_FAKE_WORLD, w);
const lastCall = (id) => a.calls().filter((c) => c.id === id && c.prompt && c.prompt !== 'archive' && !c.prompt.startsWith('{"type":"control_request"')).at(-1), after = (args, name) => args[args.indexOf(name) + 1];
const bubbles = (p) => p.run(() => [...document.querySelectorAll('.thread .msg')].map((m) => { const b = m.querySelector('.bubble'), r = b?.getBoundingClientRect(), t = document.querySelector('.thread').getBoundingClientRect(); return { you: m.dataset.you === 'true', ai: m.dataset.ai, typing: b?.dataset.typing === 'true', text: b?.innerText.trim() || '', side: r && (r.left - t.left > t.right - r.right ? 'right' : 'left') }; }));
const fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
/** Writes in the chat that is open, and waits for the answer to it. */
const say = async (p, name, text) => {
  await p.type(`Message ${name}`, text); await p.key('Enter');
  await p.until(async () => { const b = await bubbles(p), i = b.findLastIndex((x) => x.you && x.text === text); return i >= 0 && b[i + 1] && !b.at(-1).you && !b.at(-1).typing && b.at(-1).text; }, `No answer from ${name}`);
  return bubbles(p);
};

test('every chat of every AI is in the list, under its repository, with the app it comes from', NEEDS, async () => {
  const p = await open('#/chats'), chats = await all(); await p.see('32 chats');
  const sections = () => p.run(() => { const out = []; for (const e of document.querySelectorAll('aside h2, aside a[href^="#/chats/"]')) { if (e.closest('.at-work-now')) continue; if (e.tagName === 'H2') out.push([e.innerText.replace(/\s+/g, ' ').trim(), []]); else (out.at(-1) || out[out.push(['', []]) - 1])[1].push([decodeURIComponent(e.hash.slice(8)), e.innerText.replace(/\s+/g, ' ')]); } return out; });
  // What's at work stands at the top, and only there.
  const above = await p.until(async () => { const r = await p.run(() => [...document.querySelectorAll('.at-work-now a[href^="#/chats/"]')].map((e) => [decodeURIComponent(e.hash.slice(8)), e.innerText.replace(/\s+/g, ' ')])); return r.length === 2 && r; }), busy = new Set(above.map(([id]) => id)), rest = 32 - above.length;
  assert.deepEqual([...busy].sort(), chats.filter((c) => c.status === 'working').map((c) => c.id).sort());
  const repo = (await sections()).filter(([name]) => name), sum = repo.reduce((n, [name]) => n + Number(/, (\d+) chats?$/.exec(name)[1]), 0); assert.equal(sum, rest); assert.match(repo.map(([name]) => name).join('|'), /Robotics site , 3 chats/); assert.ok(repo.every(([, r]) => r.length && r.every(([id]) => !busy.has(id))));
  await p.click(/^Show all 5/, 'aside'); await p.see('Show fewer', 'aside');
  for (const [name, r] of repo) { const of = new Set(r.map(([id]) => chats.find((c) => c.id === id).repo).filter(Boolean)); assert.ok(of.size < 2, `${name} holds one repository`); }
  const links = () => p.run(() => document.querySelectorAll('aside :not(.at-work-now) > ul a[href^="#/chats/"], aside .places a[href^="#/chats/"]').length);
  await p.choose('Arrange chats', 'Newest'); await p.until(async () => (await links()) === rest);
  // A chat whose messages arrive just now moves up, so the times are asked for again until both agree.
  let order; await p.until(async () => { const now = new Map((await all()).map((c) => [c.id, c.updatedAt])); order = (await sections()).flatMap(([, r]) => r.map(([id]) => now.get(id))); return order.length === rest && order.every((t, i) => !i || order[i - 1] >= t); }, () => `Not the newest first: ${order}`);
  const listed = [...above, ...(await sections()).flatMap(([, r]) => r)], rows = new Map(listed);
  assert.deepEqual(listed.map(([id]) => id).sort(), chats.map((c) => c.id).sort(), 'each of them once');
  const APP = { 'claude-code': 'Claude Code', 'claude-cloud': 'Claude Code in the cloud', cowork: 'Claude Cowork', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok Build', 'claude-export': 'Claude', 'chatgpt-export': 'ChatGPT', 'gemini-export': 'Gemini', 'grok-export': 'Grok' };
  assert.deepEqual([...new Set(chats.map((c) => c.source))].sort(), Object.keys(APP).sort(), 'the sample has a chat from everywhere');
  for (const c of chats) assert.ok(rows.get(c.id).includes(APP[c.source]), `${c.title}: ${rows.get(c.id)}`);
  await p.choose('Arrange chats', 'By app'); await p.see('Claude Cowork', 'aside h2'); assert.equal(await links(), rest);
  // Once you narrow the list down, there's no part of its own for them, and they stand in their place again.
  await p.click('Claude', 'aside'); await p.gone('Working now', 'aside'); await p.until(async () => { const r = (await sections()).flatMap(([, x]) => x.map(([id]) => id)); return [...busy].every((id) => r.filter((x) => x === id).length === 1); }); await fine(p);
});

test('the list narrows down by kind, by AI and by any word in a message', NEEDS, async () => {
  const p = await open('#/chats'), chats = await all(), regular = (c) => /export|cowork/.test(c.source); await p.see('32 chats');
  await p.choose('Which chats', 'Regular'); await p.see(`${chats.filter(regular).length} chats`); await p.choose('Which chats', 'Coding'); await p.see(`${chats.filter((c) => !regular(c)).length} chats`);
  await p.click('Grok', 'aside'); await p.see('2 chats'); await p.choose('Which chats', 'Regular'); await p.see('3 chats'); await p.see('What people say about e-bike batteries', 'aside'); await p.click('Grok', 'aside'); await p.choose('Which chats', 'All kinds'); await p.see('32 chats');
  await p.type('Search every message', 'lead-free'); await p.see('Shopping list for the workshop', 'aside'); await p.gone('Tests for the CSV importer', 'aside'); await fine(p);
});

test('what is written elsewhere shows up by itself, while you look', NEEDS, async () => {
  const c = await chat('Explain the ring buffer'), sid = c.id.split(':')[1], p = await open(at(c)); await p.see('Explain the ring buffer', '.thread');
  const root = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'), file = path.join(root, fs.readdirSync(root, { recursive: true }).find((f) => f.endsWith(`${sid}.jsonl`))), last = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').findLast((l) => JSON.parse(l).type === 'assistant'));
  fs.appendFileSync(file, `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text: 'Written in Terminal just now.' }] } })}\n`);
  const from = Date.now(); await p.see('Written in Terminal just now.', '.thread'); assert.ok(Date.now() - from < 3000 * SLOW, `${Date.now() - from} ms`); await fine(p);
});

test('reading a reply takes the blue dot away everywhere, and your message says Read', NEEDS, async () => {
  const c = await chat('Tests for the CSV importer'), p = await open('#/chats'), w = await open('#/home'), n = (await all()).filter((x) => x.unread).length;
  assert.equal(c.unread, true); const badge = async (x) => Number(/Chats (\d+)/.exec(await x.text('nav'))?.[1] || 0); await p.until(async () => (await badge(p)) === n);
  await p.click('Tests for the CSV importer', 'aside'); await p.see('raise a clear error?', '.thread'); await p.see('Read', '.receipt');
  await p.until(async () => (await badge(p)) === n - 1); await w.until(async () => (await badge(w)) === n - 1, 'The other window still counts it'); assert.equal((await chat(c.title)).unread, false);
  await fine(p); await fine(w);
});

for (const [name, title, source] of [['Claude', 'Tests for the CSV importer'], ['ChatGPT', 'Add retry to the sensor upload'], ['Gemini', 'Photo page for the club'], ['Grok', 'Faster import for big files'], ['Claude', 'Make the event photos load faster', 'claude-cloud']]) {
  test(`you go on with a chat of ${name}${source ? ' in the cloud' : ''}, and the answer arrives in the same one`, NEEDS, async () => {
    const c = await chat(title, source), p = await open(at(c)); await p.see(title, '.thread-head'); const before = await p.until(async () => { const b = await bubbles(p); return b.length && b; });
    const now = await say(p, name, 'Please go on with this.');
    const mine = now.findIndex((b) => b.text === 'Please go on with this.'); assert.ok(mine >= before.length - 1); assert.deepEqual([now[mine].side, now[mine + 1].side, now[mine + 1].you], ['right', 'left', false], 'yours on the right, theirs on the left');
    assert.equal(now.filter((b) => b.text === 'Please go on with this.').length, 1); assert.equal((await all()).length, 32, 'no second chat'); await p.see('Read', '.receipt');
    if (source) assert.ok(a.calls().some((x) => x.args.includes('--cloud'))); else assert.ok(lastCall({ Claude: 'claude', ChatGPT: 'chatgpt', Gemini: 'gemini', Grok: 'grok' }[name])); await fine(p);
  });
}

test('a chat from a website goes on in a new one that knows what was said', NEEDS, async () => {
  const c = await chat('Practice questions for statistics'), old = await a.get(`chat?id=${encodeURIComponent(c.id)}`), p = await open(at(c)); await p.see(c.title, '.thread-head');
  await p.type('Message ChatGPT', 'One more like that.'); await p.key('Enter'); await p.until(async () => !(await p.run(() => location.hash)).includes(encodeURIComponent(c.id)));
  await p.until(async () => { const b = await bubbles(p); return b.length > 1 && !b.at(-1).you && !b.at(-1).typing; });
  const { prompt } = lastCall('chatgpt'); assert.ok(prompt.includes(old.messages[0].text.slice(0, 60)), 'it was told what you wrote before'); assert.ok(prompt.includes('One more like that.')); await fine(p);
});

test('it runs everything without asking, and one chat can be limited', NEEDS, async () => {
  const c = await chat('Turn the minutes into tasks'), p = await open(at(c)); await p.see('Everything, without asking'); await say(p, 'Claude', 'Do it.'); assert.equal(after(lastCall('claude').args, '--permission-mode'), 'bypassPermissions');
  await p.choose('What Claude may do in this chat', 'Only read'); await until(async () => (await a.get(`chat?id=${encodeURIComponent(c.id)}`)).may === 'read');
  await say(p, 'Claude', 'And now only look.'); assert.notEqual(after(lastCall('claude').args, '--permission-mode'), 'bypassPermissions'); assert.ok(!lastCall('claude').args.join(' ').includes('Bash')); await fine(p);
});

for (const [name, title, ai, pick, level, want] of [['Claude', 'Tests for the CSV importer', 'claude', 'Sonnet 9.6', 'Max', /--model sonnet --effort max/], ['ChatGPT', 'Unit tests for the filter', 'chatgpt', 'GPT-9.6 Mini', 'Low', /gpt-9\.6-mini.*low/], ['Gemini', 'Photo page for the club', 'gemini', 'Carbon', 'High', /--model gemini-9-carbon-high/]]) {
  test(`${name}: you pick a model and how much it thinks, and the next answer uses both`, NEEDS, async () => {
    const c = await chat(title), p = await open(at(c)), button = () => p.run(() => document.querySelector('.model-button')?.getAttribute('aria-label'));
    await p.click(`Model of ${name}`); await p.click(new RegExp(`^${pick.replace('.', '\\.')}\\b`, 'i'), '.model-pop'); await p.until(async () => new RegExp(pick, 'i').test(await button()));
    await p.until(async () => !(await p.run(() => !!document.querySelector('.model-pop'))));
    await p.click(`Model of ${name}`); await p.click(/^(Effort|Thinking|Thinking level)\b/, '.model-pop'); await p.click(new RegExp(`^${level}\\b`), '.menu-beside'); await p.until(async () => new RegExp(`${pick} ${level}$`, 'i').test(await button()));
    await say(p, name, 'Use that one.'); assert.match(lastCall(ai).args.join(' '), want); await fine(p);
  });
}

test('at a limit it says when it goes on, and then does so by itself', NEEDS, async () => {
  const c = await chat('Explain the ring buffer'), p = await open(at(c)); await p.see(c.title, '.thread-head'); world({ claude: { out: Date.now() + 2 * HOUR } });
  await p.type('Message Claude', 'Finish it, please.'); await p.key('Enter'); await p.see(/continues by itself .*\d/, '.again'); await p.see('Continue now', '.again');
  world(); await again.look(Date.now() + 3 * HOUR); await p.gone('Continue now'); await p.until(async () => { const b = await bubbles(p); return !b.at(-1).you && !b.at(-1).typing && b.at(-1).text; });
  assert.equal((await bubbles(p)).filter((b) => b.text === 'Finish it, please.').length, 1, 'your message is there once'); await fine(p);
});

test('a chat that only opens on a trusted device shows the steps, then its messages', NEEDS, async () => {
  const file = process.env.ACC_FAKE_CLOUD, data = () => JSON.parse(fs.readFileSync(file, 'utf8')), id = 'session_01Test000000000901', save = (chats) => put(file, { ...data(), chats });
  save([{ id, title: 'Fix it on my computer', repo: 'sample/robotics-site', trusted: true, updated: Date.now(), lines: [{ by: 'you', text: 'Fix it.', at: Date.now() - 2000 }, { by: 'claude', text: 'Fixed on your computer.', at: Date.now() - 1000 }] }, ...data().chats]);
  await cloud.syncClaudeCloud(); const p = await open(`#/chats/${encodeURIComponent(`claude-cloud:${id}`)}`);
  await p.see('Sign in once to open this chat'); await p.see('claude /login'); save(data().chats.map((c) => ({ ...c, trusted: false })));
  await p.click('Try again'); await p.see('Fixed on your computer.', '.thread'); await p.gone('claude /login'); await fine(p);
});

test('done and pinned chats, and the narrow window', NEEDS, async () => {
  const c = await chat('Rename the calibration constants'), p = await open(at(c), { width: 390, height: 800, dark: true }); await p.click('Mark as done'); await until(async () => (await chat(c.title)).status === 'done');
  await p.see('Rename the calibration constants', '.thread-head'); assert.ok((await p.run(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'nothing sticks out'); await fine(p);
  const w = await open('#/chats'); await w.click(/^Done \d+/); await w.see('Rename the calibration constants', 'aside'); await fine(w);
});
