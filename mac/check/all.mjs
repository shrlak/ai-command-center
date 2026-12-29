// Uses the whole app the way a person does, out of sight and with sample data, and compares what it shows with what the engine knows.
//   node all.mjs [rounds] [words of a check] … every round starts the app anew. The last line counts what passed.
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
const [rounds = '1', ...words] = process.argv.slice(2), only = words.join(' '), list = checks.filter((c) => c.name.includes(only)), port = Number(process.env.ACC_PORT) || 4873;
let ok = 0, bad = 0;
for (let n = 1; n <= Number(rounds); n++) {
  let a = await new App(port).start(); const from = Date.now();
  for (const c of list) {
    const t = Date.now();
    try { await c.run(a); ok++; if (rounds === '1') console.log(`ok   ${c.name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
    catch (e) { bad++; console.log(`FAIL ${c.name}, round ${n}: ${e.message.slice(0, 700)}`); if (a.gone) a = await new App(port).start(); }
  }
  await a.stop(); await wait(300); if (rounds !== '1') console.log(`round ${n}: ${((Date.now() - from) / 1000).toFixed(0)} s, ${ok} ok, ${bad} failed so far`);
}
console.log(`${ok + bad} checks, ${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
