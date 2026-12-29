// What came with version 2, used through the app's own pages in a real browser: files, handing over, side by side, scheduled work, the summary,
// keeping answers, notifications, the quick question, the forecast, and everything that's being worked on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { app, held, until } from './helper.mjs';

const a = await app(), { q } = await import('../server/db.mjs'), { startBackground } = await import('../server/index.mjs'), { forgetDuet } = await import('../server/duet.mjs');
after(forgetDuet); startBackground();
await until(async () => Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1));
const open = await browser(a.port), fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
const all = async () => (await a.get('chats?limit=200')).chats, chat = async (title) => (await all()).find((c) => c.title === title), at = (c) => `#/chats/${encodeURIComponent(c.id)}`;
const asked = (n, id) => a.calls().slice(n).filter((c) => c.prompt && c.prompt !== 'archive' && !c.prompt.startsWith('{"type":"control_request"') && (!id || c.id === id));
const started = async (p, tab = 'groups') => (await p.until(async () => new RegExp(`^#/${tab}/([^/?]{20,})$`).exec(await p.run(() => location.hash)), `Nothing opened in ${tab}`))[1];
/** Files, given to the page as if you had chosen, dropped or pasted them. how: 'pick', 'drop' or 'paste' */
const give = (p, how, ...files) => p.run((how, files) => {
  const d = new DataTransfer(), box = document.querySelector('.composer'); for (const [name, type, body] of files) d.items.add(new File([type.startsWith('image') ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : body], name, { type }));
  if (how === 'pick') { const i = box.querySelector('input[type=file]'); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); } else if (how === 'paste') box.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  else for (const t of ['dragenter', 'dragover', 'drop']) document.querySelector('.scroller').dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true }));
}, how, files);
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', PLAN = ['wiring plan.png', 'image/png', DOT], CSV = ['readings.csv', 'text/csv', 'a,b\n1,2'];
/** Chrome writes down each answer that says no. The page has shown them, so they aren't errors here. */
const refused = (p) => { for (let i; (i = p.errors.findIndex((e) => e.includes('status of 400'))) >= 0;) p.errors.splice(i, 1); };
const tray = (p) => p.run(() => [...document.querySelectorAll('.tray li b')].map((e) => e.innerText));
/** The page as it looks in the Mac app. What it asks the app for is kept in window.asks. */
const inApp = async (page, size) => {
  const p = await open('', size); await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.asks = []; window.answers = { setQuick: true, getQuick: { key: 'Alt+Shift+Space', works: true }, testNotice: null, saveFile: 'Saved.md', getLogin: true }; window.desktop = new Proxy({ platform: 'darwin' }, { get: (t, k) => k in t ? t[k] : (...x) => { window.asks.push([k, ...x.filter((v) => typeof v !== 'function')]); if (typeof x[0] === 'function') window['on_' + k] = x[0]; return Promise.resolve(window.answers[k]); } });` });
  await p.send('Page.navigate', { url: 'about:blank' }); await p.until(async () => (await p.run(() => location.href)) === 'about:blank'); await p.send('Page.navigate', { url: `http://localhost:${a.port}/${page}` }); return p;
};
const asks = (p, k) => p.run((k) => window.asks.filter(([x]) => x === k), k);

test('files: chosen, dropped or pasted, taken away again, and sent to the AI with a picture you can open', NEEDS, async () => {
  const c = await chat('Tests for the CSV importer'), p = await open(at(c)), n = a.calls().length; await p.see(c.title, '.thread-head');
  await give(p, 'pick', CSV); await p.until(async () => (await tray(p)).length === 1); await give(p, 'drop', PLAN); await give(p, 'paste', ['notes.txt', 'text/plain', 'Two pumps']); await p.until(async () => (await tray(p)).join() === 'readings.csv,wiring plan.png,notes.txt');
  await p.until(() => p.run(() => !document.querySelector('.tray small'))); assert.notEqual(await p.run(() => document.querySelector('.composer').dataset.over), 'true');
  // They're still there after you were on another page.
  await p.go('#/usage'); await p.see('Usage', 'h1'); await p.go(at(c)); await p.until(async () => (await tray(p)).length === 3); await p.click('Remove notes.txt'); await p.until(async () => (await tray(p)).length === 2);
  await p.type('Message Claude', 'What do these say?'); await p.key('Enter'); await p.until(async () => (await tray(p)).length === 0); await p.see('What do these say?', '.msg[data-you="true"] .bubble'); await p.see('readings.csv', '.attached');
  const { prompt } = await until(async () => asked(n, 'claude').at(-1)); assert.match(prompt, /attachments\/[0-9a-f]{8}\/readings\.csv/); assert.match(prompt, /wiring plan\.png/); assert.ok(!prompt.includes('notes.txt'));
  await until(async () => (await a.get(`chat?id=${encodeURIComponent(c.id)}`)).messages.at(-1).role === 'assistant');
  assert.equal(await p.run(() => [...document.querySelectorAll('.bubble')].some((b) => /Attached files|attachments\//.test(b.innerText))), false, 'nobody has to read a path'); assert.equal((await chat(c.title)).lastText.includes('attachments/'), false);
  await p.until(() => p.run(() => document.querySelector('.shot img')?.naturalWidth === 1)); await p.click('Open wiring plan.png'); await p.see('wiring plan.png', 'dialog h2');
  assert.notEqual(await p.run(() => getComputedStyle(document.querySelector('dialog h2')).color), 'rgb(255, 255, 255)', 'the title can be read'); await p.key('Escape'); await p.gone('wiring plan.png', 'body'); await fine(p);
});

test('files: a picture you opened stays open while the answer comes in', NEEDS, async () => {
  const c = await chat('Turn the minutes into tasks'), p = await open(at(c)); await p.see(c.title, '.thread-head'); await give(p, 'pick', PLAN); await p.until(async () => (await tray(p)).length === 1 && !(await p.run(() => !!document.querySelector('.tray small'))));
  await held(async () => { await p.type('Message Claude', 'And this?'); await p.key('Enter'); await p.click('Open wiring plan.png'); await p.see('wiring plan.png', 'dialog h2'); });
  await until(async () => (await a.get(`chat?id=${encodeURIComponent(c.id)}`)).turns.length === 0); await p.until(() => p.run(() => document.querySelector('.messages .msg:last-of-type')?.dataset.you !== 'true')); await p.see('wiring plan.png', 'dialog h2'); await p.key('Escape'); await p.until(() => p.run(() => !document.querySelector('dialog'))); await fine(p);
});

test('files: what can’t be added says why, and nothing is lost when a message doesn’t go out', NEEDS, async () => {
  const p = await open('#/groups/new?with=claude'); await p.see('New chat with Claude', 'h1');
  await p.run(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/attach') && !window.ok ? Promise.resolve(new Response(JSON.stringify({ error: 'The disk is full.' }), { status: 400, headers: { 'content-type': 'application/json' } })) : String(u).endsWith('/api/rooms') && o?.method === 'POST' && !window.sent ? Promise.resolve(new Response(JSON.stringify({ error: 'Not now.' }), { status: 400, headers: { 'content-type': 'application/json' } })) : real(u, o)); });
  await give(p, 'pick', CSV); await p.see('The disk is full.', '.tray'); await p.type('Message', 'Read it.'); await p.key('Enter'); await p.see('Remove the file that couldn’t be added first.'); await p.click('Remove readings.csv');
  await p.run(() => { window.ok = true; }); await give(p, 'pick', CSV); await p.until(async () => (await tray(p)).length === 1 && !(await p.run(() => !!document.querySelector('.tray small')))); await p.click('Send'); await p.see('Not now.'); assert.deepEqual(await tray(p), ['readings.csv']);
  assert.equal(await p.run(() => document.querySelector('.composer textarea').value), 'Read it.'); await p.run(() => { window.sent = true; }); await p.click('Send'); const id = await started(p); await a.idle(id); await p.see('readings.csv', '.attached'); assert.equal(await p.run(() => document.querySelectorAll('.msg[data-you="true"]').length), 1, 'your message is there once');
  await p.gone('attachments/'); await fine(p);
  const big = await open('#/home'); await big.see('Your turn'); await big.run(() => { const f = new File(['x'], 'film.mov'); Object.defineProperty(f, 'size', { value: 200 * 2 ** 20 }); const i = document.querySelector('.composer input[type=file]'); Object.defineProperty(i, 'files', { value: [f] }); i.dispatchEvent(new Event('change', { bubbles: true })); }); await big.see('Larger than 100 MB', '.tray'); await fine(big);
});

test('hand over: another AI goes on in a new chat, the faces stay right, and a group can take it too', NEEDS, async () => {
  const c = await chat('Unit tests for the filter'), p = await open(at(c)), n = a.calls().length; await p.click('Hand to another AI or a group'); await p.see('Hand this chat over', 'dialog');
  assert.deepEqual(await p.run(() => [...document.querySelectorAll('dialog [type=radio]')].map((r) => r.value)), ['claude', 'gemini', 'grok']); assert.equal(await p.run(() => document.querySelector('dialog [type=radio]:checked')?.value), 'gemini', 'the one with the most left');
  await p.click('Claude', 'dialog'); await p.see('Claude reads the whole chat', 'dialog'); await p.type('What should happen next?', 'Add two more cases.'); await p.click('Hand to Claude'); await p.until(async () => !decodeURIComponent(await p.run(() => location.hash)).endsWith(c.id)); const id = decodeURIComponent(await started(p, 'chats')); assert.notEqual(id, c.id);
  await p.see('Claude goes on from here', '.messages'); await p.see('Add two more cases.', '.messages'); const { prompt } = await until(async () => asked(n, 'claude')[0]); assert.ok(prompt.includes('ChatGPT')); assert.ok(prompt.includes('Add two more cases.'));
  await until(async () => (await a.get(`chat?id=${encodeURIComponent(id)}`)).messages.at(-1).role === 'assistant'); await p.until(() => p.run(() => { const f = [...document.querySelectorAll('.messages .avatar')].map((e) => e.dataset.ai || e.querySelector('[data-logo]')?.dataset.logo); return f[0] === 'chatgpt' && f.at(-1) === 'claude'; }), 'ChatGPT wrote before, Claude after');
  await p.click('See the original'); await p.until(async () => decodeURIComponent(await p.run(() => location.hash)).endsWith(c.id)); await p.click('Hand to another AI or a group'); await p.click('Ask a group instead'); await p.see(c.title, '.options'); await fine(p);
});

let beside;
test('side by side: one question, three answers next to each other, and you go on with one', NEEDS, async () => {
  const p = await open('#/groups/new'), n = a.calls().length; await p.click('Side by side'); await p.see('Nobody sees what the others wrote.'); await p.gone('Final answer by');
  await p.type('What should they work on?', 'Which sensor fits the pump?'); await held(async () => { await p.key('Enter'); beside = await started(p); await p.see(/side by side/i, '.thread-head'); await p.until(() => p.run(() => document.querySelectorAll('.beside').length === 3), 'three columns while they write'); });
  await a.idle(beside); await p.see('Go on with Gemini'); const tops = await p.run(() => [...document.querySelectorAll('.beside')].map((e) => Math.round(e.getBoundingClientRect().top))); assert.equal(new Set(tops).size, 1, 'they stand in one row');
  assert.deepEqual(asked(n).map((c) => c.id).sort(), ['claude', 'codex', 'agy'].map((x) => ({ claude: 'claude', codex: 'chatgpt', agy: 'gemini' })[x]).sort()); await p.type('Message the group', 'And the cheapest?'); await p.key('Enter'); await p.until(() => p.run(() => document.querySelectorAll('.round').length === 2)); await a.idle(beside);
  await p.until(() => p.run(() => document.querySelectorAll('.beside').length === 6)); await p.until(() => p.run(() => [...document.querySelectorAll('.beside')].filter((e) => /Go on with/.test(e.innerText)).length === 3), 'only under the newest answers');
  await p.click('Go on with ChatGPT'); await p.until(async () => !(await p.run(() => location.hash)).includes(beside)); const id = await started(p), r = await a.get(`room?id=${id}`); assert.deepEqual(r.seats.map((s) => s.provider), ['chatgpt']); assert.deepEqual(r.messages.map((m) => m.author), ['you', 'chatgpt', 'you', 'chatgpt']);
  await p.type('Message', 'Go on.'); await p.key('Enter'); await until(async () => (await a.get(`room?id=${id}`)).messages.length === 6); await a.idle(id); await fine(p);
  const s = await open(`#/groups/${beside}`, { width: 375, height: 760 }); await s.until(() => s.run(() => document.querySelectorAll('.beside').length === 6)); assert.equal(await s.run(() => new Set([...document.querySelectorAll('.beside')].map((e) => Math.round(e.getBoundingClientRect().left))).size), 1, 'one below the other in a narrow window'); assert.ok(await s.run(() => document.documentElement.scrollWidth <= innerWidth)); await fine(s);
});

test('scheduled work: planned, moved, paused, started and deleted', NEEDS, async () => {
  const p = await open('#/groups/scheduled'); await p.see('Let work start by itself'); await p.click('Schedule a task'); await p.see('Schedule a task', 'h1'); assert.equal(await p.run(() => document.querySelector('.options [role="radio"][aria-checked="true"][data-value="later"], .options .when') !== null), true);
  await p.choose('How often', 'On certain days'); const pressed = () => p.run(() => [...document.querySelectorAll('.weekdays [aria-pressed="true"]')].map((b) => b.getAttribute('aria-label')));
  for (const d of await pressed()) await p.click(d, '.weekdays'); await p.type('What should they work on?', 'Check the sensor log.'); await p.key('Enter'); await p.see('Pick at least one day.'); await p.click('Thursday', '.weekdays'); await p.click('Monday', '.weekdays'); assert.deepEqual(await pressed(), ['Monday', 'Thursday']);
  await p.run(() => { const t = document.querySelector('input[type=time]'); t.value = '08:05'; t.dispatchEvent(new Event('change', { bubbles: true })); }); await p.type('What should they work on?', ' List the gaps.'); await p.key('Enter');
  await p.until(async () => (await p.run(() => location.hash)) === '#/groups/scheduled'); await p.see('Every Monday and Thursday at 8:05 AM, Claude, ChatGPT and Gemini', '.task'); await p.see(/Next (today|tomorrow|on Monday|on Thursday) at 8:05 AM/, '.task'); await p.see('1 scheduled task', 'aside');
  const [t] = await a.get('schedule'); assert.deepEqual([t.days, t.time, t.text], [[1, 4], '08:05', 'Check the sensor log. List the gaps.']); assert.equal((await a.get('rooms')).some((r) => r.title.startsWith('Check the sensor log')), false, 'nothing has started yet');
  await p.click('Pause', '.task'); await p.see('Paused', '.task'); await p.gone('scheduled task', 'aside'); await p.click('Resume', '.task'); await p.see(/Next /, '.task');
  await p.click('Change time'); await p.choose('How often', 'Every day'); await p.click('Save time'); await p.see('Every day at 8:05 AM', '.task');
  await p.click('Change time'); await p.choose('How often', 'Once'); await p.run(() => { const d = document.querySelector('dialog input[type=date]'); d.value = '2020-01-01'; d.dispatchEvent(new Event('change', { bubbles: true })); }); await p.click('Save time'); await p.see('That time has already passed.', 'dialog'); await p.click('Cancel', 'dialog');
  await p.click('Start now', '.task'); const id = await started(p); await a.idle(id); await p.go('#/groups/scheduled'); await p.click('See the last result'); assert.equal(await started(p), id); await p.go('#/groups/scheduled');
  q('UPDATE schedule SET missed_at = ? WHERE id = ?').run(Date.now() - 5 * 3600_000, t.id); await p.run(() => location.reload()); await p.see('because this Mac was asleep or off.', '.task');
  await p.click('Delete', '.task'); await p.see('Delete this scheduled task?', 'dialog'); await p.until(async () => (await p.run(() => document.activeElement.innerText)) === 'Keep task', 'the safe answer comes first'); await p.click('Delete task'); await p.see('Let work start by itself'); assert.deepEqual(await a.get('schedule'), []); await a.get(`room?id=${id}`); refused(p); await fine(p);
});

test('since yesterday: what waits, what is done and what comes next, one click from Home', NEEDS, async () => {
  const tomorrow = new Date(Date.now() + 20 * 3600_000), two = (n) => String(n).padStart(2, '0'); await a.post('schedule', { seats: [{ provider: 'claude' }], lead: 'claude', places: [], text: 'Plan the week.', when: { date: `${tomorrow.getFullYear()}-${two(tomorrow.getMonth() + 1)}-${two(tomorrow.getDate())}`, time: `${two(tomorrow.getHours())}:${two(tomorrow.getMinutes())}` } });
  const p = await open('#/home'); await p.see('Grok', '.cluster'); await p.see('Tokens per day'); await p.see('Your turn'); await p.click('Since yesterday'); await p.see('Since yesterday', 'h1'); const d = await a.get('today'); for (const x of ['Waits for you', 'Groups', 'Coming up', 'Your plans', 'Plan the week.', d.waiting[0].title]) await p.see(x, 'main');
  await p.see(new RegExp(`${d.waiting.length} chats? waits? for you`), '.page-head'); await p.click(d.waiting[0].title, 'main'); await p.see(d.waiting[0].title, '.thread-head'); await p.run(() => history.back()); await p.see('Coming up', 'main'); await p.click('Home', '.page-head'); await p.see('Your turn', 'main');
  for (const t of await a.get('schedule')) await a.post('schedule/delete', { id: t.id }); await fine(p);
});

test('an answer can be copied, saved as a file, or become an issue on GitHub', NEEDS, async () => {
  const p = await open(`#/groups/${beside}`); await p.until(() => p.run(() => document.querySelectorAll('.beside').length === 6)); await p.run(() => { window.names = []; HTMLAnchorElement.prototype.click = function click() { window.names.push(this.download); }; });
  await p.click('Copy', '.beside'); await p.see('Answer copied.'); await p.click('Save as file', '.beside'); await p.until(async () => (await p.run(() => window.names))[0]?.endsWith('.md')); await p.see('is in your downloads.');
  await p.click('Create issue', '.beside'); await p.see('Create a GitHub issue', 'dialog'); await p.click(/^Create issue$/, 'dialog footer'); await p.see('Pick a repository.', 'dialog'); await p.choose('Repository', 'sample/notes'); await p.click(/^Create issue$/, 'dialog footer'); await p.see('may read here, but not write issues', 'dialog');
  await p.choose('Repository', 'sample/sensor-logger'); await p.click(/^Create issue$/, 'dialog footer'); await p.see('Issue 15 is in sample/sensor-logger.'); await p.until(() => p.run(() => !document.querySelector('dialog[open]'))); refused(p); await fine(p);
  const m = await inApp(`#/groups/${beside}`); await m.click('Save as file', '.beside'); await m.see('Saved as “Saved.md”.'); const [[, name, text]] = await asks(m, 'saveFile'); assert.match(name, /\.md$/); assert.ok(text.length > 20); await fine(m);
});

test('notifications: what comes, when it stays quiet, and a test that says what is wrong', NEEDS, async () => {
  const p = await inApp('#/settings/notifications'), now = async () => (await a.get('state')).settings.notify; const on = (k) => p.run((k) => document.querySelector(`[role="switch"][aria-label="${k}"]`)?.getAttribute('aria-checked'), k); await p.click('Failed builds', 'main'); await until(async () => (await now()).github === false); await p.until(async () => (await on('Failed builds')) === 'false'); await p.click('Failed builds', 'main'); await until(async () => (await now()).github === true);
  await p.click('Send a test'); await p.see('Sent. If you don’t see it'); await p.run(() => { window.answers.testNotice = 'not allowed'; }); await p.click('Send a test'); await p.see('macOS didn’t show it (not allowed)');
  await p.click('Add a quiet time'); await p.click('Save quiet time'); await p.see('Pick at least one day.'); await p.click('Tuesday', '.weekdays'); await p.run(() => { const [f, t] = document.querySelectorAll('.quiet-edit input[type=time]'); for (const [e, v] of [[f, '18:00'], [t, '21:30']]) { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); } });
  await p.click('Save quiet time'); await p.see('Tuesday, 6:00 PM to 9:30 PM'); assert.deepEqual((await now()).quiet, [{ days: [2], from: '18:00', to: '21:30' }]); await p.click('Change', 'main'); await p.click('Wednesday', '.weekdays'); await p.click('Save quiet time'); await p.see('Tuesday and Wednesday, 6:00 PM to 9:30 PM'); await p.click('Remove Tuesday'); await until(async () => !(await now()).quiet.length);
  await p.click('Send a daily summary'); await until(async () => (await now()).daily === '08:30'); await p.see('Time'); await p.click('Send a daily summary'); await until(async () => (await now()).daily === ''); await p.click('Show notifications'); await p.gone('Tell me about'); await p.click('Show notifications'); await p.see('Tell me about'); await fine(p);
});

test('the keys for a quick question: another app may have them, and you can turn them off', NEEDS, async () => {
  const p = await inApp('#/settings/general'); await p.see('Quick question'); await p.run(() => { window.answers.setQuick = false; }); await p.choose('Keys for a quick question', '⌥Space'); await p.see('Another app already uses ⌥Space.'); assert.equal((await a.get('state')).settings.ui.quick, 'Alt+Shift+Space');
  await p.run(() => { window.answers.setQuick = true; }); await p.choose('Keys for a quick question', 'Off'); await until(async () => (await a.get('state')).settings.ui.quick === ''); await p.choose('Keys for a quick question', '⌥⇧Space'); await until(async () => (await a.get('state')).settings.ui.quick === 'Alt+Shift+Space'); await fine(p);
});

test('a quick question: asked and answered in the small window, for one AI or the group', NEEDS, async () => {
  const p = await inApp('quick.html', { width: 640, height: 200 }), n = a.calls().length, size = async () => (await asks(p, 'quickSize')).at(-1)?.[1]; await p.see('Claude'); const low = await p.until(size); assert.ok(low > 80 && low < 190, `${low} px high at first`);
  await p.click('ChatGPT'); await p.type('Message ChatGPT', 'How do I flush a file?'); await p.key('Enter'); await p.see('New question'); await until(async () => asked(n, 'chatgpt').length === 1); await p.until(() => p.run(() => document.querySelector('.quick-answer')?.getAttribute('aria-busy') === 'false' && document.querySelector('.quick-answer').innerText.length > 60)); assert.ok((await size()) > low, 'the window grows with the answer');
  await p.click('Open chat'); const [[, to]] = await asks(p, 'openMain'), r = await a.get(`room?id=${to.split('/').at(-1)}`); assert.deepEqual([r.seats.length, r.messages[0].text], [1, 'How do I flush a file?']); assert.ok((await asks(p, 'quickClose')).length);
  await p.type('Message ChatGPT', 'And with FatFs?'); await p.key('Enter'); await until(async () => (await a.get(`room?id=${r.id}`)).messages.length === 4); await a.idle(r.id); await p.click('New question'); await p.gone('New question');
  await p.key('5', { meta: true }); await p.type('Message the group', 'Pick a colour.'); await p.key('Enter'); await p.see('final answer'); const g = (await a.get('rooms'))[0]; assert.equal(g.seats.length, 3); assert.equal((await a.get('state')).setup.seats.length, 3); await p.key('Escape'); await p.until(async () => (await asks(p, 'quickClose')).length >= 2); await fine(p);
});

test('the forecast: Home, Usage and the widget say when a limit runs out, and who has room', NEEDS, async () => {
  const last = await until(async () => q("SELECT * FROM readings WHERE provider = 'claude' AND key = 'five_hour' ORDER BY at DESC LIMIT 1").get()); q('INSERT OR REPLACE INTO readings (provider, key, at, used, resets_at) VALUES (?, ?, ?, ?, ?)').run('claude', 'five_hour', last.at - 50 * 60_000, 2, last.resets_at);
  await until(async () => (await a.get('live')).limits.claude.short.runsOutAt); const [p, u] = await Promise.all([open('#/home'), open('#/usage')]); await p.see(/At this pace Claude’s 5-hour limit runs out (tomorrow )?around \d+:\d0 [AP]M\. (ChatGPT|Gemini|Grok) has the most left, \d+%\./, '.page-head, header'); await u.see(/At this pace it runs out/, '.limits'); await fine(p); await fine(u);
});

test('everything that is being worked on stands in the list of chats, with what it is doing', NEEDS, async () => {
  const c = await chat('Turn the minutes into tasks'), p = await open('#/chats');
  await held(async () => { await a.post('chat/say', { id: c.id, text: 'Go on, please.' }); const { id } = await a.post('rooms', { seats: [{ provider: 'gemini' }, { provider: 'claude' }], lead: 'claude', places: [], text: 'Pick a colour.' }); await p.see(c.title, '.at-work-now'); await p.see('Pick a colour.', '.at-work-now'); await p.see('Group', '.at-work-now');
    // It stands there once, and it's marked while it's open.
    const at = () => p.run((title) => [...document.querySelectorAll('aside .row')].filter((e) => e.innerText.includes(title)).map((e) => [!!e.closest('.at-work-now'), e.getAttribute('aria-current')]), c.title);
    assert.deepEqual(await at(), [[true, null]]); await p.click(c.title, '.at-work-now'); await p.see(c.title, '.thread-head'); assert.deepEqual(await at(), [[true, 'true']]);
    await p.click(/^Pick a colour/, '.at-work-now'); assert.equal(await started(p), id); });
  await until(async () => (await a.get('rooms')).every((r) => r.status !== 'running')); await fine(p);
});

test('none of the new pages is wider than its window, light or dark', NEEDS, async () => {
  await a.post('schedule', { seats: ['claude', 'chatgpt', 'gemini'].map((provider) => ({ provider })), lead: 'claude', places: [], text: 'Go through the open pull requests and say which one to merge first.', when: { days: [1, 2, 4], time: '18:20' } });
  const pages = ['home/today', 'groups/scheduled', 'groups/new?later=1&mode=compare', `groups/${beside}`, 'settings/notifications', 'settings/general', 'settings/skills', at(await chat('Tests for the CSV importer')).slice(2)];
  await Promise.all([[375, true], [900, false], [1024, true], [1280, false]].map(async ([width, dark]) => {
    const p = await open('#/home', { width, height: 800, dark }); await p.see('Your turn');
    for (const h of pages) { await p.go(`#/${h}`); await p.until(async () => (await p.text('main')).length > 40 && !(await p.run(() => !!document.querySelector('main .skeleton, main .ghost'))), `${h} never filled`); const out = await p.run(() => [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.panes, .segments, .scroll, pre, .sr, [data-block]'); }).map((e) => e.outerHTML.slice(0, 90)).slice(0, 3)); assert.deepEqual(out, [], `${h} at ${width}`); const bar = await p.run(() => { const e = document.querySelector('.panes'); return e && innerWidth > 830 ? e.scrollWidth - e.clientWidth : 0; }); assert.ok(bar <= 0, `the tabs of Settings fit at ${width}`); }
    await fine(p);
  }));
});
