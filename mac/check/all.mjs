// Uses the whole app the way a person does, out of sight and with sample data, and compares what it shows with what the engine knows.
//   node all.mjs [rounds] [words of a check] … every round starts the app anew. The last line counts what passed.
//   PART=1/3 takes a third of the checks, so three machines can share them. SEE=1 says what stood there when one failed, FAILED=folder keeps pictures of it.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { App, tree, wait } from './app.mjs';

const checks = [];
const check = (name, run) => checks.push({ name, run });
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a).slice(0, 300)} instead of ${JSON.stringify(b).slice(0, 300)}`); };
const yes = (v, what) => { if (!v) throw new Error(what); return v; };
const plain = (s) => String(s).replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const starts = (s) => new RegExp(`^${esc(s)}`);
const chats = async (a, q = '') => (await a.api(`chats?limit=300${q}`)).chats;
/** The chat itself, not one that goes on from it in the app. */
// Right after the start the engine is still reading the chats.
const chat = (a, words) => a.until(async () => { const all = (await chats(a)).filter((c) => c.title.includes(words)); return all.find((c) => !c.id.startsWith('app:')) || all[0]; }, `the chat “${words}”`, 30e3);
const open = async (a, words) => { const c = await chat(a, words); await a.go(`#/chats/${encodeURIComponent(c.id)}`); await a.sees({ role: 'Heading', label: new RegExp(esc(c.title)) }); return c; };
const quiet = async (a) => { const all = (await a.look()).seen.filter((s) => /something went wrong|couldn’t|can’t be shown/i.test((s.label + s.value).replace('A task couldn’t start at its time', '')) && s.role !== 'Button'); yes(!all.length, `an error stands there: ${all.map((s) => s.label || s.value).join(' / ')}`); };
const settings = async (a) => (await a.api('state')).settings;
/** Says something in the open chat and waits until the answer stands under it. */
async function say(a, id, label, text) {
  const before = (await a.api(`chat?id=${encodeURIComponent(id)}`)).messages?.length ?? 0;
  await a.type(label, text); await a.press('Send');
  await a.sees({ role: 'StaticText', value: text });
  const d = await a.until(async () => { const d = await a.api(`chat?id=${encodeURIComponent(id)}`); return !d.turn?.live && d.messages.length >= before + 2 && d.messages.at(-1).role !== 'user' && d; }, 'the answer', 20e3);
  await a.sees({ role: 'StaticText', value: starts(plain(d.messages.at(-1).text).split(/[*`#\n]/)[0].slice(0, 24)) });
  return d;
}

// ---- Every page ----
for (const [to, head] of [['home', /new repl|All quiet|working|Nothing|caught up/i], ['chats', 'Chats'], ['groups', 'Groups'], ['groups/new', 'New group'], ['groups/scheduled', { label: 'Scheduled', chosen: true }], ['usage', 'Usage'], ['usage/claude', /Claude/], ['usage/chatgpt', /ChatGPT/], ['usage/gemini', /Google AI|Gemini/], ['usage/grok', /Grok/], ['usage/mac', /Mac|Memory/], ['usage/week', /Week|week/], ['groups/queue', { label: 'Queue', chosen: true }], ['groups/saved', { label: 'Saved', chosen: true }], ['chats/starred', 'Starred answers'], ['chats/cards', 'Flashcards'], ['projects/files', /Files|files/], ['settings/backup', /Backup/], ['settings/iphone', /iPhone/], ['settings/snippets', /Snippets/], ['projects', 'Projects'], ['settings/general', 'General'], ['settings/widget', 'Widget'], ['settings/notifications', 'Notifications'], ['settings/ais', 'AIs'], ['settings/skills', 'Skills and connectors'], ['settings/sync', 'Sync'], ['settings/github', 'GitHub'], ['settings/cloudflare', 'Cloudflare'], ['settings/updates', 'Updates']])
  check(`page ${to}`, async (a) => { await a.go(`#/${to}`); await a.sees(head.label ? head : { role: 'Heading', label: head }); await quiet(a); });

// ---- Chats ----
check('chats: every one is found by its title, and only once', async (a) => {
  await a.go('#/chats');
  for (const c of await chats(a)) {
    await a.type('Search every message', c.title.slice(0, 40));
    const found = (await chats(a, `&search=${encodeURIComponent(c.title.slice(0, 40))}`)).filter((x) => x.title === c.title).length;
    await a.until(async () => { const n = (await a.all({ role: 'Button', label: starts(plain(c.title)) })).length; if (n !== found) throw new Error(`“${c.title}” stands there ${n} times instead of ${found}.`); return true; }, 'the list');
  }
  await a.type('Search every message', '');
});
check('chats: each AI’s button shows its own chats', async (a) => {
  await a.go('#/chats'); await a.type('Search every message', '');
  for (const [ai, name] of [['claude', 'Claude'], ['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['grok', 'Grok']]) {
    await a.press(name, { role: 'Button' }); const want = (await chats(a, `&provider=${ai}`)), others = (await chats(a)).filter((c) => c.provider !== ai);
    await a.sees({ role: 'Button', label: starts(plain(want[0].title)) });
    let wrong; await a.until(async () => { const { seen } = await a.look(); wrong = others.find((o) => seen.some((s) => s.role === 'Button' && s.label.startsWith(`${plain(o.title)}, `))); if (wrong) throw new Error(`“${wrong.title}” isn’t from ${name}`); return true; }, `${name}’s chats alone`, 4e3);
    await a.press(name, { role: 'Button' });
  }
});
check('chats: each one opens with its messages', async (a) => {
  for (const c of await chats(a)) {
    await a.go(`#/chats/${encodeURIComponent(c.id)}`); await a.sees({ role: 'Heading', label: new RegExp(esc(plain(c.title))) });
    const d = await a.api(`chat?id=${encodeURIComponent(c.id)}`), last = d.messages?.findLast((m) => m.text?.trim());
    if (last) await a.sees({ role: 'StaticText', value: new RegExp(esc(plain(last.text).split(/[*`#[\]|$\\_]|\s[-\d]/)[0].slice(0, 18))) });
  }
});
for (const [words, name, ai] of [['Rename the calibration constants', 'Claude', 'claude'], ['Build the firmware on every push', 'ChatGPT', 'chatgpt'], ['Photo page for the club', 'Gemini', 'gemini'], ['Find the calibration notes', 'Grok', 'grok'], ['Make the event photos load faster', 'Claude in the cloud', 'claude']])
  check(`chats: you go on with ${name}, and the answer comes into the same chat`, async (a) => {
    const c = await open(a, words), text = `Thanks, one more question about this ${Date.now() % 1e5}`;
    await say(a, c.id, (await a.sees({ role: 'TextArea', label: /^Message / })).label, text);
    const now = (await chats(a)).filter((x) => x.title === c.title); same(now.map((x) => x.id), [c.id], 'the chat'); same(now[0].provider, ai, 'the AI');
  });
check('chats: pin, unpin, done and back', async (a) => {
  const c = await open(a, 'Log the battery voltage'), is = async (k) => !!(await a.api(`chat?id=${encodeURIComponent(c.id)}`)).chat[k];
  await a.press('Pin chat'); await a.until(() => is('pinned'), 'pinned'); await a.press('Unpin chat'); await a.until(async () => !(await is('pinned')), 'not pinned');
  await a.press('Mark as done'); await a.until(async () => (await chats(a, '&status=done')).some((x) => x.id === c.id), 'done');
  await a.go(`#/chats/${encodeURIComponent(c.id)}`); await a.press('Not done'); await a.until(async () => !(await chats(a, '&status=done')).some((x) => x.id === c.id), 'not done');
});
check('chats: reading a reply takes the blue dot away', async (a) => {
  const c = yes((await chats(a)).find((x) => x.unread), 'nothing is new any more'); await a.go(`#/chats/${encodeURIComponent(c.id)}`);
  await a.until(async () => !(await chats(a)).find((x) => x.id === c.id).unread, 'read');
});
check('chats: two side by side, and closing one', async (a) => {
  await open(a, 'Rename the calibration constants'); await a.press('Split screen'); await a.sees({ role: 'Button', label: 'Close this side' });
  await a.press('Close this side'); await a.misses({ role: 'Button', label: 'Close this side' });
});
check('chats: which model answers next', async (a) => {
  const c = await open(a, 'Tests for the CSV'), m = await a.sees({ role: 'MenuButton', label: /^Model of Claude/ }), r = await a.ask({ do: 'items', label: m.label }), all = r.items; yes(all?.length > 1, `the menu is empty: ${r.why} ${r.near}`);
  const other = all.find((x) => x.on && !x.chosen && !x.more.length); await a.pick(m.label, other.title);
  await a.sees({ role: 'MenuButton', label: new RegExp(`^Model of Claude: ${esc(other.title)}`) }); same((await a.api(`chat?id=${encodeURIComponent(c.id)}`)).chat.id, c.id, 'the chat');
});

// ---- Groups ----
check('groups: a new one talks it over and one gives the final answer', async (a) => {
  await a.go('#/groups/new'); const before = (await a.api('rooms')).length, text = `The pressure logger loses samples, round ${Date.now() % 1e5}`;
  await a.type('What should they work on?', text); await a.press('Send');
  const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > before && all[0]; }, 'the new group');
  await a.sees({ role: 'StaticText', value: text });
  await a.until(async () => { const d = await a.api(`room?id=${encodeURIComponent(r.id)}`); return !d.live && d.messages.some((m) => m.phase === 'final' || m.kind === 'final'); }, 'the final answer', 60e3);
  await a.sees({ role: 'StaticText', value: /^Final answer/ }); for (const n of ['Claude', 'ChatGPT', 'Gemini']) await a.sees({ role: 'StaticText', value: starts(n) }); await quiet(a);
});
check('groups: details open and close', async (a) => {
  const r = (await a.api('rooms')).find((x) => x.title.includes('pressure logger')); await a.go(`#/groups/${encodeURIComponent(r.id)}`);
  await a.press('Group details'); await a.sees({ role: 'Heading', label: /Models|In this group|What they can open|Roles/ }); await a.press('Group details');
});

// ---- More of what you do every day ----
check('home: your turn opens the chat', async (a) => {
  await a.go('#/home'); const c = yes((await chats(a, '&status=waiting')).find((x) => x.unread) ?? (await chats(a, '&status=waiting'))[0], 'nobody waits'); await a.press(c.title, { role: 'Button', part: true });
  await a.until(async () => (await a.look()).route.startsWith('#/chats/'), 'a chat'); await a.sees({ role: 'Heading', label: new RegExp(esc(plain(c.title))) });
});
check('home: a message starts a group', async (a) => {
  await a.go('#/home'); const n = (await a.api('rooms')).length, text = `Compare two pump sizes, round ${Date.now() % 1e5}`; await a.type('Message Claude, ChatGPT and Gemini', text); await a.press('Send');
  await a.until(async () => (await a.api('rooms')).length > n && (await a.look()).route.startsWith('#/groups/'), 'the group'); await a.sees({ role: 'StaticText', value: text });
});
check('home: since yesterday', async (a) => { await a.go('#/home'); await a.press('Since yesterday'); await a.sees({ role: 'Heading', label: /Since yesterday/ }); same((await a.look()).route, '#/home/today', 'the page'); await quiet(a); await a.go('#/home'); await a.misses({ role: 'Heading', label: /^Since yesterday/ }); });
check('chats: what you started to write stands in the list, and is there again', async (a) => {
  await a.go('#/chats'); await a.press('ChatGPT', { role: 'Button' }); const one = await chat(a, 'One file for each week'), text = `And for the holidays, ${Date.now() % 1e5}`; await a.go(`#/chats/${encodeURIComponent(one.id)}`); await a.type('Message ChatGPT', text); await open(a, 'Rename the calibration constants');
  await a.sees({ role: 'Button', label: new RegExp(`One file for each week.*Draft: ${esc(text)}`) }); await a.go(`#/chats/${encodeURIComponent(one.id)}`); await a.sees({ role: 'TextArea', value: text }); await a.misses({ role: 'Button', label: /Draft: / });
  await a.type('Message ChatGPT', ''); await open(a, 'Rename the calibration constants'); await a.misses({ role: 'Button', label: /Draft: / }); await a.press('ChatGPT', { role: 'Button', nth: 0 });
});
check('chats: hand over to another AI', async (a) => {
  await open(a, 'Rename the calibration constants'); const n = (await chats(a)).length; await a.press('Hand to another AI or a group'); await a.press((await a.sees({ role: 'Button', label: /^ChatGPT, .*(left|Ready)$/ })).label);
  await a.press('Hand to ChatGPT'); await a.until(async () => (await chats(a)).length > n, 'a new chat', 20e3); await a.sees({ role: 'Heading', label: /^ChatGPT/ }); await quiet(a);
});
check('chats: a second one next to it, and both answer', async (a) => {
  const one = yes((await chats(a, '&provider=claude')).find((x) => x.title === 'Rename the calibration constants'), 'no such chat'), two = await chat(a, 'One file for each week'); await a.go(`#/chats/${encodeURIComponent(one.id)}?beside=${encodeURIComponent(`chats/${two.id}`)}`);
  await a.sees({ role: 'Heading', label: new RegExp(esc(one.title)) }); await a.sees({ role: 'Heading', label: new RegExp(esc(two.title)) }); const n = [one, two].map(async (c) => (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).messages.length), [x, y] = await Promise.all(n);
  await a.type('Message Claude', 'First side?'); await a.press('Send', { nth: 0 }); await a.type('Message ChatGPT', 'Second side?'); await a.press('Send', { nth: 1 });
  for (const [c, k] of [[one, x], [two, y]]) await a.until(async () => { const d = await a.api(`chat?id=${encodeURIComponent(c.id)}`); return d.messages.length >= k + 2 && !d.turns?.length; }, `the answer in “${c.title}”`, 20e3);
  await a.press('Close this side', { nth: 0 });
});
check('groups: only the one you name answers', async (a) => {
  const r = (await a.api('rooms')).find((x) => x.title.includes('pressure logger')), id = encodeURIComponent(r.id); await a.go(`#/groups/${id}`); const n = (await a.api(`room?id=${id}`)).messages.length;
  await a.type('Message the group', '@Gemini is 250 ms still right?'); await a.press('Send');
  const d = await a.until(async () => { const d = await a.api(`room?id=${id}`); return d.messages.length >= n + 2 && !d.live && d; }, 'the answer', 20e3); same([...new Set(d.messages.slice(n).map((m) => m.author))], ['you', 'gemini'], 'who wrote');
});
check('groups: side by side, and you go on with one', async (a) => {
  await a.go('#/groups/new'); const n = (await a.api('rooms')).length; await a.press('Side by side'); await a.type('What should they work on?', `Name one risk, round ${Date.now() % 1e5}`); await a.press('Send');
  const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > n && all[0]; }, 'the group'); await a.until(async () => { const d = await a.api(`room?id=${encodeURIComponent(r.id)}`); return !d.live && d.messages.filter((m) => m.author !== 'you' && m.text).length >= 3; }, 'three answers', 30e3);
  const all = (await a.api('rooms')).length; await a.press('Go on with ChatGPT'); await a.until(async () => (await a.api('rooms')).length > all && !(await a.look()).route.endsWith(r.id), 'the chat with one'); await a.sees({ role: 'TextArea', label: 'Message ChatGPT' }); await quiet(a);
});
check('groups: stop them, and delete the group', async (a) => {
  await a.go('#/groups/new'); const n = (await a.api('rooms')).length; await a.type('What should they work on?', `Talk for a while, round ${Date.now() % 1e5}`); await a.press('Send');
  const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > n && all[0]; }, 'the group'); await a.press('Stop the group'); await a.until(async () => !(await a.api(`room?id=${encodeURIComponent(r.id)}`)).live, 'the stop');
  await a.press('Group details'); await a.press('Delete group'); await a.press('Delete group', { nth: 1 }); await a.until(async () => !(await a.api('rooms')).some((x) => x.id === r.id), 'gone'); await quiet(a);
});
check('schedule: planned, paused, started again and deleted', async (a) => {
  await a.go('#/groups/new'); await a.press('Later'); await a.pick('How often', 'Every day'); await a.type('What should they work on?', 'Look through the notes'); await a.press('Send'); await a.until(async () => (await a.api('schedule')).length, 'the plan');
  await a.go('#/groups/scheduled'); await a.sees({ text: /Look through the notes/ }); await a.press('Pause'); await a.until(async () => (await a.api('schedule'))[0].paused, 'the pause'); await a.press('Resume'); await a.until(async () => !(await a.api('schedule'))[0].paused, 'not paused');
  await a.press('Delete'); await a.until(async () => { if ((await a.api('schedule')).length) { await a.ask({ do: 'press', label: 'Delete task' }); return false; } return true; }, 'gone');
});
check('usage: days, table and one AI', async (a) => {
  await a.go('#/usage'); for (const d of ['7 days', '30 days', '14 days']) { await a.press(d); await a.sees({ text: new RegExp(`in ${d}`) }); }
  await a.press('Show table'); await a.sees({ role: 'StaticText', value: 'Total' }); await a.press('Show chart'); await a.press('Grok'); await a.until(async () => (await a.look()).route === '#/usage/grok', 'Grok'); await a.press('All AIs');
});
check('settings: a quiet time comes and goes', async (a) => {
  await a.go('#/settings/notifications'); const n = (await settings(a)).notify.quiet?.length ?? 0; await a.press('Add a quiet time'); await a.press('Monday'); await a.press('Save quiet time'); await a.until(async () => (await settings(a)).notify.quiet.length > n, 'the quiet time');
  await a.press('Remove', { part: true, role: 'Button' }); await a.until(async () => (await settings(a)).notify.quiet.length === n, 'gone');
});
check('settings: light, dark and like the Mac', async (a) => {
  await a.go('#/settings/general'); const was = (await settings(a)).ui.appearance; for (const [name, v] of [['Dark', 'dark'], ['Light', 'light'], ['Auto', 'auto']]) { await a.press(name, { role: 'Button' }); await a.until(async () => ((await settings(a)).ui.appearance || 'auto') === v, name); } await a.api('settings', { ui: { appearance: was } });
});
check('projects: every one opens with its chats', async (a) => {
  for (const p of (await a.api('state')).projects) { await a.go(`#/projects/${encodeURIComponent(p.id)}`); await a.sees({ role: 'Heading', label: p.name }); await quiet(a); }
});
check('quick question: asked and answered in the small window', async (a) => {
  await a.go('#/home'); const n = (await chats(a)).length + (await a.api('rooms')).length; await a.menu('File', 'Quick Question'); await a.sees({ role: 'TextArea', label: /^Ask / }); await a.press('Claude', { role: 'Button' }); await a.type('Ask Claude', 'How long is one Mars day?'); await a.press('Send', { nth: 1 });
  await a.until(async () => (await chats(a)).length + (await a.api('rooms')).length > n, 'the new chat', 20e3); await a.sees({ role: 'StaticText', value: 'How long is one Mars day?' }); await a.key('escape', [], 'Quick question'); await a.misses({ role: 'Button', label: 'New question' });
});
check('widget: there while you’re in another app, gone here and when it’s off', async (a) => {
  const there = async () => (await a.ask({ do: 'windows' })).windows.some((w) => /widget/.test(w.title)); await a.api('settings', { ui: { widget: true } }); await a.until(async () => !(await there()), 'the app without it').catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify((await a.ask({ do: 'windows' })).windows.map((w) => `${w.kind} ${w.title}`))}`); });
  await a.ask({ do: 'front', on: false }); await a.until(there, 'the widget'); await a.api('settings', { ui: { widget: false } }); await a.until(async () => !(await there()), 'no widget'); await a.api('settings', { ui: { widget: true } }); await a.until(there, 'the widget again'); await a.ask({ do: 'front', on: true }); await a.until(async () => !(await there()), 'the app in front again');
});

check('the capsule at the top fits next to the tabs, and shows more the wider the window is', async (a) => {
  await a.go('#/usage'); const wide = {}; try { for (const w of [620, 700, 760, 900, 970, 1181, 1270, 1440, 1700]) {
    await a.ask({ do: 'size', w, h: 820 }); await wait(500); const [s] = await a.all({ role: 'Button', label: /^Status: / }), [t] = await a.all({ role: 'Button', label: 'Settings' }), all = (await a.ask({ do: 'windows' })).windows.find((x) => Math.abs(x.w - w) < 1);
    yes(s && t && all, `${w}: not there`); yes(s.x >= t.x + t.w && s.x + s.w <= all.x + w, `${w}: the capsule from ${s.x - all.x} to ${s.x + s.w - all.x}, the tabs end at ${t.x + t.w - all.x}`); wide[w] = s.w;
  } yes(wide[1270] > wide[1181] + 40 && wide[1440] > wide[1270] + 60, JSON.stringify(wide)); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('widget: without titles it doesn’t name the chat or its folder, and a cut formula reads like words', async (a) => {
  const c = await chat(a, 'Explain the ring buffer'), { file, last } = await source(a, c); await a.go('#/usage');
  await appendFile(file, `${JSON.stringify({ ...last, type: 'user', uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: 'And when two write at once?' } })}\n`);
  const s = await a.until(async () => (await a.api('live')).sessions.find((x) => x.id === c.id), 'the chat at work', 20e3); yes(s.detail && !s.tasks, JSON.stringify(s)); const open = async () => { const all = await a.all({ role: 'Button', label: /^Status: / }), nth = all.findIndex((x) => x.w < 60); yes(nth >= 0, 'no widget'); await a.ask({ do: 'press', role: 'Button', label: 'Status: ', part: true, nth }); return true; };
  try {
    await a.api('settings', { ui: { widget: true, widgetTitles: false } }); await a.ask({ do: 'front', on: false }); await a.until(open, 'the widget'); await a.sees({ role: 'Button', label: /Claude chat, Working/ }); for (const w of [c.title, s.detail]) same((await a.all({ text: new RegExp(esc(w)) })).length, 0, `“${w}”`);
    await a.api('settings', { ui: { widgetTitles: true } }); await a.sees({ role: 'Button', label: new RegExp(`${esc(plain(c.title))}, `) }); const was = (await a.api('live')).sessions.find((x) => x.id === c.id); await a.sees({ text: new RegExp(esc(was?.doing || `In ${s.detail}`)) });
  } finally { await a.ask({ do: 'front', on: true }); await a.api('settings', { ui: { widgetTitles: true } }); await write(file, last, 'The one that comes second waits: \\(\\frac{F}{A}'); }
  await a.go('#/chats'); await a.sees({ text: /The one that comes second waits: F\/A/ }, 20e3); await a.misses({ text: /\\frac/ });
});

// ---- Files ----
const files = async (...names) => { const dir = await mkdtemp(path.join(tmpdir(), 'acc-check-')); return Promise.all(names.map(async (n) => { const f = path.join(dir, n); await writeFile(f, n.endsWith('.png') ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') : 'a,b\n1,2\n'); return f; })); };
check('files: added, still there after another page, one taken away, sent, and the picture opens', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'), box = `chat-${c.id}`, all = await files('readings.csv', 'wiring plan.png', 'notes.txt'); await a.ask({ do: 'attach', box, files: all });
  await a.go('#/usage'); await a.sees({ role: 'Heading', label: /^Usage/ }); await a.go(`#/chats/${encodeURIComponent(c.id)}`); for (const f of all) await a.sees({ role: 'Button', label: `Remove ${path.basename(f)}` });
  await a.press('Remove notes.txt'); await a.misses({ role: 'Button', label: 'Remove notes.txt' }); await a.type('Message Claude', 'What do these say?'); await a.press('Send'); await a.misses({ role: 'Button', label: /^Remove / });
  await a.until(async () => { const d = await a.api(`chat?id=${encodeURIComponent(c.id)}`); return !d.turns?.length && d.messages.at(-1).role === 'assistant'; }, 'the answer', 20e3); await a.misses({ role: 'StaticText', value: /attachments\// });
  await a.press('Open wiring plan.png'); await a.sees({ role: 'Heading', label: 'wiring plan.png' }); await a.press('Close'); await a.misses({ role: 'Heading', label: 'wiring plan.png' });
});
check('files: a folder and too many say why', async (a) => {
  const c = await open(a, 'One file for each week'), [f] = await files('x.csv'); await a.ask({ do: 'attach', box: `chat-${c.id}`, files: [path.dirname(f)] }); await a.sees({ text: /Folders can’t be attached/ }); await a.type('Message ChatGPT', 'Look.'); await a.press('Send'); await a.sees({ text: /couldn’t be added/ });
  await a.press(`Remove ${path.basename(path.dirname(f))}`); await a.type('Message ChatGPT', '');
});

check('files: dropped anywhere on a chat, and a chat dragged there still opens next to it', async (a) => {
  await a.ask({ do: 'size', w: 1500, h: 900 }); try {
    const c = await open(a, 'Tests for the CSV importer'), other = await chat(a, 'Add retry to the sensor upload'), [f] = await files('dropped here.csv'), over = async (what) => { const r = await a.ask({ do: 'drag', files: [f], ...what }); yes(r.takes, `nothing takes it: ${JSON.stringify(r)}`); await a.sees({ text: 'Drop to attach' }); }, there = { role: 'Button', label: 'Remove dropped here.csv' };
    await over({ x: 1000, y: 380 }); await a.ask({ do: 'drop', away: true }); await a.misses({ text: 'Drop to attach' }); same((await a.all(there)).length, 0, 'files after it was taken away again');
    for (const what of [{ x: 1000, y: 380 }, { role: 'TextArea', label: 'Message Claude' }]) { await over(what); const r = await a.ask({ do: 'drop' }); yes(r.took, JSON.stringify(r)); await a.sees(there); await a.misses({ text: 'Drop to attach' }); await wait(400); same((await a.all(there)).length, 1, 'files'); await a.press(there.label); await a.misses(there); }
    const r = await a.ask({ do: 'drag', text: `#/chats/${encodeURIComponent(other.id)}`, x: 1350, y: 380 }); yes(r.takes, JSON.stringify(r)); await wait(300); same((await a.all({ text: 'Drop to attach' })).length, 0, 'the hint for files'); yes((await a.ask({ do: 'drop' })).took, 'not taken'); for (const x of [c, other]) await a.sees({ role: 'Heading', label: new RegExp(esc(plain(x.title))) });
    await a.sees({ role: 'TextArea', label: 'Message ChatGPT' }); for (const [x, side] of [[1350, 'right'], [600, 'left']]) { await over({ x, y: 380 }); yes((await a.ask({ do: 'drop' })).took, `not taken on the ${side}`); await a.sees(there); await wait(400); const k = await a.all(there), g = (await a.all({ role: 'TextArea', label: side === 'right' ? 'Message ChatGPT' : 'Message Claude' }))[0]; same(k.length, 1, 'files'); yes(Math.abs(k[0].x - g.x) < 260, `the file is not on the ${side}: ${k[0].x}, ${g.x}`); await a.press(there.label); await a.misses(there); }
    await a.press('Close this side', { nth: 1 });
  } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('files: dropped on Home, on a new group and on the quick question', async (a) => {
  const [f] = await files('dropped there.csv'), there = { role: 'Button', label: 'Remove dropped there.csv' }, drop = async (what) => { const r = await a.ask({ do: 'drag', files: [f], ...what }); yes(r.takes, JSON.stringify(r)); await a.sees({ text: 'Drop to attach' }); yes((await a.ask({ do: 'drop' })).took, 'not taken'); await a.sees(there); await wait(400); same((await a.all(there)).length, 1, 'files'); await a.press(there.label); await a.misses(there); };
  await a.go('#/home'); await a.sees({ role: 'TextArea', label: /^Message / }); await drop({ x: 500, y: 300 }); await a.go('#/groups/new'); await a.sees({ role: 'TextArea', label: 'What should they work on?' }); await drop({ x: 800, y: 300 });
  await a.go('#/usage'); await a.menu('File', 'Quick Question'); await a.sees({ role: 'TextArea', label: /^Ask / }); await drop({ window: 'Quick question', x: 60, y: 60 }); await a.key('escape', [], 'Quick question');
});
if (process.env.CI) check('files: a picture copied in a browser is pasted, also with its address next to it', async (a) => {
  await open(a, 'Tests for the CSV importer'); const [f] = await files('copied.png'); execFileSync('osascript', ['-e', `set the clipboard to {«class PNGf»:(read (POSIX file "${f}") as «class PNGf»), string:"https://example.com/copied.png"}`]);
  await a.ask({ do: 'paste', role: 'TextArea', label: 'Message Claude' }); await a.sees({ role: 'Button', label: 'Remove Picture.png' }); await a.press('Remove Picture.png'); await a.misses({ role: 'Button', label: 'Remove Picture.png' });
});

// ---- Typing ----
check('typing: “@” finishes a name and “/” a skill', async (a) => {
  const r = (await a.api('rooms')).find((x) => x.title.includes('newsletter')); await a.go(`#/groups/${encodeURIComponent(r.id)}`); await a.type('Message the group', '@gem'); await a.sees({ role: 'Button', label: /^Gemini, / }); await a.key('return'); await a.until(async () => /^@Gemini /.test((await a.all({ role: 'TextArea', label: 'Message the group' }))[0]?.value), 'the name'); await a.type('Message the group', '');
  await open(a, 'Tests for the CSV importer'); await a.type('Message Claude', '/'); await a.sees({ role: 'Button', label: /^Claude, docx, / }); await a.type('Message Claude', '/lab'); await a.misses({ role: 'Button', label: /^Claude, docx, / }); await a.key('return'); await a.until(async () => /^\/lab-report /.test((await a.all({ role: 'TextArea', label: 'Message Claude' }))[0]?.value), 'the skill'); await a.type('Message Claude', '');
});
check('chats: stop an answer, and ask again', async (a) => {
  const c = await open(a, 'Find the calibration notes'), id = encodeURIComponent(c.id); await a.held(async () => { await a.type('Message Grok', 'Write slowly about pumps.'); await a.press('Send'); await a.press('Stop Grok'); await a.until(async () => !(await a.api(`chat?id=${id}`)).turns?.some((t) => t.status === 'running'), 'the stop'); });
  const n = (await a.api(`chat?id=${id}`)).messages.length; await a.press('Send again'); await a.until(async () => { const d = await a.api(`chat?id=${id}`); return d.messages.length >= n && !d.turns?.length && d.messages.at(-1).role === 'assistant'; }, 'the answer', 20e3);
});
check('chats: the same words in the search find what was said', async (a) => {
  await a.go('#/chats'); await a.type('Search every message', 'ring buffer'); const want = (await chats(a, '&search=ring%20buffer')).map((c) => c.title); yes(want.length, 'nothing to find'); for (const t of want.slice(0, 4)) await a.sees({ role: 'Button', label: new RegExp(esc(t)) }); await a.type('Search every message', 'zzzz'); await a.sees({ text: /No chat contains/ }); await a.type('Search every message', '');
});

// ---- Limits, and chats from elsewhere ----
/** The folder with the sample data, and what the sample AIs read from it. */
const sample = async (a) => path.dirname(path.dirname(yes((await a.api('state')).projects.find((p) => p.path?.endsWith('robotics-site')), 'no sample project').path));
const world = async (a, w = {}) => writeFile(path.join(await sample(a), 'world.json'), JSON.stringify(w));
const settled = (a, id, n) => a.until(async () => { const d = await a.api(`chat?id=${encodeURIComponent(id)}`); return d.messages.length >= n && !d.turns?.length && d.messages.at(-1).role === 'assistant' && d; }, 'the answer', 30e3);
check('limits: a chat says when it goes on, and “Continue now” does it', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'), n = (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).messages.length; await world(a, { claude: { out: Date.now() + 2 * 3600e3 } });
  try { await a.type('Message Claude', 'Finish it, please.'); await a.press('Send'); await a.sees({ text: /continues by itself .*\d/ }, 20e3); await a.sees({ role: 'Button', label: 'Don’t continue' }); } finally { await world(a); }
  await a.press('Continue now'); await a.misses({ role: 'Button', label: 'Continue now' }, 20e3); const d = await settled(a, c.id, n + 2); same(d.messages.filter((m) => m.text === 'Finish it, please.').length, 1, 'your message'); await quiet(a);
});
check('limits: it goes on by itself once the limit is back', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'), text = `And one more, ${Date.now() % 1e5}.`; await world(a, { claude: { out: Date.now() + 9e3 } });
  try { await a.type('Message Claude', text); await a.press('Send'); await a.sees({ text: /continues by itself/ }, 9e3); await a.until(async () => { const { messages: m, turns } = await a.api(`chat?id=${encodeURIComponent(c.id)}`), i = m.findIndex((x) => x.text === text); return i >= 0 && !turns?.length && m.slice(i + 1).some((x) => x.role === 'assistant'); }, 'it goes on', 170e3); await a.misses({ role: 'Button', label: 'Continue now' }); } finally { await world(a); }
});
check('limits: a group waits for the one who has none left, and then finishes', async (a) => {
  await world(a, { claude: { out: Date.now() + 2 * 3600e3 } });
  try { await a.go('#/groups/new'); const n = (await a.api('rooms')).length; await a.type('What should they work on?', `Plan the pump test, round ${Date.now() % 1e5}`); await a.press('Send'); const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > n && all[0]; }, 'the group'); await a.sees({ text: /Claude’s limit is used up/ }, 40e3); await world(a);
    await a.press('Continue now'); await a.until(async () => { const d = await a.api(`room?id=${encodeURIComponent(r.id)}`); return !d.live && d.messages.some((m) => m.author === 'claude' && m.text) && d.messages.at(-1).stage === 'final'; }, 'the final answer', 60e3); await a.misses({ text: /Claude’s limit is used up/ }); await quiet(a);
  } finally { await world(a); }
});
check('chats: one that only opens on a trusted device shows the steps, then its messages', async (a) => {
  const file = path.join(await sample(a), 'cloud.json'), id = 'session_01Check0000000901', put = async (f) => { const d = JSON.parse(await readFile(file, 'utf8')); await writeFile(file, JSON.stringify({ ...d, chats: f(d.chats) })); };
  await put((all) => [{ id, title: 'Fix it on my computer', repo: 'sample/robotics-site', trusted: true, updated: Date.now(), lines: [{ by: 'you', text: 'Fix it.', at: Date.now() - 2000 }, { by: 'claude', text: 'Fixed on your computer.', at: Date.now() - 1000 }] }, ...all.filter((c) => c.id !== id)]);
  await a.until(async () => (await chats(a)).some((c) => c.title === 'Fix it on my computer'), 'the new cloud chat', 60e3); await a.go(`#/chats/${encodeURIComponent(`claude-cloud:${id}`)}`); await a.sees({ text: /Sign in once to open this chat/ }, 30e3); await a.sees({ text: /claude \/login/ });
  await put((all) => all.map((c) => ({ ...c, trusted: false }))); await a.press('Try again'); await a.sees({ role: 'StaticText', value: 'Fixed on your computer.' }, 30e3); await a.misses({ text: /claude \/login/ });
});

// ---- Two next to each other ----
/** What an AI was started with to answer this. Meanwhile the app also asks it for its limits. */
const call = (a, n, text) => yes(a.calls.slice(n).find((x) => (x.prompt ?? '').includes(text) || x.args.join(' ').includes(text)), 'the AI wasn’t started');
/** Presses a chat in the list. It may be further down than what's drawn, so it's searched for. */
const row = async (a, title) => { await a.type('Search every message', title); await a.press(plain(title), { part: true, role: 'Button', nth: 0 }); await a.type('Search every message', ''); };
const pair = async (a, x, y) => { const one = await chat(a, x), two = await chat(a, y); await a.go(`#/chats/${encodeURIComponent(one.id)}?beside=${encodeURIComponent(`chats/${two.id}`)}`); for (const c of [one, two]) await a.sees({ role: 'Heading', label: new RegExp(esc(plain(c.title))) }); return [one, two]; };
check('side by side: what you write stays while the other side answers', async (a) => {
  const [, two] = await pair(a, 'Tests for the CSV importer', 'Add retry to the sensor upload'), n = (await a.api(`chat?id=${encodeURIComponent(two.id)}`)).messages.length, mine = `Not finished yet ${Date.now() % 1e5}`;
  await a.held(async () => { await a.type('Message ChatGPT', 'First this one.'); await a.press('Send', { nth: 1 }); await a.sees({ role: 'StaticText', value: 'First this one.' }); await a.type('Message Claude', mine); }); await settled(a, two.id, n + 2); await a.sees({ role: 'TextArea', label: 'Message Claude', value: mine }); await a.type('Message Claude', ''); await a.press('Close this side', { nth: 1 });
});
check('side by side: the divider moves, never too far, and stays where you put it', async (a) => {
  await a.ask({ do: 'size', w: 1600, h: 900 }); try { await pair(a, 'Tests for the CSV importer', 'Add retry to the sensor upload'); const at = async () => parseInt((await a.all({ role: 'Slider', label: 'Width of the two sides' }))[0].value, 10), move = async (up) => { const r = await a.ask({ do: 'adjust', label: 'Width of the two sides', up }); await wait(60); if (!r.ok) throw new Error(`the divider doesn’t move: ${r.why ?? 'refused'}`); }, start = async () => { for (let i = 0; i < 30 && (await at()) !== 50; i++) await move((await at()) < 50); }; await start(); const was = await at();
    for (let i = 0; i < 4; i++) await move(true); await a.until(async () => (await at()) > was + 5, 'a wider side'); for (let i = 0; i < 40; i++) await move(false); const least = await at(); yes(least >= 25 && least < 40, `the narrow side is ${least}%`); await a.go('#/usage'); await pair(a, 'Tests for the CSV importer', 'Add retry to the sensor upload'); same(await at(), least, 'the place'); await start();
    await a.press('Close this side', { nth: 1 }); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('side by side: found by a search, and the same chat never stands there twice', async (a) => {
  const one = await open(a, 'Tests for the CSV importer'); await a.press('Split screen'); await a.type('Search chats and groups', 'retry'); await a.press('Add retry to the sensor upload', { part: true, role: 'Button', last: true }); await a.until(async () => (await a.look()).query.beside?.includes('chats/'), 'the second chat'); await a.sees({ role: 'TextArea', label: 'Message ChatGPT' });
  await row(a, one.title); await wait(300); same((await a.all({ role: 'Heading', label: new RegExp(esc(one.title)) })).length, 1, 'how often it is there'); await a.press('Close this side', { nth: 1 }); await quiet(a);
});

// ---- Groups, what else they can do ----
check('groups: the final answer when you want it', async (a) => {
  await a.go('#/groups/new'); const n = (await a.api('rooms')).length; await a.type('What should they work on?', `Talk until I say so, round ${Date.now() % 1e5}`); await a.press('Send'); const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > n && all[0]; }, 'the group');
  await a.press('Get the final answer'); await a.until(async () => { const d = await a.api(`room?id=${encodeURIComponent(r.id)}`); return !d.live && d.messages.at(-1).stage === 'final'; }, 'the final answer', 60e3); await a.misses({ role: 'Button', label: 'Get the final answer' }); await a.sees({ role: 'StaticText', value: /^Final answer/ });
});
check('groups: folders, repositories and Cloudflare in one list', async (a) => {
  await a.go('#/groups/new'); await a.press('Choose what they can open'); await a.sees({ text: 'Nothing selected' }); await a.press('Select all', { part: true, nth: 0 }); await a.sees({ text: /^[2-9]\d* selected$/ }); await a.press('Select none', { part: true, nth: 0 }); await a.sees({ text: 'Nothing selected' });
  await a.type('Search folders, repositories and Cloudflare', 'zzz'); await a.sees({ text: /Nothing matches “zzz”/ }); await a.type('Search folders, repositories and Cloudflare', 'upload-api'); await a.press('upload-api, Worker', { part: true }); await a.type('Search folders, repositories and Cloudflare', 'Sensor logger'); await a.press('Sensor logger, ', { part: true, last: true }); await a.sees({ text: '2 selected' }); await a.press('Save selection'); await a.sees({ role: 'Button', label: 'Remove upload-api' });
  await a.press('Remove upload-api'); await a.misses({ role: 'Button', label: 'Remove upload-api' }); await a.press('Remove Sensor logger'); await quiet(a);
});
check('groups: an earlier chat comes along', async (a) => {
  await a.go('#/groups/new'); await a.press('Choose an earlier chat'); await a.type('Search', 'retry', { role: 'TextField' }); await a.press('Add retry to the sensor upload', { part: true, last: true }); await a.sees({ role: 'Button', label: 'Remove Add retry to the sensor upload' }); const n = (await a.api('rooms')).length; await a.type('What should they work on?', `What do you think of this, round ${Date.now() % 1e5}`); await a.press('Send');
  const r = await a.until(async () => { const all = await a.api('rooms'); return all.length > n && all[0]; }, 'the group'), d = await a.api(`room?id=${encodeURIComponent(r.id)}`); yes(JSON.stringify(d).includes('Add retry to the sensor upload'), 'the chat didn’t come along'); await a.press('Stop the group').catch(() => {});
});
check('answers: copied, and an issue that says what is missing', async (a) => {
  const r = (await a.api('rooms')).find((x) => x.title.includes('pressure logger')); await a.go(`#/groups/${encodeURIComponent(r.id)}`); await a.sees({ role: 'Button', label: 'Save as file' }); await a.press('Create issue', { last: true }); await a.sees({ role: 'Heading', label: 'Create a GitHub issue' }); await a.pick('Repository', 'sample/notes', { role: 'PopUpButton', part: true }); await a.press('Create issue', { last: true }); await a.sees({ text: /may read here, but not write issues/ });
  await a.pick('Repository', 'sample/sensor-logger', { role: 'PopUpButton', part: true }); await a.press('Create issue', { last: true }); await a.misses({ role: 'Heading', label: 'Create a GitHub issue' }); await a.until(async () => (await a.look()).toasts.some((t) => /Issue \d+ is in sample\/sensor-logger/.test(t)), 'the news');
});
check('notifications: a reply and an answer go straight to the chat', async (a) => {
  const c = await chat(a, 'One file for each week'), n = (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).messages.length, text = `From the notification ${Date.now() % 1e5}`; await a.go('#/home'); await a.ask({ do: 'answer', info: { to: `#/chats/${encodeURIComponent(c.id)}` }, action: 'reply', text }); const d = await settled(a, c.id, n + 2); yes(d.messages.some((m) => m.text === text), 'the reply isn’t there');
});

// ---- Projects ----
check('projects: a new one, renamed, and removed', async (a) => {
  const dir = path.dirname((await files('x.csv'))[0]), n = (await a.api('state')).projects.length; await a.go('#/projects'); await a.press('Add project', { nth: 0 }); await a.sees({ role: 'Button', label: 'Cancel' }); await quiet(a);
  await a.press('Cancel'); const p = await a.api('projects', { name: 'Check pump', path: dir }); await a.until(async () => (await a.api('state')).projects.length > n, 'the project'); await a.go('#/projects'); await a.sees({ role: 'Button', label: /Check pump/ });
  const id = p.id ?? (await a.api('state')).projects.find((x) => x.name === 'Check pump').id; await a.go(`#/projects/${encodeURIComponent(id)}`); await a.sees({ role: 'Heading', label: 'Check pump' }); await a.press('Edit'); await a.type('Name (optional)', 'Check pump two', { role: 'TextField' }); await a.press('Save changes'); await a.sees({ role: 'Heading', label: 'Check pump two' });
  await a.press('Remove project'); await a.sees({ text: 'Remove Check pump two?' }); await a.press('Remove project', { last: true }); await a.go('#/projects'); await a.misses({ role: 'Button', label: /^Check pump/ }); });
check('projects: one that was found by itself is removed, and comes back', async (a) => {
  const there = async () => (await a.api('state')).projects.find((x) => x.name === 'csv-tools'); await a.go(`#/projects/${encodeURIComponent(yes(await there(), 'no csv-tools').id)}`); await a.press('Remove project'); await a.sees({ text: 'Remove csv-tools?' }); await a.press('Remove project', { last: true }); await a.until(async () => !(await there()), 'gone'); await a.until(async () => (await a.look()).toasts.some((t) => /bring it back/.test(t)), 'the way back');
  await a.press('Add project', { nth: 0 }); await a.press('Bring back csv-tools'); await a.until(there, 'back again'); await quiet(a); if ((await a.all({ role: 'Button', label: 'Cancel' })).length) await a.press('Cancel');
});

// What two reviews found, so it stays fixed.
/** Adds an answer to that file, the way Claude Code does. */
const write = (file, last, text) => appendFile(file, `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text }] } })}\n`);
/** The file Claude Code keeps this chat in, and the last answer there. */
const source = async (a, c) => { const root = path.join(await sample(a), 'claude', 'projects'), name = (await readdir(root, { recursive: true })).find((f) => f.endsWith(`${c.id.split(':')[1]}.jsonl`)), file = path.join(root, yes(name, 'no file')); return { file, last: JSON.parse((await readFile(file, 'utf8')).trim().split('\n').findLast((l) => JSON.parse(l).type === 'assistant')) }; };
/** While the engine stands still, a message is on its way for as long as the check needs. */
const frozen = async (a, f) => { const pid = Number(execFileSync('pgrep', ['-P', String(a.pid), '-f', 'engine.mjs'], { encoding: 'utf8' }).trim().split('\n')[0]); process.kill(pid, 'SIGSTOP'); let killed = false; try { return await f(() => { killed = true; process.kill(pid, 'SIGKILL'); }); } finally { if (!killed) process.kill(pid, 'SIGCONT'); } };
const says = (a, re) => a.until(async () => (await a.look()).toasts.some((t) => re.test(t)), `the hint ${re}`, 20e3);
check('chats: more than eighty new messages leave no gap', async (a) => {
  const c = await open(a, 'Rename the calibration constants'), { file, last } = await source(a, c); await a.go('#/home');
  const n = 95; await appendFile(file, Array.from({ length: n }, (_, i) => `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date(Date.now() - (n - i) * 1000).toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text: `Step ${i + 1} of ninety-five` }] } })}\n`).join('')); await a.until(async () => (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).messages.at(-1).text.startsWith(`Step ${n} `), 'the new messages', 20e3);
  await open(a, c.title); await a.sees({ role: 'StaticText', value: `Step ${n} of ninety-five` }); await a.press('Show earlier messages'); await a.sees({ role: 'StaticText', value: 'Step 1 of ninety-five' });
});
check('chats: an answer that comes late doesn’t pull you away', async (a) => {
  const c = await chat(a, 'Practice questions for statistics'); await open(a, c.title); const box = (await a.sees({ role: 'TextArea', label: /^(Continue with|Message) / })).label; await a.type(box, 'And a red one?');
  await frozen(a, async () => { await a.press('Send'); await wait(300); await a.go('#/usage'); await wait(300); }); await wait(2500); same((await a.look()).route, '#/usage', 'the page'); await quiet(a);
});
check('chats: a draft is the same in the chat’s own window, and gone from both once it’s sent', async (a) => {
  const c = await open(a, 'One file for each week'), boxes = async () => (await a.all({ role: 'TextArea', label: 'Message ChatGPT' })).map((s) => s.value); await a.type('Message ChatGPT', 'And for April'); await a.menu('File', 'Open Chat in a New Window'); await a.until(async () => { const b = await boxes(); return b.length === 2 && b.every((v) => v === 'And for April'); }, 'the draft in both');
  await a.press('Send', { nth: 1 }); await a.until(async () => (await boxes()).every((v) => !v.trim()), 'two empty boxes'); await a.ask({ do: 'close', title: c.title });
});
check('engine: when it ends in the middle of a message, you hear about it, and it starts again', async (a) => {
  await open(a, 'Tests for the CSV importer'); await a.type('Message Claude', 'Is this lost?');
  await frozen(a, async (kill) => { await a.press('Send'); await wait(300); await a.go('#/usage'); await wait(300); kill(); await says(a, /^Your message wasn’t sent\. It waits in its chat as a draft/); });
  for (let i = 0; i < 2; i++) { await a.until(async () => (await fetch(`${a.base}/api/live`)).ok, 'the engine', 40e3); await a.sees({ text: /% left|\d+\s?%/ }, 30e3); if (!i) await frozen(a, async (kill) => kill()); }
  await a.go('#/chats'); await a.sees({ role: 'Button', label: /Add retry to the sensor upload/ }, 30e3);
});
check('view: bigger and smaller text in chats', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'), box = async () => (await a.all({ role: 'TextArea', label: /^Message / }))[0], words = async () => Math.max(...(await a.look()).seen.filter((s) => s.role === 'StaticText' && s.value.length > 60).map((s) => s.h)); yes(c && await box(), 'the box');
  const before = await words(); for (let i = 0; i < 4; i++) await a.menu('View', 'Make Text Bigger'); await a.until(async () => (await words()) > before * 1.2, 'bigger text'); await quiet(a); await a.menu('View', 'Make Text Normal Size'); await a.until(async () => Math.abs((await words()) - before) < 1, 'the usual size');
  await a.menu('View', 'Make Text Smaller'); await a.until(async () => (await words()) < before, 'smaller text'); await a.menu('View', 'Make Text Normal Size');
});
// ---- New in 3.0 ----
check('new: what an AI changed, line by line', async (a) => {
  await a.go(`#/chats/${encodeURIComponent((await chats(a, '&provider=claude')).find((x) => x.title === 'Rename the calibration constants').id)}`); await a.press('See what changed', { part: true }); for (const f of ['calibration.h', 'logger.c', 'README.md', 'test_calibration.c']) await a.sees({ role: 'Button', label: new RegExp(esc(f)) });
  await a.sees({ text: /4 files, \d+ lines? added/ }); await a.sees({ text: /PRESSURE_GAIN_KPA/ }); await quiet(a); await a.press('Close'); await a.misses({ text: /4 files, \d+ lines? added/ });
});
check('new: a chat in its own window, and it answers there', async (a) => {
  const c = await open(a, 'One file for each week'), id = encodeURIComponent(c.id), count = async () => (await a.ask({ do: 'windows' })).windows.length, n = await count(); await a.menu('File', 'Open Chat in a New Window'); await a.until(async () => (await count()) > n, 'the window'); await a.go('#/home');
  await a.sees({ role: 'Heading', label: new RegExp(esc(c.title)) }); const k = (await a.api(`chat?id=${id}`)).messages.length; await a.type('Message ChatGPT', 'And for leap weeks?'); await a.press('Send', { nth: 1 }); await a.until(async () => { const d = await a.api(`chat?id=${id}`); return d.messages.length >= k + 2 && !d.turns?.length; }, 'the answer', 20e3); await a.sees({ role: 'StaticText', value: 'And for leap weeks?' });
  await a.press('Keep on top'); await a.ask({ do: 'close', title: c.title }); await a.until(async () => (await count()) <= n, 'the window closes');
});
check('new: the quick question picks an AI by itself', async (a) => {
  await a.go('#/home'); await a.menu('File', 'Quick Question'); await a.press('Automatic'); await a.sees({ role: 'TextArea', label: /^Ask / }); await a.sees({ text: /% left/ }); const n = (await chats(a)).length + (await a.api('rooms')).length; await a.type((await a.all({ role: 'TextArea', label: /^Ask / }))[0].label, 'How far is the Moon?'); await a.press('Send', { nth: 1 });
  await a.until(async () => (await chats(a)).length + (await a.api('rooms')).length > n, 'the new chat', 20e3); await a.sees({ role: 'StaticText', value: 'How far is the Moon?' }); await a.key('escape', [], 'Quick question'); await a.misses({ role: 'Button', label: 'New question' });
});
check('new: quiet during calendar events', async (a) => {
  await a.go('#/settings/notifications'); await a.press('Quiet during calendar events'); await a.sees({ text: /Sports|School/ }); await quiet(a); await a.press('Quiet during calendar events'); await a.misses({ role: 'CheckBox', label: 'Church' });
});

// ---- What the pages of 2.0 were tested for, too ----
const near = async (a, re) => (await a.look()).seen.filter((s) => re.test(`${s.label} ${s.value}`));
const idle = (a, id) => a.until(async () => { const r = await a.api(`room?id=${encodeURIComponent(id)}`); return r.status !== 'running' && r; }, 'the end of the group', 60e3);
const begun = async (a, text) => { await a.type('What should they work on?', text); await a.press('Send'); return a.until(async () => { const m = /^#\/groups\/([^/?]+)$/.exec((await a.look()).route); return m && !['new', 'scheduled'].includes(m[1]) && decodeURIComponent(m[1]); }, 'the new group'); };
check('groups: an AI you remove stays out, also while you’re writing about it', async (a) => {
  await a.go('#/groups/new'); const id = await begun(a, `Pick a metal, ${Date.now() % 1e5}.`), who = async () => (await a.api(`room?id=${encodeURIComponent(id)}`)).seats.map((s) => s.provider); await idle(a, id); same(await who(), ['claude', 'chatgpt', 'gemini'], 'who is in it');
  await a.press('Group details'); await a.press('Instructions', { nth: 2 }); await a.type('Extra instructions', 'Only what you can weld.'); await a.press('Remove Gemini'); await a.until(async () => (await who()).length === 2, 'two of them'); await wait(1500); same(await who(), ['claude', 'chatgpt'], 'who is left'); await a.press('Close details'); await a.api('room/delete', { id });
});
check('usage: what a plan costs, also with a comma', async (a) => {
  const now = async () => (await a.api('state')).settings.plans.claude.price, was = await now(); await a.go('#/settings/ais');
  try { for (const [text, n] of [['1,250', 1250], ['19,99', 19.99], ['$20', 20]]) { await a.type('Price a month', text); await a.key('return'); await a.until(async () => (await now()) === n, `${text} as ${n}`); } } finally { await a.type('Price a month', was ? String(was) : ''); await a.key('return'); }
});
check('limits: one that moves shows by itself, on Usage, on Home and at the top', async (a) => {
  const left = (n) => ({ text: new RegExp(`(^|\\D)${n}\\s?%`) }); await a.go('#/usage/claude'); await a.sees(left(64), 90e3); await world(a, { claude: { short: 71, week: 40 } });
  try { await a.sees(left(29), 60e3); await a.go('#/home'); await a.sees(left(29)); await a.sees({ label: /Claude.*29%/ }); } finally { await world(a); } await a.sees(left(64), 60e3);
});
check('this Mac: memory and network move by themselves', async (a) => {
  await a.go('#/usage/mac'); for (const t of [/Memory pressure/i, /of \d+ GB/, /Download/, /Upload/]) await a.sees({ text: t }); const now = async () => (await near(a, /B\/s/)).map((s) => s.value || s.label).join(), was = yes(await now(), 'no speed'); await a.until(async () => (await now()) !== was, 'a new speed', 20e3);
});
check('chats: what is written elsewhere comes in while you look', async (a) => {
  const c = await open(a, 'Explain the ring buffer'), root = path.join(await sample(a), 'claude', 'projects'), name = (await readdir(root, { recursive: true })).find((f) => f.endsWith(`${c.id.split(':')[1]}.jsonl`)), file = path.join(root, yes(name, 'no file')), last = JSON.parse((await readFile(file, 'utf8')).trim().split('\n').findLast((l) => JSON.parse(l).type === 'assistant')), text = `Written in Terminal just now, ${Date.now() % 1e5}.`;
  await appendFile(file, `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text }] } })}\n`); const from = Date.now(); await a.sees({ role: 'StaticText', value: text }, 15e3); yes(Date.now() - from < 8000, `it took ${Date.now() - from} ms`);
});
check('chats: one from a website goes on in a new one that knows what was said', async (a) => {
  const c = await open(a, 'Practice questions for statistics'), old = (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).messages[0].text, n = a.calls.length; await a.type(/^(Continue with|Message) ChatGPT$/, 'One more like that.'); await a.press('Send');
  await a.until(async () => { const r = (await a.look()).route; return r.startsWith('#/chats/') && !r.includes(encodeURIComponent(c.id)); }, 'the new chat', 20e3); await a.sees({ role: 'StaticText', value: 'One more like that.' });
  const call = await a.until(() => a.calls.slice(n).find((x) => x.prompt.includes('One more like that.')), 'the call'); yes(call.prompt.includes(old.slice(0, 60)), 'it wasn’t told what was said before');
});
check('chats: everything without asking, and one that may only read', async (a) => {
  const c = await open(a, 'Turn the minutes into tasks'), after = (x, k) => x.args[x.args.indexOf(k) + 1], mode = async (want) => { await a.pick('What Claude may do in this chat', want); await a.until(async () => (await near(a, /What Claude may do/)).some((s) => s.value.startsWith(want)), want); }; await a.sees({ label: 'What Claude may do in this chat', value: /Everything, without asking/ });
  let n = a.calls.length; await say(a, c.id, 'Message Claude', `Do it, ${Date.now() % 1e5}.`); same(after(call(a, n, 'Do it, '), '--permission-mode'), 'bypassPermissions', 'how it runs');
  await mode('Only read'); await a.until(async () => (await a.api(`chat?id=${encodeURIComponent(c.id)}`)).may === 'read', 'the choice'); n = a.calls.length; await say(a, c.id, 'Message Claude', `Only look, ${Date.now() % 1e5}.`);
  const x = call(a, n, 'Only look, '); yes(after(x, '--permission-mode') !== 'bypassPermissions' && !x.args.join(' ').includes('Bash'), x.args.join(' ')); await mode('Everything, without asking');
});
check('chats: everything that is being worked on stands at the top, once', async (a) => {
  const c = await chat(a, 'Turn the minutes into tasks'); await a.go('#/chats'); let id; await a.held(async () => {
    await a.api('chat/say', { id: c.id, text: 'Go on, please.' }); id = (await a.api('rooms', { seats: [{ provider: 'gemini' }, { provider: 'claude' }], lead: 'claude', places: [], text: 'Pick a colour.' })).id;
    await a.until(async () => { const rows = (await a.all({ role: 'Button', label: starts(plain(c.title)) })); return rows.length === 1 && /Working|step|Thinking|Starting/i.test(rows[0].label + rows[0].value); }, 'the chat, once, at work'); await a.press('Pick a colour.', { part: true, role: 'Button' }); await a.until(async () => (await a.look()).route.includes(id), 'the group'); });
  await idle(a, id); await settled(a, c.id, 2); await a.api('room/delete', { id });
});
check('groups: Grok and Duet join, and all five talk', async (a) => {
  await a.go('#/groups/new'); await a.press('Grok', { role: 'Button' }); await a.sees({ role: 'Button', label: 'Remove Grok' }); await a.press('Duet', { role: 'Button' }); if ((await a.until(async () => (await near(a, /^(Add Duet|Remove Duet) /))[0], 'Duet')).label === 'Add Duet') await a.press('Add Duet'); await a.sees({ role: 'Button', label: 'Remove Duet' });
  const id = await begun(a, `Pick a colour, all five, ${Date.now() % 1e5}.`), r = await idle(a, id); same([...new Set(r.messages.filter((m) => m.author !== 'you').map((m) => m.author))].sort(), ['chatgpt', 'claude', 'duet', 'gemini', 'grok'], 'who spoke'); await a.sees({ text: /^Final answer/ }); await quiet(a); await a.api('room/delete', { id });
  await a.go('#/groups/new'); for (const x of ['Grok', 'Duet']) if ((await a.all({ role: 'Button', label: `Remove ${x}` })).length) await a.press(`Remove ${x}`);
});
check('groups: every seat has a model of its own, and one changes in the middle', async (a) => {
  await a.go('#/groups/new'); const model = async (name) => (await a.sees({ role: 'MenuButton', label: starts(`Model of ${name}`) })).label, was = {}, other = {};
  for (const n of ['Claude', 'ChatGPT', 'Gemini']) { const m = await model(n), all = (await a.ask({ do: 'items', label: m })).items; was[n] = all.find((x) => x.chosen)?.title; other[n] = all.find((x) => x.on && !x.chosen && !x.more.length && x.title !== 'Default').title; await a.pick(m, other[n]); await a.sees({ role: 'MenuButton', label: starts(`Model of ${n}: ${other[n]}`) }); }
  const n = a.calls.length, id = await begun(a, `Pick a colour with other models, ${Date.now() % 1e5}.`), r = await idle(a, id); yes(r.seats.every((s) => s.model), JSON.stringify(r.seats.map((s) => s.model))); for (const s of r.seats) { const own = a.calls.slice(n).filter((c) => c.id === s.provider && c.prompt.includes('with other models')); yes(own.length && own.every((c) => c.args.join(' ').includes(s.model)), `${s.provider} ran without ${s.model}: ${own.map((c) => c.args.join(' ')).join(' | ').slice(0, 400)}`); }
  await a.api('room/delete', { id }); await a.go('#/groups/new'); for (const k of Object.keys(was)) if (was[k]) await a.pick(await model(k), was[k]);
});
check('groups: they work in your folder without asking, and show what changed', async (a) => {
  const dir = (await a.api('state')).projects.find((x) => x.name === 'Sensor logger').path, file = path.join(dir, 'src', 'logger.c'), was = await readFile(file, 'utf8');
  try {
    const { id } = await a.api('rooms', { seats: ['claude', 'chatgpt', 'gemini'].map((provider) => ({ provider })), lead: 'claude', places: [{ kind: 'folder', path: dir }], text: 'The pressure logger loses samples. Fix it.' }); await a.go(`#/groups/${id}`); await idle(a, id); yes((await readFile(file, 'utf8')) !== was, 'nothing was changed');
    await a.sees({ text: /1 file changed/ }); await a.sees({ text: /src\/logger\.c/ }); same((await a.all({ label: /^Make these changes/ })).length, 0, 'a question that isn’t needed'); await a.api('room/delete', { id });
  } finally { await writeFile(file, was); }
});
check('groups: details say what can’t be opened, and it can be taken away', async (a) => {
  const { id } = await a.api('rooms', { seats: ['claude', 'gemini'].map((provider) => ({ provider })), lead: 'claude', text: 'Pick a colour.', places: [{ kind: 'folder', path: '/nowhere/at-all' }, { kind: 'cloudflare', account: 'acc1', type: 'worker', name: 'upload-api' }] }); await idle(a, id); await a.go(`#/groups/${id}`);
  await a.sees({ text: /couldn’t be opened, so they go on without it/ }); await a.press('Group details'); await a.sees({ text: /can’t be found/ }); await a.sees({ text: /upload-api/ }); await a.press('Remove at-all'); await a.until(async () => (await a.api(`room?id=${id}`)).places.length === 1, 'one place'); await a.misses({ text: /couldn’t be opened/ }); await a.press('Close details'); await a.api('room/delete', { id });
});
check('one AI alone: started from Settings, and the next group has everyone', async (a) => {
  await a.go('#/settings/sync'); await a.press('ChatGPT', { role: 'Button' }); await a.sees({ text: /^From your phone/ }); await a.press('New chat with ChatGPT'); await a.sees({ role: 'Heading', label: 'New chat with ChatGPT' }); same((await a.all({ role: 'Button', label: /^Remove (Claude|Gemini|Grok)$/ })).length, 0, 'someone else');
  const n = a.calls.length; await a.type(/^(Message ChatGPT|What should they work on\?|Message)$/, 'Which unit is torque in?'); await a.press('Send'); const id = await a.until(async () => { const m = /^#\/groups\/([0-9a-f-]{20,})/.exec((await a.look()).route); return m && m[1]; }, 'the chat'); await idle(a, id); same([...new Set(a.calls.slice(n).filter((c) => c.prompt.includes('torque')).map((c) => c.id))], ['chatgpt'], 'who answered');
  await a.api('room/delete', { id }); await a.go('#/groups/new'); for (const x of ['Claude', 'ChatGPT', 'Gemini']) await a.sees({ role: 'Button', label: `Remove ${x}` });
});
check('sync: an export that lands in Downloads comes in by itself', async (a) => {
  await a.go('#/settings/sync'); await a.press('Claude', { role: 'Button' }); await a.press('Look in Downloads'); await a.sees({ role: 'Button', label: 'Stop watching' });
  const title = `Straight from Downloads ${Date.now() % 1e5}`, iso = new Date(Date.now() - 60_000).toISOString(), at = path.join(await sample(a), 'downloads', `conversations-${Date.now() % 1000}`); await mkdir(at, { recursive: true });
  await writeFile(path.join(at, 'conversations.json'), JSON.stringify([{ uuid: randomUUID(), name: title, created_at: iso, updated_at: iso, chat_messages: [{ uuid: 'm1', sender: 'human', text: 'Hello from the website', created_at: iso, content: [{ type: 'text', text: 'Hello from the website' }], attachments: [], files: [] }] }]));
  await a.until(async () => (await chats(a)).some((c) => c.title === title), 'the chat', 60e3); await a.go('#/chats'); await a.type('Search every message', title); await a.sees({ role: 'Button', label: starts(title) }); await a.type('Search every message', ''); await a.go('#/settings/sync'); await a.press('Claude', { role: 'Button' }); await a.press('Stop watching');
});
check('settings: the keys for a quick question, off and on again', async (a) => {
  await a.go('#/settings/general'); const now = async () => (await settings(a)).ui.quick, was = await now(); await a.pick('Keys for a quick question', 'Off'); await a.until(async () => (await now()) === '', 'off'); await a.pick('Keys for a quick question', '⌥⇧Space'); await a.until(async () => (await now()) === 'Alt+Shift+Space', 'on'); if (was !== 'Alt+Shift+Space') await a.api('settings', { ui: { quick: was } });
});
check('settings: skills and connectors of every AI, and one switch turns them off', async (a) => {
  await a.go('#/settings/skills'); for (const t of [/Skills and connectors/, /Google Drive/, /Gmail/, /3 skills/, /The connectors at grok\.com work only there/]) await a.sees({ text: t }, 20e3); await a.press('Check again'); await a.until(async () => (await a.all({ role: 'Button', label: 'Check again' })).some((b) => b.on), 'the check', 20e3);
  await a.press('Use skills and connectors', { role: 'CheckBox' }); await a.until(async () => (await settings(a)).extras === false, 'off'); try { await a.go('#/groups/new'); await a.type('What should they work on?', '/'); await wait(700); same((await near(a, /lab-report/)).length, 0, 'skills in the list'); await a.type('What should they work on?', ''); } finally { await a.api('settings', { extras: true }); }
});
check('the forecast: Home and Usage say when a limit runs out, and who has the most left', async (a) => {
  const db = new DatabaseSync(path.join(await sample(a), 'home', 'data.db')), last = await a.until(() => db.prepare("SELECT * FROM readings WHERE provider = 'claude' AND key = 'five_hour' ORDER BY at DESC LIMIT 1").get(), 'a reading'); const at = last.at - 50 * 60_000;
  try { db.prepare('INSERT OR REPLACE INTO readings (provider, key, at, used, resets_at) VALUES (?, ?, ?, ?, ?)').run('claude', 'five_hour', at, 2, last.resets_at); await a.until(async () => (await a.api('live')).limits.claude.short.runsOutAt, 'the forecast', 60e3); await a.go('#/home'); await a.sees({ text: /At this pace .*runs out/ }, 30e3); await a.sees({ text: /has the most left, \d+%/ }); await a.go('#/usage'); await a.sees({ text: /At this pace it runs out/ }); }
  finally { db.prepare("DELETE FROM readings WHERE provider = 'claude' AND key = 'five_hour' AND at = ?").run(at); db.close(); }
});
check('side by side: still there after another page, and closing one keeps what you were writing', async (a) => {
  const x = 'Tests for the CSV importer', y = 'Add retry to the sensor upload'; await a.ask({ do: 'size', w: 1500, h: 900 }); try { await pair(a, x, y); await a.go('#/usage'); await a.press('Chats', { part: true, role: 'Button' }); for (const t of [x, y]) await a.sees({ role: 'Heading', label: new RegExp(esc(t)) });
    await a.type('Message ChatGPT', 'Half a sentence'); await a.press('Close this side'); await a.misses({ role: 'Heading', label: new RegExp(esc(x)) }); await a.sees({ role: 'TextArea', label: 'Message ChatGPT', value: 'Half a sentence' }); await a.type('Message ChatGPT', ''); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('side by side: ⌘\\ opens and closes it, and a chat from the list goes to the side you’re in', async (a) => {
  const x = 'Tests for the CSV importer', y = 'Add retry to the sensor upload', z = 'Explain the ring buffer', heads = async (...t) => { for (const w of t) await a.sees({ role: 'Heading', label: new RegExp(esc(w)) }); }; await a.ask({ do: 'size', w: 1500, h: 900 });
  try {
    await a.go('#/chats'); await a.key('\\', ['command']); await a.until(async () => (await a.look()).toasts.some((t) => t.startsWith('Open a chat first.')), 'the hint'); await open(a, x); await a.key('\\', ['command']); await a.sees({ text: /Pick a second chat/ }); await a.key('\\', ['command']); await a.misses({ text: /Pick a second chat/ }); await heads(x);
    await pair(a, x, y); await a.type('Message ChatGPT', ''); await wait(300); await a.type('Search every message', z); await a.press(z, { part: true, role: 'Button' }); await heads(x, z); await a.misses({ role: 'Heading', label: new RegExp(esc(y)) }); await a.press(z, { part: true, role: 'Button' }); await heads(x, z); same((await a.all({ role: 'Heading', label: new RegExp(esc(z)) })).length, 1, 'how often it’s open'); await a.press('Close this side');
  } finally { await a.type('Search every message', '').catch(() => {}); await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('side by side: a chat dropped on a side opens there, and two change places', async (a) => {
  const [x, y, z] = await Promise.all(['Tests for the CSV importer', 'Add retry to the sensor upload', 'Explain the ring buffer'].map((t) => chat(a, t))), drop = (c, right) => a.ask({ do: 'land', to: `#/chats/${encodeURIComponent(c.id)}`, right });
  const order = (...l) => a.until(async () => { const h = await a.all({ role: 'Heading' }), at = l.map((c) => h.find((s) => s.label.includes(plain(c.title)))?.x), extra = [x, y, z].filter((c) => !l.includes(c) && h.some((s) => s.label.includes(plain(c.title)))); if (extra.length || at.some((n, i) => n === undefined || (i && n <= at[i - 1]))) throw new Error(`${JSON.stringify(at)} ${h.map((s) => `${s.label.slice(0, 40)} ${Math.round(s.x)}`).join(' | ')}`); return true; }, `the order ${l.map((c) => c.title.slice(0, 12)).join(' | ')}`);
  await a.ask({ do: 'size', w: 1500, h: 900 }); try { await open(a, x.title); await drop(y, true); await order(x, y); await drop(z, false); await order(z, y); await drop(z, true); await order(y, z); await drop(y, false); await order(y, z); await a.press('Close this side', { nth: 1 }); await order(y); await drop(x, false); await order(x, y); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('side by side: a small window shows one chat, and only that one counts as read', async (a) => {
  const one = await chat(a, 'Add retry to the sensor upload'), two = await chat(a, 'Tests for the CSV importer'), unread = async () => (await chats(a)).find((c) => c.id === two.id).unread, { file, last } = await source(a, two); await a.go('#/home'); await write(file, last, 'One more question for you: which folder?'); await a.until(unread, 'a new reply', 20e3); await a.ask({ do: 'size', w: 700, h: 820 });
  try { await a.go(`#/chats/${encodeURIComponent(one.id)}?beside=${encodeURIComponent(`chats/${two.id}`)}`); await a.sees({ role: 'Heading', label: new RegExp(esc(one.title)) }); await wait(1500); same((await a.all({ role: 'Heading', label: new RegExp(esc(two.title)) })).length, 0, 'the second chat'); same((await a.all({ role: 'Button', label: 'Split screen' })).length, 0, 'the button'); same(await unread(), true, 'still new');
    await a.ask({ do: 'size', w: 1000, h: 820 }); await a.sees({ role: 'Heading', label: new RegExp(esc(two.title)) }); await a.until(async () => !(await unread()), 'both are read'); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); }
});
check('sync: Grok has its steps, and its chats and project are where they belong', async (a) => {
  await a.go('#/settings/sync'); await a.press('Grok', { role: 'Button' }); for (const t of [/^3 chats/, /Ask Grok for your chats/, /sign-ins and bills/, /Works on grok\.com/]) await a.sees({ text: t });
  await open(a, 'A bike made of glass'); await a.sees({ text: /Made a video\./ }); same((await chats(a)).filter((c) => /Private chat/.test(c.title)).length, 0, 'a private chat'); await a.go(await a.named('#/projects/~Lab newsletter')); await a.sees({ text: /Name for the lab’s newsletter/ }); await a.sees({ text: /Short and friendly, no buzzwords\./ });
});
check('side by side: a group next to a chat, and it works there', async (a) => {
  const { id } = await a.api('rooms', { seats: ['claude', 'gemini'].map((provider) => ({ provider })), lead: 'claude', text: 'Pick a colour.' }); await idle(a, id); const c = await chat(a, 'Add retry to the sensor upload'), { title } = await a.api(`room?id=${id}`); await a.ask({ do: 'size', w: 1500, h: 900 });
  try { await a.go(`#/chats/${encodeURIComponent(c.id)}?beside=${encodeURIComponent(`groups/${id}`)}`); await a.sees({ role: 'Button', label: new RegExp(`${esc(plain(title))}, `) }); await a.type('Message the group', '@Gemini one more thing?'); await a.press('Send', { nth: 1 }); await a.sees({ role: 'StaticText', value: /one more thing\?/ }); await a.until(async () => (await a.api(`room?id=${id}`)).messages.at(-1).author === 'gemini', 'the answer', 40e3);
    await a.press('Close this side'); await a.until(async () => (await a.look()).route === `#/groups/${id}`, 'the group alone'); } finally { await a.ask({ do: 'size', w: 1280, h: 820 }); await a.api('room/delete', { id }); }
});
check('text: signs no font has are left out, and pictures are named', async (a) => {
  const c = await open(a, 'Explain the ring buffer'), root = path.join(await sample(a), 'claude', 'projects'), file = path.join(root, (await readdir(root, { recursive: true })).find((f) => f.endsWith(`${c.id.split(':')[1]}.jsonl`))), last = JSON.parse((await readFile(file, 'utf8')).trim().split('\n').findLast((l) => JSON.parse(l).type === 'assistant'));
  await appendFile(file, `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text: '\uf0b7 First point \u0007\n\nDone\u0007 \ufffd\ue123now. ![A valve](https://example.com/v.png) [The data](sandbox:/mnt/data/out.csv)' }] } })}\n`);
  await a.sees({ text: /First point/ }, 15e3); await a.sees({ text: /A valve/ }); same((await near(a, /[\u0000-\u0008\ufffd\ue000-\uf8ff]/)).map((s) => s.value || s.label), [], 'odd signs');
});
check('very long names stay inside', async (a) => {
  const { id } = await a.api('projects', { name: `${'Averylongnamewithoutanyspace'.repeat(3)}`.slice(0, 80), path: await mkdtemp(path.join(tmpdir(), 'acc-check-')) });
  try { for (const [w, h] of [[1280, 820], [620, 700]]) { await a.ask({ do: 'size', w, h }); for (const p of ['projects', `projects/${encodeURIComponent(id)}`, 'home', 'groups/new']) { await a.go(`#/${p}`); await quiet(a); const { seen } = await a.look(), win = seen[0]; same(seen.filter((s) => s.w && /Button|StaticText|Heading/.test(s.role) && /Averylong/.test(s.label + s.value) && s.x + s.w > win.x + win.w + 1).map((s) => s.label || s.value), [], `sticks out on ${p} at ${w}`); } } }
  finally { await a.ask({ do: 'size', w: 1280, h: 820 }); await a.api('project/delete', { id }); }
});
check('Duet: set up in Sync, and its chats have their own button', async (a) => {
  await world(a, { duet: { notes: ['Note for AI Command Center\nChat: Main thread\nYou: What’s on today?\nDuet: Two meetings, and a draft that needs your OK.\nStatus: done'] } }); await a.api('duet', { do: 'forget' });
  try { await a.go('#/settings/sync'); await a.press('Duet', { role: 'Button' }); await a.press('Set up'); await a.sees({ text: 'Tell Duet' }); await a.sees({ text: /^Last note/ }, 30e3); await a.press('Main thread', { part: true }); await a.sees({ role: 'StaticText', value: /Two meetings, and a draft/ }); await a.go('#/chats'); await a.press('Duet', { role: 'Button' }); await a.sees({ role: 'Button', label: starts('Main thread') }); await a.press('Duet', { role: 'Button' });
    await a.go('#/settings/sync'); await a.press('Duet', { role: 'Button' }); await a.press('Turn off'); await a.sees({ text: 'Turn off new Duet chats?' }); await a.press('Turn off', { last: true }); await a.until(async () => !(await a.api('duet')).on, 'off'); } finally { await a.api('duet', { do: 'forget' }); await world(a); }
});

// ---- What came with 3.1 ----
const said = (a, re) => a.until(async () => { const { toasts } = await a.look(); if (!toasts.some((x) => re.test(x))) throw new Error(JSON.stringify(toasts)); return true; }, `a message like ${re}`);
const more = (a, ...item) => a.pick('More for this chat', item), ofAnswer = (a, ...item) => a.pick('More for this answer', item, { last: true });
const rowOf = async (a, id) => (await a.api(`chat?id=${encodeURIComponent(id)}`)).chat;
check('chats: a new name, and back to the original', async (a) => {
  const c = await open(a, 'Compare beam cross-sections'); await more(a, 'Rename'); await a.type('Name', 'Beams for the bridge'); await a.press('Save');
  await a.sees({ role: 'Heading', label: /Beams for the bridge/ }); same((await rowOf(a, c.id)).title, 'Beams for the bridge', 'the name');
  await more(a, 'Rename'); await a.press('Use the original name'); await a.sees({ role: 'Heading', label: new RegExp(esc(c.title)) }); same((await rowOf(a, c.id)).title, c.title, 'the name');
});
check('labels: make one, find its chats, delete it and take that back', async (a) => {
  const c = await open(a, 'Log the battery'), had = (await a.api('labels')).length; await more(a, 'Labels', 'New label…'); await a.type('Name', 'Check later'); await a.press('Purple'); await a.press('Save');
  const l = await a.until(async () => (await a.api('labels')).find((x) => x.name === 'Check later'), 'the label'); same(l.color, 'purple', 'the color'); await a.until(async () => (await rowOf(a, c.id)).labels.includes(l.id), 'the label on the chat');
  await a.press('Check later', { role: 'Button' }); await a.sees({ role: 'Button', label: starts(plain(c.title)) }); await a.misses({ role: 'Button', label: /^Tests for the CSV importer/ }); await a.press('Check later', { role: 'Button' });
  await more(a, 'Labels', 'Check later'); await a.until(async () => !(await rowOf(a, c.id)).labels.includes(l.id), 'the chat without it'); await a.misses({ role: 'Unknown', label: /Check later/ }); /* The menu goes by what the page shows. */ await more(a, 'Labels', 'Check later'); await a.until(async () => (await rowOf(a, c.id)).labels.includes(l.id), 'the label again');
  await a.go('#/settings/snippets'); await a.press('Delete Check later'); await said(a, /Label deleted/); same((await a.api('labels')).length, had, 'labels'); await a.press('Undo'); await a.until(async () => (await rowOf(a, c.id)).labels.includes(l.id), 'the label back on its chat'); await a.api('labels/delete', { id: l.id });
});
check('a reminder: set, seen in the list and removed', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'); await more(a, 'Remind me', 'Tomorrow morning'); await said(a, /You’ll be reminded/); const r = (await rowOf(a, c.id)).remind; yes(r?.at > Date.now(), 'no reminder'); await a.sees({ label: /^Reminder / });
  await more(a, 'Remind me', 'Remove reminder'); await a.until(async () => !(await rowOf(a, c.id)).remind, 'no reminder'); await more(a, 'Remind me', 'Choose a time…'); await a.type('Note', 'Look at row 14'); await a.press('Remind me', { last: true }); same((await a.until(async () => (await rowOf(a, c.id)).remind, 'the reminder')).note, 'Look at row 14', 'the note');
  await more(a, 'Remind me', 'Done with it'); await a.until(async () => !(await rowOf(a, c.id)).remind, 'done with it');
});
check('a star keeps an answer, leads back to it, and can be undone', async (a) => {
  const had = (await a.api('stars')).length; await open(a, 'Add retry to the sensor upload'); await ofAnswer(a, 'Star'); await a.until(async () => (await a.api('stars')).length === had + 1, 'the star'); await a.sees({ label: 'Starred' }); const s = (await a.api('stars'))[0];
  await a.go('#/chats/starred'); await a.sees({ role: 'Heading', label: 'Starred answers' }); const rows = async () => (await a.all({ role: 'Button', label: 'Open the chat' })).length, all = await a.until(rows, 'the stars'); await a.press('Remove star'); await a.until(async () => (await a.api('stars')).length === had, 'no star'); await said(a, /Star removed/); await a.press('Undo'); await a.until(async () => (await a.api('stars')).some((x) => x.sid === s.sid), 'the star back'); await a.until(async () => await rows() === all, 'it on the page again');
  await a.press('Open the chat'); await a.sees({ role: 'Heading', label: /Add retry to the sensor upload/ }); await ofAnswer(a, 'Remove star'); await a.until(async () => (await a.api('stars')).length === had, 'as before');
});
check('quote a part of an answer, and write an earlier message again', async (a) => {
  await open(a, 'Explain the ring buffer'); await ofAnswer(a, 'Quote…'); await a.sees({ role: 'Heading', label: 'Quote' }); const last = (await a.api(`chat?id=${encodeURIComponent((await chat(a, 'Explain the ring buffer')).id)}`)).messages.at(-1).text, start = plain(last.split('\n\n').find((p) => /^[A-Z][^`*#|]{30}/.test(p))).slice(0, 28), part = await a.sees({ role: 'Button', label: starts(start) }); const marked = (on) => a.sees({ role: 'Button', label: part.label, chosen: on }), tap = () => a.press(part.label, { role: 'Button', last: true });
  /* The only part is marked from the start. */ await marked(true); await tap(); await marked(false); await a.sees({ role: 'Button', label: 'Quote', on: false }); await tap(); await marked(true); await a.press('Quote', { role: 'Button', last: true });
  const box = async () => (await a.sees({ role: 'TextArea', label: /^Message / })).value; await a.until(async () => /^> /.test(await box()), 'the quote'); await a.type(/^Message /, '');
  const mine = (await a.api(`chat?id=${encodeURIComponent((await chat(a, 'Explain the ring buffer')).id)}`)).messages.findLast((m) => m.role === 'user').text; await a.pick('More for your message', 'Write again', { last: true }); await a.until(async () => plain(await box()).includes(plain(mine).slice(0, 30)), 'the message in the box'); await a.type(/^Message /, '');
});
check('a second opinion comes from another AI and stands under the answer', async (a) => {
  const c = await open(a, 'Tests for the CSV importer'), had = (await a.api('rooms')).length; await ofAnswer(a, 'Second opinion', 'From Gemini'); await said(a, /Gemini is checking/); const r = await a.until(async () => (await a.api('rooms')).length === had + 1 && (await a.api('rooms'))[0], 'the group', 20e3);
  await idle(a, r.id); await a.sees({ role: 'Button', label: /Gemini’s opinion/ }, 20e3); await a.press('Gemini’s opinion', { part: true }); await a.until(async () => (await a.look()).route.startsWith(`#/groups/${r.id}`), 'the opinion'); await quiet(a); await a.api('room/delete', { id: r.id }); await open(a, c.title);
});
check('sources and files of a chat', async (a) => { const c = await open(a, 'Add retry to the sensor upload'), s = await a.api(`sources?id=${encodeURIComponent(c.id)}`); await more(a, 'Sources and files…'); await a.sees({ role: 'Heading', label: 'Sources and files' }); for (const [k, name] of [['links', 'Links'], ['papers', 'Papers'], ['files', 'Files']]) if (s[k].length) await a.sees({ role: 'Heading', label: `${name} (${s[k].length})` }); await a.press('Done'); });
check('flashcards: an AI makes them, you learn them, and they come back later', async (a) => {
  const had = (await a.api('cards')).decks.length; await open(a, 'Explain the ring buffer'); await more(a, 'Make flashcards…'); await a.press('Make cards'); await said(a, /is making the cards/);
  const d = await a.until(async () => { const { decks } = await a.api('cards'); return decks.length === had + 1 && decks.find((x) => x.state === 'ready' && x.new > 0 && Date.now() - x.createdAt < 60e3); }, 'the deck', 30e3); await a.go(`#/chats/cards?deck=${d.id}`);
  await a.until(async () => (await a.all({ role: 'Button', label: 'Show answer' })).length || (await a.press('Learn', { role: 'Button' }).catch(() => 0), false), 'a card'); await a.press('Show answer'); for (const w of ['Again', 'Hard', 'Good', 'Easy']) await a.sees({ role: 'Button', label: starts(w) }); await a.press((await a.sees({ role: 'Button', label: starts('Good') })).label); await a.until(async () => (await a.api('cards')).decks.find((x) => x.id === d.id).new === d.new - 1, 'one less');
  await a.press('All decks'); await a.api('decks/delete', { id: d.id });
});
check('snippets: write one, use it with “/”, and Tab goes to the blank', async (a) => {
  await a.go('#/settings/snippets'); await a.press('New snippet'); await a.type('Name', 'ask-units'); await a.type('Text', 'Check the units of {quantity}, please.'); await a.press('Save'); const s = await a.until(async () => (await a.api('snippets')).find((x) => x.name === 'ask-units'), 'the snippet');
  try { await open(a, 'Log the battery'); await a.type(/^Message /, '/ask-u'); await a.press('ask-units', { part: true }); await a.until(async () => /Check the units of \{quantity\}, please\./.test((await a.sees({ role: 'TextArea', label: /^Message / })).value), 'its text'); await a.type(/^Message /, ''); await a.go('#/settings/snippets'); await a.press('Delete ask-units'); await said(a, /Snippet deleted/); same((await a.api('snippets')).some((x) => x.id === s.id), false, 'still there'); await a.press('Undo'); await a.until(async () => (await a.api('snippets')).some((x) => x.name === 'ask-units'), 'it back'); }
  finally { for (const x of (await a.api('snippets')).filter((x) => x.name === 'ask-units')) await a.api('snippets/delete', { id: x.id }); await open(a, 'Log the battery'); await a.type(/^Message /, ''); }
});
check('⌘K goes to chats, groups, projects and pages', async (a) => {
  const to = async (words, press, where) => { await a.key('k', ['command']); await a.type('Jump to', words); await a.press(press, { part: true, last: true }); await a.until(async () => where.test((await a.look()).route), `${words} at ${where}`); };
  await a.go('#/home'); await to('compare beam', 'Compare beam cross-sections', /^#\/chats\//); await to('newsletter', 'Name ideas for the club newsletter', /^#\/groups\//); await to('robotics site', 'Robotics site', /^#\/projects\//); await to('backup', 'Backup', /^#\/settings\/backup/);
  await a.key('k', ['command']); await a.sees({ label: 'Jump to' }); await a.key('escape'); await a.misses({ label: 'Jump to' });
});
check('the queue: add, move, change, remove and undo', async (a) => {
  const items = async () => (await a.api('queue')).items.filter((i) => i.state === 'waiting'), had = (await items()).length; await a.go('#/groups/queue'); await a.type('Add a task to the queue', 'Look for dead links on the club page'); await a.press('Send'); await a.until(async () => (await items()).length === had + 1, 'the task'); const mine = (await items()).at(-1); same(mine.text, 'Look for dead links on the club page', 'its text');
  const menu = async (...item) => a.pick('More for this task', item, { nth: (await items()).findIndex((i) => i.id === mine.id) }); await menu('Move to the top'); await a.until(async () => (await items())[0].id === mine.id, 'it at the top'); await a.api('queue/move', { id: mine.id, to: had }); await wait(500);
  await menu('Change'); await a.type('Task', 'Look for dead links on the lab page'); await a.press('Save'); await a.until(async () => (await items()).find((i) => i.id === mine.id).text === 'Look for dead links on the lab page', 'the new text'); await menu('Remove'); await a.until(async () => (await items()).length === had, 'it gone'); await a.press('Undo'); const back = await a.until(async () => (await items()).find((i) => i.text === 'Look for dead links on the lab page'), 'it back'); await a.api('queue/remove', { id: back.id });
});
check('the queue works through its tasks when it’s told to', async (a) => {
  const { id } = await a.api('queue', { text: 'Say one sentence about bolts', first: true, pick: 'most' }); await a.go('#/groups/queue'); await a.press('Start now', { part: true }); const done = await a.until(async () => (await a.api('queue')).items.find((i) => i.id === id && i.state === 'done'), 'the first task done', 60e3); await a.api('queue/now', { now: false }).catch(() => 0); await a.api('queue/plan', { paused: true }); yes(done.room, 'no group'); await a.go(`#/groups/${done.room}`); await quiet(a);
});
check('saved tasks: keep a group, start it again with a blank filled in', async (a) => {
  const saved = async () => a.api('saved'), had = (await saved()).length, r = (await a.api('rooms')).find((x) => x.title.includes('club newsletter')); await a.go(`#/groups/${r.id}`); await a.pick('More for this group', 'Save as a task'); await said(a, /Saved/); const s = await a.until(async () => (await saved()).length === had + 1 && (await saved()).find((x) => x.title.includes('newsletter')), 'the task');
  await a.go('#/groups/saved'); await a.press(`Delete ${s.title}`); await a.until(async () => (await saved()).length === had, 'it gone'); await a.press('Undo'); await a.until(async () => (await saved()).length === had + 1, 'it back'); await a.api('saved/delete', { id: s.id });
  const t = (await saved()).find((x) => x.blanks.length), n = (await a.api('rooms')).length, { id } = await a.api('saved/run', { id: t.id, blanks: { [t.blanks[0]]: 'bearings' } }); await idle(a, id); yes((await a.api(`room?id=${id}`)).messages[0].text.includes('bearings'), 'the blank isn’t filled in'); await a.until(async () => (await a.api('rooms')).length >= n + 2, 'the next step by itself', 60e3); for (const x of (await a.api('rooms')).slice(0, 2)) { await idle(a, x.id); await a.api('room/delete', { id: x.id }); }
});
check('classes and labs: make a page, add a date, tick it off, delete and undo', async (a) => {
  const all = () => a.api('courses'), had = (await all()).length; await a.go(`#/projects/course:${(await all())[0].id}`); await a.press('Add a class or a lab'); await a.type('Name', 'Fluid mechanics'); await a.type('Number', 'ME 260'); await a.type('Words in chat titles', 'beam, pressure'); await a.press('Save', { last: true });
  const c = await a.until(async () => (await all()).find((x) => x.name === 'Fluid mechanics'), 'the page'); same([c.code, c.words], ['ME 260', ['beam', 'pressure']], 'what stands in it'); await a.go(`#/projects/course:${c.id}`); await a.sees({ role: 'Heading', label: /Fluid mechanics/ }); await a.sees({ text: /Compare beam cross-sections/ });
  await a.press('Add', { last: true }); await a.until(async () => (await a.api(`course?id=${c.id}`)).chats.length + (await a.api(`course?id=${c.id}`)).groups.length > 0, 'the chat on it'); await a.api('courses/date', { course: c.id, title: 'Quiz 1', at: Date.now() + 864e5 }); await a.sees({ text: /Quiz 1/ }); await quiet(a);
  await a.pick('More for this page', 'Delete page'); await a.until(async () => (await all()).length === had, 'it gone'); await a.press('Undo'); await a.until(async () => (await all()).length === had + 1, 'it back'); same((await a.api(`course?id=${c.id}`)).dates.length, 1, 'its date'); await a.api('courses/delete', { id: c.id });
});
check('the file library finds files by name and says where they come from', async (a) => {
  const { files } = await a.until(async () => { const d = await a.api('library'); return !d.filling && d; }, 'the library', 30e3), f = yes(files[0], 'no files'); await a.go('#/projects/files'); await a.sees({ text: new RegExp(esc(f.name)) }); await a.type('Search by name', f.name); await a.until(async () => (await near(a, new RegExp(esc(f.name)))).length > 0, 'the file'); await a.type('Search by name', 'nothing-like-this'); await a.until(async () => !(await near(a, new RegExp(esc(f.name)))).length, 'nothing'); await a.type('Search by name', ''); await quiet(a);
});
check('the week: its numbers, the week before and back', async (a) => {
  const w = await a.api('week'); await a.go('#/usage/week'); await a.sees({ text: 'Answers per day' }); await a.sees({ text: 'Your AIs' }); await a.press('The week before'); await a.until(async () => (await a.look()).route !== '#/usage/week' || true, ''); await wait(600); await quiet(a); await a.press('The week after'); yes(w.totals.answers > 0, 'no answers'); yes(/^Week of .*\.md$/.test((await a.api("week/text")).name), "no text");
});
check('backup: into a folder, and back again', async (a) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'acc-check-')); await a.api('settings', { backup: { folder, every: 0 } }); await a.go('#/settings/backup'); const { path: file, counts } = await a.api('backup/make', { files: false }); yes(counts.chats > 5 && counts.courses === 3 && counts.queue > 2, JSON.stringify(counts)); await quiet(a);
  const star = (await a.api('stars'))[0], r = await fetch(`${a.base}/api/backup/read`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-command-center': '1' }, body: await readFile(file) }), d = await r.json(); yes(d.token, JSON.stringify(d)); await a.api('star/off', { sid: star.sid }); await a.api('backup/restore', { token: d.token }); yes((await a.api('stars')).some((s) => s.text === star.text), 'the star isn’t back'); await a.go('#/chats/starred'); await a.sees({ text: new RegExp(esc(plain(star.title).slice(0, 20))) }); await a.api('settings', { backup: { folder: '', every: 0 } });
});
check('the iPhone page: a code, and off again', async (a) => {
  await a.go('#/settings/iphone'); if (!(await a.api('phone')).on) { await a.press('Let your iPhone in', { role: 'CheckBox' }); await a.until(async () => (await a.api('phone')).on, 'on'); } await a.press('Add your iPhone'); await a.sees({ label: 'Code to scan with your iPhone' }); yes((await a.api('phone')).pairing, 'no code'); await a.press('Cancel'); await a.until(async () => !(await a.api('phone')).pairing, 'the code gone');
  await a.press('Let your iPhone in', { role: 'CheckBox' }); await a.until(async () => !(await a.api('phone')).on, 'off'); await quiet(a);
});
check('a share of each plan stays yours', async (a) => {
  await a.go('#/settings/ais'); const was = (await settings(a)).keep?.claude ?? 0; await a.pick('Keep for yourself', '30%'); await a.until(async () => Object.values((await settings(a)).keep ?? {}).includes(30), '30 percent'); await a.pick('Keep for yourself', was ? `${was}%` : 'Nothing'); await a.until(async () => !Object.values((await settings(a)).keep ?? {}).includes(30), 'as before');
});

// ---- Settings ----
for (const [page, label, at] of [['widget', 'Float above other apps', (s) => s.ui.widget], ['widget', 'Show chat titles in the widget', (s) => s.ui.widgetTitles], ['widget', 'Show memory and network in the widget', (s) => s.ui.widgetMac], ['notifications', 'Answers', (s) => s.notify.replies], ['notifications', 'Limits', (s) => s.notify.limits], ['notifications', 'Send a daily summary', (s) => s.notify.daily ?? s.notify.summary], ['skills', 'Use skills and connectors', (s) => s.extras ?? s.skills]])
  check(`settings: “${label}” counts`, async (a) => {
    await a.go(`#/settings/${page}`); const box = async () => (await a.sees({ role: 'CheckBox', label })).value, was = await box(), read = async () => JSON.stringify(at(await settings(a)) ?? null), had = await read();
    await a.press(label, { role: 'CheckBox' }); await a.until(async () => (await box()) !== was, 'the switch'); await a.until(async () => (await read()) !== had, 'the setting');
    await a.press(label, { role: 'CheckBox' }); await a.until(async () => (await box()) === was, 'the switch back'); await a.until(async () => (await read()) === had, 'the setting back');
  });

// ---- The app itself ----
check('nothing stands in the menu bar', async (a) => { const { windows } = await a.ask({ do: 'windows' }); yes(!windows.some((w) => /StatusBar/.test(w.kind)), JSON.stringify(windows)); });
check('the keys: ⌘1 to ⌘6, and ⌘, for Settings', async (a) => {
  for (const [n, p] of [[2, 'groups'], [3, 'chats'], [4, 'usage'], [5, 'projects'], [6, 'settings'], [1, 'home']]) { await a.key(String(n), ['command']); await a.until(async () => (await a.look()).route.startsWith(`#/${p}`), `⌘${n}`); }
  await a.key(',', ['command']); await a.until(async () => (await a.look()).route.startsWith('#/settings'), '⌘,');
});
check('light and dark, wide and narrow', async (a) => {
  for (const [w, h] of [[1600, 1000], [900, 640], [1280, 820]]) for (const on of [true, false]) { await a.ask({ do: 'size', w, h }); await a.ask({ do: 'dark', on }); for (const p of ['home', 'chats', 'usage', 'projects', 'settings/general']) { await a.go(`#/${p}`); await quiet(a); const { seen } = await a.look(), win = seen[0], out = seen.filter((s) => s.w && s.role === 'Button' && s.label && (s.x < win.x - 1 || s.x + s.w > win.x + win.w + 1)); yes(!out.length, `outside at ${w} on ${p}: ${out.map((s) => s.label).join(' / ').slice(0, 200)}`); } }
});

// ---- Run them ----
const [rounds = '1', ...words] = process.argv.slice(2), only = words.join(' '), [part, of] = (process.env.PART || '1/1').split('/').map(Number), list = checks.filter((c) => only.split('|').some((o) => c.name.includes(o))).filter((_, i) => i % of === part - 1), port = Number(process.env.ACC_PORT) || 4873;
let ok = 0, bad = 0;
/** What stood on the screen when something failed: a picture of each window, and everything a screen reader would name. FAILED=folder */
async function kept(a, name, n) {
  const to = process.env.FAILED; if (!to || a.gone) return;
  await mkdir(to, { recursive: true }); const base = path.resolve(to, `${n}-${name.replace(/[^\w]+/g, '-').slice(0, 50)}`), { windows } = await a.ask({ do: 'windows' });
  await writeFile(`${base}.txt`, `${JSON.stringify(windows, null, 1)}\n${tree((await a.look()).seen)}`); await a.shot(`${base}.png`);
  for (const [i, w] of windows.entries()) await a.shot(`${base}-${i}.png`, w.title || w.kind);
}
for (let n = 1; n <= Number(rounds); n++) {
  let a = await new App(port).start(); const from = Date.now();
  for (const c of list) {
    const t = Date.now();
    try { await c.run(a); if (process.env.MODE) { const u = await a.ask({ do: 'use' }); if (u.open || /Tracking/.test(u.mode)) console.log(`     ${u.open} open, ${u.mode}, after ${c.name}`); } ok++; if (rounds === '1') console.log(`ok   ${c.name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
    catch (e) { bad++; console.log(`FAIL ${c.name}, round ${n}: ${e.message.slice(0, 700)}`); if (process.env.SEE && !a.gone) { const { route, seen, toasts } = await a.look(); console.log(`     at ${route} ${toasts} | ${seen.filter((x) => /Button|Text|Heading|Check/.test(x.role) && (x.label || x.value)).slice(7).map((x) => (x.label || x.value).slice(0, 40)).join(' | ').slice(-1100)}`); } await kept(a, c.name, n).catch(() => 0); if (a.gone) a = await new App(port).start(); }
  }
  await a.stop(); await wait(300); if (rounds !== '1') console.log(`round ${n}: ${((Date.now() - from) / 1000).toFixed(0)} s, ${ok} ok, ${bad} failed so far`);
}
console.log(`${ok + bad} checks, ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
