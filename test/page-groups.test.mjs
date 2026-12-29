// Group chats, used through the app's own pages in a real browser: who sits in them, what each one does, with which model, and what they change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { WORK, app, held, put, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs'), again = await import('../server/again.mjs'), { forgetDuet } = await import('../server/duet.mjs'), { checkProvider } = await import('../server/limits.mjs');
after(forgetDuet); startBackground();
await until(async () => Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1));
const open = await browser(a.port);

const HOUR = 3600_000, world = (w = {}) => put(process.env.ACC_FAKE_WORLD, w), after1 = (n) => a.calls().slice(n).filter((c) => c.prompt);
const fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
const said = (p) => p.run(() => { const t = document.querySelector('.thread').getBoundingClientRect(); return [...document.querySelectorAll('.thread .msg')].map((m) => { const r = m.querySelector('.bubble')?.getBoundingClientRect(); return { by: m.dataset.ai || 'you', text: m.innerText, side: r && (r.left - t.left > t.right - r.right ? 'right' : 'left') }; }); });
const started = async (p) => (await p.until(async () => /^#\/groups\/([0-9a-f-]{36})/.exec(await p.run(() => location.hash)), 'The group never opened'))[1];
const seats = (p) => p.run(() => [...document.querySelectorAll('.tokens [role="listitem"]')].map((e) => e.dataset.ai));
/** A new group with exactly these AIs. */
const fresh = async (...ais) => {
  const p = await open('#/groups/new'), NAME = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', duet: 'Duet' }; await p.see('To:');
  for (const x of ais) if (!(await seats(p)).includes(x)) { await p.click(NAME[x], '.tokens'); await p.until(async () => (await seats(p)).includes(x)); }
  for (const x of await seats(p)) if (!ais.includes(x)) { await p.click(`Remove ${NAME[x]}`); await p.until(async () => !(await seats(p)).includes(x)); }
  return p;
};
const begin = async (p, text = WORK) => { await p.type('What should they work on?', text); await p.key('Enter'); return started(p); };

test('three AIs with their roles talk it over like in Messages, and one gives the final answer', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini'), n = a.calls().length; await p.see('Planner'); await p.see('Builder'); await p.see('Critic');
  const id = await begin(p); for (const s of ['First thoughts', 'Discussion', 'Final answer']) await p.see(s, '.thread'); await a.idle(id);
  await p.until(async () => (await said(p)).length >= 7); const all = await said(p); assert.deepEqual([all[0].by, all[0].side], ['you', 'right']); assert.ok(all[0].text.includes(WORK.slice(0, 40)));
  for (const x of ['claude', 'chatgpt', 'gemini']) assert.ok(all.some((m) => m.by === x && m.side === 'left'), x); await p.see('Read', '.receipt');
  for (const [x, role] of [['claude', 'Planner'], ['chatgpt', 'Builder'], ['gemini', 'Critic']]) assert.ok(after1(n).some((c) => c.id === x && c.prompt.includes(role)), role); await fine(p);
});

test('Grok and Duet join too, and all five talk in one group', NEEDS, async () => {
  const p = await open('#/groups/new'); await p.see('To:'); await p.click('Grok', '.tokens'); await p.until(async () => (await seats(p)).includes('grok'));
  await p.click('Duet', '.tokens'); await p.see('Set up Duet'); await p.click('Add Duet'); await p.until(async () => (await seats(p)).length === 5);
  const n = a.calls().length, id = await begin(p); await p.see('Final answer', '.thread'); await a.idle(id); await p.until(async () => new Set((await said(p)).map((m) => m.by)).size === 6, 'Someone never spoke');
  assert.equal((await p.text('.thread')).includes('couldn’t answer'), false); assert.deepEqual([...new Set(after1(n).map((c) => c.id))].filter((x) => x === 'grok'), ['grok']);
  assert.ok(!(await p.text('aside')).includes('undefined'));
  // Muse is gone. Duet has no ring of its own, and its filter says how its chats get here.
  await p.run(() => { location.hash = '#/groups/new'; }); await p.see('To:'); assert.ok(!/Muse/.test(await p.text('body'))); await fine(p);
  const h = await open('#/chats'); await h.see('chats', 'aside'); await h.click('Duet', '.ai-filter'); await h.see('No chats from Duet yet.', 'aside'); await h.click('Set it up', 'aside'); await h.see('What you talk about from now on comes in by itself.', 'main');
  await h.go('#/usage'); await h.see('Tokens per day'); assert.ok(!/Muse|Duet/.test(await h.text('main header'))); await fine(h);
});

test('every seat has a model of its own, Claude’s as well, and you can switch in the middle', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini');
  const pick = async (name, model) => { await p.click(`Model of ${name}`); await p.click(new RegExp(`^${model}\\b`), '.model-pop'); await p.see(model, '.picks'); await p.until(async () => !(await p.run(() => !!document.querySelector('.model-pop')))); };
  await pick('Claude', 'Sonnet 9.6'); await pick('ChatGPT', 'GPT-9.6 Mini'); await pick('Gemini', 'Carbon'); let n = a.calls().length;
  const id = await begin(p), args = (x) => after1(n).filter((c) => c.id === x).map((c) => c.args.join(' ')); await a.idle(id);
  for (const [x, want] of [['claude', /--model sonnet/], ['chatgpt', /gpt-9\.6-mini/], ['gemini', /gemini-9-carbon/]]) { assert.ok(args(x).length); for (const l of args(x)) assert.match(l, want); }
  await p.gone('Stop the group'); await p.click('Models: '); await p.click(/^Claude/, '.model-pop'); await p.click(/^Haiku 9\.5\b/, '.menu-beside, .model-pop'); await p.until(async () => (await a.get(`room?id=${id}`)).seats.find((s) => s.provider === 'claude').model === 'haiku');
  await p.key('Escape'); n = a.calls().length; await p.type('Message the group', '@Claude and now?'); await p.key('Enter'); await until(() => args('claude').length); await a.idle(id); assert.match(args('claude')[0], /--model haiku/); await fine(p);
});

test('they work in your folder, change the file without asking, and show what changed', NEEDS, async () => {
  const { path: dir } = (await a.get('state')).projects.find((x) => x.name === 'Sensor logger'), file = path.join(dir, 'src', 'logger.c'), was = fs.readFileSync(file, 'utf8');
  try {
    const p = await fresh('claude', 'chatgpt', 'gemini'); await p.click('Choose', '.option:has(.chips)'); await p.see('Folders on this computer', '.sheet'); await p.click(/^Sensor logger/, '.sheet .rows'); await p.click('Save selection'); await p.see('Sensor logger', '.option .token'); await p.click('Claude', '[aria-label="Final answer by"]'); const n = a.calls().length, id = await begin(p); await p.see('1 file changed', '.thread'); await p.see('src/logger.c', '.files'); await a.idle(id);
    assert.notEqual(fs.readFileSync(file, 'utf8'), was); assert.ok(after1(n).at(-1).args.join(' ').includes('bypassPermissions')); assert.ok(!/Make these changes|Allow/.test(await p.text('.thread'))); await fine(p);
  } finally { fs.writeFileSync(file, was); }
});

test('a chat with one AI starts from Settings, and the next group still has everyone in it', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini'); await a.idle(await begin(p));
  await p.run(() => { location.hash = '#/settings/sync'; }); await p.click('ChatGPT', '.sites'); await p.see('From your phone', '.sites'); await p.see('Control this Mac or PC', '.sites');
  await p.click('New chat with ChatGPT', '.sites'); await p.see('New chat with ChatGPT', 'h1'); assert.deepEqual(await seats(p), ['chatgpt']); await p.see('ChatGPT answers on its own.');
  const n = a.calls().length; await p.type('Message', 'Which unit is torque in?'); await p.key('Enter'); await p.until(async () => !/\/new/.test(await p.run(() => location.hash)));
  const id = await started(p); await a.idle(id); assert.deepEqual([...new Set(after1(n).map((c) => c.id))], ['chatgpt']); assert.ok((await said(p)).some((m) => m.by === 'chatgpt' && m.side === 'left'));
  await p.run(() => { location.hash = '#/groups/new'; }); await p.see('To:'); assert.deepEqual((await seats(p)).sort(), ['chatgpt', 'claude', 'gemini']); await fine(p);
});

test('@ lists everyone in the group, and only the one you name answers', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini', 'grok'), id = await begin(p, 'Pick a colour.'); await a.idle(id); await p.gone('Stop the group'); const n = (await a.get(`room?id=${id}`)).messages.length;
  await p.type('Message the group', '@'); for (const x of ['Claude', 'ChatGPT', 'Gemini', 'Grok']) await p.see(x, '.mentions');
  await p.type('Message the group', 'gem'); await p.gone('Grok', '.mentions'); await p.key('Enter'); await p.type('Message the group', 'is there a risk we missed?'); await p.key('Enter');
  await until(async () => (await a.get(`room?id=${id}`)).messages.length > n + 1); const added = (await a.idle(id)).messages.slice(n); assert.deepEqual(added.map((m) => m.author), ['you', 'gemini']); assert.equal(added[0].text, '@Gemini is there a risk we missed?');
  await p.see('is there a risk we missed?', '.thread'); await fine(p);
});

test('you can stop them at any time, and ask again', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini'), id = await held(async () => { const id = await begin(p); await p.click('Stop the group'); await p.see('Stopped.', '.thread'); return id; });
  await a.idle(id); await p.click('Ask again'); await until(async () => (await a.get(`room?id=${id}`)).messages.some((m) => m.author !== 'you' && m.status === 'done')); await a.idle(id); await fine(p);
});

test('a group starts right from Home, and earlier chats can come along', NEEDS, async () => {
  await fresh('claude', 'chatgpt', 'gemini').then(async (p) => { await begin(p, 'Pick a colour.').then(a.idle); await p.close(); });
  const p = await open('#/home'); await p.type('Start a group chat with', WORK); await p.key('Enter'); const id = await started(p); await p.see('Final answer', '.thread'); assert.deepEqual((await a.idle(id)).seats.map((s) => s.provider), ['claude', 'chatgpt', 'gemini']);
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Add retry to the sensor upload'), n = a.calls().length; await p.go(`#/chats/${encodeURIComponent(c.id)}`); await p.click('Hand to another AI or a group'); await p.click('Ask a group instead'); await p.see(c.title, '.options');
  await begin(p, 'What do you think of this?').then(a.idle); assert.ok(after1(n)[0].prompt.includes(c.title)); await fine(p);
});

test('when one of them reaches a limit, the group says when it goes on, and then does', NEEDS, async () => {
  const p = await fresh('claude', 'chatgpt', 'gemini'); world({ claude: { out: Date.now() + 2 * HOUR } });
  const id = await begin(p); await p.see('Claude’s limit is used up.', '.again'); await p.see(/continues by itself .*\d/, '.again'); await a.idle(id); world();
  await checkProvider('claude', { full: false }); await again.look(Date.now() + 3 * HOUR); await p.gone('limit is used up.'); const r = await until(async () => { const x = await a.get(`room?id=${id}`); return x.status === 'idle' && x.messages.at(-1).stage === 'final' && x; }); assert.ok(r.messages.some((m) => m.author === 'claude' && m.status === 'done')); await p.see('Final answer', '.thread'); await fine(p);
});

test('Duet’s own chats: set up in Sync, found with their own filter', NEEDS, async () => {
  put(process.env.ACC_FAKE_WORLD, { duet: { notes: ['Note for AI Command Center\nChat: Main thread\nYou: What’s on today?\nDuet: Two meetings, and a draft that needs your OK.\nStatus: done'] } }); await a.post('duet', { do: 'forget' });
  const p = await open('#/settings/sync'); await p.click('Duet', '.sites'); await p.see('After each reply, Duet sends a short version of it here.', 'main'); await p.click('Set up', '.way'); await p.see('Tell Duet', '.how');
  await p.see('Connected', '.how'); await p.see('Last note', '.way'); await p.click('Main thread', '.way'); await p.see('Two meetings, and a draft that needs your OK.', '.thread'); await p.see('Claude Duet', '.thread-title');
  await p.see('Duet sent only a short version of its replies', '.foot'); await p.run(() => { location.hash = '#/chats'; }); await p.click('Duet', '.ai-filter'); await p.see('Main thread', 'aside');
  const rows = () => p.run(() => [...document.querySelectorAll('aside .row')].map((e) => e.dataset.ai)); await p.until(async () => { const r = await rows(); return r.length === 1 && r[0] === 'duet'; });
  await p.click('Claude', '.ai-filter'); await p.until(async () => { const r = await rows(); return r.length > 1 && !r.includes('duet'); });
  await p.go('#/settings/sync'); await p.click('Turn off', '.way'); await p.see('Turn off new Duet chats?'); await p.click('Turn off', 'dialog, [role="alertdialog"], [role="dialog"]'); await p.until(async () => !(await a.get('duet')).on); await a.post('duet', { do: 'forget' }); put(process.env.ACC_FAKE_WORLD, {}); await fine(p);
});
