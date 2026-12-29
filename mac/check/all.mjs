// Uses the whole app the way a person does, out of sight and with sample data, and compares what it shows with what the engine knows.
//   node all.mjs [rounds] [words of a check] … every round starts the app anew. The last line counts what passed.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { App, wait } from './app.mjs';

const checks = [];
const check = (name, run) => checks.push({ name, run });
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a).slice(0, 300)} instead of ${JSON.stringify(b).slice(0, 300)}`); };
const yes = (v, what) => { if (!v) throw new Error(what); return v; };
const plain = (s) => String(s).replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const starts = (s) => new RegExp(`^${esc(s)}`);
const chats = async (a, q = '') => (await a.api(`chats?limit=300${q}`)).chats;
const chat = async (a, words) => yes((await chats(a)).find((c) => c.title.includes(words)), `no chat “${words}”`);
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
for (const [to, head] of [['home', /new repl|All quiet|working|Nothing|caught up/i], ['chats', 'Chats'], ['groups', 'Groups'], ['groups/new', 'New group'], ['groups/scheduled', 'Scheduled'], ['usage', 'Usage'], ['usage/claude', /Claude/], ['usage/chatgpt', /ChatGPT/], ['usage/gemini', /Google AI|Gemini/], ['usage/grok', /Grok/], ['usage/mac', /Mac|Memory/], ['projects', 'Projects'], ['settings/general', 'General'], ['settings/widget', 'Widget'], ['settings/notifications', 'Notifications'], ['settings/ais', 'AIs'], ['settings/skills', 'Skills and connectors'], ['settings/sync', 'Sync'], ['settings/github', 'GitHub'], ['settings/cloudflare', 'Cloudflare'], ['settings/updates', 'Updates']])
  check(`page ${to}`, async (a) => { await a.go(`#/${to}`); await a.sees({ role: 'Heading', label: head }); await quiet(a); });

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
    const { seen } = await a.look(); const wrong = others.find((o) => seen.some((s) => s.role === 'Button' && s.label.startsWith(`${plain(o.title)}, `))); yes(!wrong, `“${wrong?.title}” isn’t from ${name}`);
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
  await a.go('#/chats'); await a.pick('Arrange chats', 'By repo'); const one = await chat(a, 'One file for each week'), text = `And for the holidays, ${Date.now() % 1e5}`; await a.go(`#/chats/${encodeURIComponent(one.id)}`); await a.type('Message ChatGPT', text); await open(a, 'Rename the calibration constants');
  await a.sees({ role: 'Button', label: new RegExp(`One file for each week.*Draft: ${esc(text)}`) }); await a.go(`#/chats/${encodeURIComponent(one.id)}`); await a.sees({ role: 'TextArea', value: text }); await a.misses({ role: 'Button', label: /Draft: / });
  await a.type('Message ChatGPT', ''); await open(a, 'Rename the calibration constants'); await a.misses({ role: 'Button', label: /Draft: / });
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
  await a.until(async () => (await chats(a)).length + (await a.api('rooms')).length > n, 'the new chat', 20e3); await a.sees({ role: 'StaticText', value: 'How long is one Mars day?' }); await a.key('escape', [], 'Floating');
});
check('widget: there while you’re in another app, gone here and when it’s off', async (a) => {
  const there = async () => (await a.ask({ do: 'windows' })).windows.some((w) => /widget/.test(w.title)); await a.api('settings', { ui: { widget: true } }); await a.until(async () => !(await there()), 'the app without it').catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify((await a.ask({ do: 'windows' })).windows.map((w) => `${w.kind} ${w.title}`))}`); });
  await a.ask({ do: 'front', on: false }); await a.until(there, 'the widget'); await a.api('settings', { ui: { widget: false } }); await a.until(async () => !(await there()), 'no widget'); await a.api('settings', { ui: { widget: true } }); await a.until(there, 'the widget again'); await a.ask({ do: 'front', on: true }); await a.until(async () => !(await there()), 'the app in front again');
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
  await a.press(plain(one.title), { part: true, role: 'Button', nth: 0 }); await wait(300); same((await a.all({ role: 'Heading', label: new RegExp(esc(one.title)) })).length, 1, 'how often it is there'); await a.press('Close this side', { nth: 1 }); await quiet(a);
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
  await a.until(async () => (await chats(a)).length + (await a.api('rooms')).length > n, 'the new chat', 20e3); await a.sees({ role: 'StaticText', value: 'How far is the Moon?' }); await a.key('escape', [], 'Floating');
});
check('new: quiet during calendar events', async (a) => {
  await a.go('#/settings/notifications'); await a.press('Quiet during calendar events'); await a.sees({ text: /Church|School/ }); await quiet(a); await a.press('Quiet during calendar events'); await a.misses({ role: 'CheckBox', label: 'Church' });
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
const [rounds = '1', ...words] = process.argv.slice(2), only = words.join(' '), list = checks.filter((c) => only.split('|').some((o) => c.name.includes(o))), port = Number(process.env.ACC_PORT) || 4873;
let ok = 0, bad = 0;
for (let n = 1; n <= Number(rounds); n++) {
  let a = await new App(port).start(); const from = Date.now();
  for (const c of list) {
    const t = Date.now();
    try { await c.run(a); if (process.env.MODE) { const u = await a.ask({ do: 'use' }); if (u.open || /Tracking/.test(u.mode)) console.log(`     ${u.open} open, ${u.mode}, after ${c.name}`); } ok++; if (rounds === '1') console.log(`ok   ${c.name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
    catch (e) { bad++; console.log(`FAIL ${c.name}, round ${n}: ${e.message.slice(0, 700)}`); if (process.env.SEE && !a.gone) { const { route, seen, toasts } = await a.look(); console.log(`     at ${route} ${toasts} | ${seen.filter((x) => /Button|Text|Heading|Check/.test(x.role) && (x.label || x.value)).slice(7).map((x) => (x.label || x.value).slice(0, 40)).join(' | ').slice(-1100)}`); } if (a.gone) a = await new App(port).start(); }
  }
  await a.stop(); await wait(300); if (rounds !== '1') console.log(`round ${n}: ${((Date.now() - from) / 1000).toFixed(0)} s, ${ok} ok, ${bad} failed so far`);
}
console.log(`${ok + bad} checks, ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
