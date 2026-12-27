// Split screen, used through the app's own pages in a real browser: two chats or groups next to each other, both in use at the same time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { WORK, app, held, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
startBackground();
const all = async () => (await a.get('chats?limit=200')).chats;
await until(async () => (await all()).length >= 20 && Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1));
const open = await browser(a.port);

const enc = encodeURIComponent, chat = async (title) => (await all()).find((c) => c.title === title), at = (c, beside) => `#/chats/${enc(c.id)}${beside ? `?beside=${enc(`chats/${beside.id}`)}` : ''}`;
const fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
/** What stands where: the titles of the sides, which one is in use, how wide they are, and what the list marks. */
const sides = (p) => p.run(() => {
  const s = [...document.querySelectorAll('.sides > .detail')], title = (e) => e.querySelector('.thread-title b, .pick h2')?.innerText || null;
  return { titles: s.map(title), on: s.findIndex((e) => e.dataset.on === 'true'), wide: s.map((e) => Math.round(e.getBoundingClientRect().width)), current: document.querySelector('aside .row[aria-current="true"] b')?.innerText, beside: document.querySelector('aside .row[data-beside="true"] b')?.innerText, list: !!document.querySelector('aside.list')?.getClientRects().length };
});
const shows = (p, ...titles) => p.until(async () => JSON.stringify((await sides(p)).titles) === JSON.stringify(titles), `The sides never showed ${titles.join(' and ')}`);
const LEFT = '.sides > .detail:first-child', RIGHT = '.sides > .detail:last-child';
const talk = (p, side) => p.run((side) => [...document.querySelectorAll(`${side} .msg`)].map((m) => { const b = m.querySelector('.bubble'); return { you: m.dataset.you === 'true', typing: b?.dataset.typing === 'true', text: b?.innerText.trim() || '' }; }), side);
const answered = (p, side, text) => p.until(async () => { const t = await talk(p, side), i = t.findLastIndex((x) => x.you && x.text === text); return i >= 0 && t[i + 1] && !t.at(-1).you && !t.at(-1).typing && t.at(-1).text; }, `No answer to “${text}”`);
const [CSV, RETRY, PHOTOS] = ['Tests for the CSV importer', 'Add retry to the sensor upload', 'Photo page for the club'];
/** Drags a chat of the list onto one half, as the mouse would. */
const drag = (p, title, half) => p.run((title, half) => {
  const row = [...document.querySelectorAll('aside .row')].find((r) => r.querySelector('b').innerText === title), box = document.querySelector('.sides'), r = box.getBoundingClientRect(), dataTransfer = new DataTransfer();
  const say = (el, type, x = 0) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: r.top + 200 }));
  say(row, 'dragstart'); const x = r.left + r.width * (half === 'left' ? 0.2 : 0.8); say(box, 'dragover', x);
  return new Promise((done) => { setTimeout(() => { const mark = document.querySelector('.drop')?.dataset.at; say(box, 'drop', x); done(mark); }, 60); });
}, title, half);

test('a second chat opens next to the first, and both answer at the same time', NEEDS, async () => {
  const p = await open(at(await chat(CSV))); await p.see(CSV, '.thread-head'); assert.equal((await sides(p)).titles.length, 1);
  await p.click('Split screen'); await shows(p, CSV, 'Pick a second chat'); assert.equal(await p.run(() => document.activeElement.type), 'search', 'you can type right away');
  await p.type('Search chats and groups', 'retry'); await p.until(async () => (await p.run(() => document.querySelector('.pick .row b')?.innerText)) === RETRY); await p.key('Enter'); await shows(p, CSV, RETRY);
  await p.until(async () => (await p.run(() => document.activeElement.getAttribute('aria-label'))) === 'Message ChatGPT', 'The new chat waits for your message');
  const s = await sides(p); assert.deepEqual([s.on, s.current, s.beside, s.list], [1, RETRY, CSV, true]); assert.ok(Math.abs(s.wide[0] - s.wide[1]) < 3 && s.wide[0] > 340, s.wide.join());
  await held(async () => {
    await p.type('Message ChatGPT', 'And with a longer pause?'); await p.key('Enter'); await p.type('Message Claude', 'Raise the error, please.'); await p.key('Enter');
    await p.until(async () => (await p.run(() => document.querySelectorAll('.sides .send.stop').length)) === 2, 'Both should be at work together');
  });
  await answered(p, RIGHT, 'And with a longer pause?'); await answered(p, LEFT, 'Raise the error, please.');
  assert.ok(!(await talk(p, LEFT)).some((m) => m.text.includes('longer pause')) && !(await talk(p, RIGHT)).some((m) => m.text.includes('Raise the error')), 'each message stays on its side');
  assert.equal(await p.run(() => [...document.querySelectorAll('.receipt')].map((e) => e.innerText).join()), 'Read,Read');
  for (const t of [CSV, RETRY]) await until(async () => (await chat(t)).unread === false); // both are in front of you, so both are read
  await fine(p);
});

test('while one side is still sending, the cursor stays where you write', NEEDS, async () => {
  const p = await open(at(await chat(CSV), await chat(RETRY))); await shows(p, CSV, RETRY);
  await p.run(() => { const real = window.fetch; window.fetch = async (...x) => { if (String(x[0]).includes('chat/say')) { window.sending = (window.sending || 0) + 1; await new Promise((go) => { (window.go ??= []).push(go); }); } return real(...x); }; });
  const where = () => p.run(() => document.activeElement.getAttribute('aria-label')), free = () => p.run(() => { window.go.shift()(); });
  await p.type('Message ChatGPT', 'First this one.'); await p.key('Enter'); await p.until(() => p.run(() => window.sending === 1));
  await p.type('Message Claude', 'And this one here.'); await free(); await p.until(async () => (await talk(p, RIGHT)).some((m) => m.you && m.text === 'First this one.'));
  await answered(p, RIGHT, 'First this one.'); assert.equal(await where(), 'Message Claude', 'the other side doesn’t take the cursor back');
  await p.key('Enter'); await p.until(() => p.run(() => window.sending === 2)); await free(); await answered(p, LEFT, 'And this one here.');
  await p.until(async () => (await where()) === 'Message Claude', 'After sending you can go on writing in the same box'); await fine(p);
});

test('it survives a reload, another page and going back', NEEDS, async () => {
  const [one, two] = [await chat(CSV), await chat(RETRY)], p = await open(at(one, two)); await shows(p, CSV, RETRY);
  await p.run(() => { window.old = true; location.reload(); }); await p.until(() => p.run(() => !window.old)); await shows(p, CSV, RETRY); await p.click('Usage', 'nav'); await p.see('Tokens per day'); await p.click(/^Chats/, 'nav'); await shows(p, CSV, RETRY);
  await p.click('Close this side', RIGHT); await shows(p, CSV); await p.run(() => history.back()); await shows(p, CSV, RETRY); await fine(p);
});

test('a chat you click in the list opens on the side you used last, and never twice', NEEDS, async () => {
  const p = await open(at(await chat(CSV), await chat(RETRY))); await shows(p, CSV, RETRY); await p.choose('Arrange chats', 'Newest'); await p.see(PHOTOS, 'aside');
  await p.click('Message ChatGPT'); await p.until(async () => (await sides(p)).on === 1); await p.click(PHOTOS, 'aside'); await shows(p, CSV, PHOTOS);
  await p.click('Message Claude'); await p.until(async () => (await sides(p)).on === 0); await p.click(RETRY, 'aside'); await shows(p, RETRY, PHOTOS); assert.deepEqual([(await sides(p)).current, (await sides(p)).beside], [RETRY, PHOTOS]);
  await p.click(PHOTOS, 'aside'); await p.until(async () => (await sides(p)).on === 1, 'You go to the side that has it'); assert.deepEqual((await sides(p)).titles, [RETRY, PHOTOS]); await fine(p);
});

test('closing a side keeps the other one as it is, with what you were writing', NEEDS, async () => {
  const p = await open(at(await chat(CSV), await chat(RETRY))); await shows(p, CSV, RETRY); await p.type('Message ChatGPT', 'Half a sentence'); await p.run((r) => { document.querySelector(`${r} textarea`).mine = true; }, RIGHT);
  await p.click('Close this side', LEFT); await shows(p, RETRY); assert.deepEqual(await p.run(() => { const t = document.querySelector('.sides textarea'); return [t.value, t.mine]; }), ['Half a sentence', true], 'the same box, not a new one');
  await p.until(async () => p.run(() => document.querySelector('.sides').contains(document.activeElement))); assert.match(await p.run(() => location.hash), /^#\/chats\/[^?]+$/);
  // The same from the keyboard: it opens, and goes back to the chat you're in.
  await p.key('\\', { meta: true }); await shows(p, RETRY, 'Pick a second chat'); await p.key('\\', { meta: true }); await shows(p, RETRY);
  await p.click('Split screen'); await shows(p, RETRY, 'Pick a second chat'); await p.click('Split screen'); await shows(p, RETRY);
  await p.go('#/chats'); await p.gone('Message ChatGPT'); await p.key('\\', { meta: true }); await p.see('Open a chat first.'); await fine(p);
});

test('a group fits next to a chat, with its details, and works there', NEEDS, async () => {
  const { id } = await a.post('rooms', { seats: ['claude', 'gemini'].map((provider) => ({ provider, role: 'critic' })), rounds: 1, lead: 'claude', text: WORK }); await a.idle(id); const { title } = await a.get(`room?id=${id}`);
  const p = await open(at(await chat(RETRY))); await p.see(RETRY, '.thread-head'); await p.click('Split screen'); await p.until(async () => (await p.run(() => document.querySelectorAll('.pick .row').length)) > 5); await p.click(title.slice(0, 20), '.pick'); await shows(p, RETRY, title);
  await p.click('Group details', RIGHT); await p.see('Members', RIGHT); await p.until(() => p.run((r) => { const x = document.querySelector(`${r} .inspector`).getBoundingClientRect(), y = document.querySelector(r).getBoundingClientRect(); return x.left >= y.left - 1 && x.right <= y.right + 1; }, RIGHT), 'The details stay on their side'); await p.click('Close details');
  await p.type('Message the group', '@Gemini one more thing?'); await p.key('Enter'); await p.until(async () => (await talk(p, RIGHT)).some((m) => m.you && m.text.includes('one more thing'))); await a.idle(id); await p.until(async () => !(await talk(p, RIGHT)).at(-1).you);
  // Without the chat, the group is alone, and that's the Groups page.
  await p.click('Close this side', LEFT); await p.until(async () => (await p.run(() => location.hash)) === `#/groups/${id}`); await shows(p, title); await p.see('Groups', 'aside h1');
  // And from there a chat opens next to it.
  await p.click('Split screen'); await p.click(RETRY, '.pick'); await shows(p, title, RETRY); await fine(p);
});

test('you can drag a chat to a side, and two chats change places', NEEDS, async () => {
  const p = await open(at(await chat(CSV))); await p.see(CSV, '.thread-head'); await p.choose('Arrange chats', 'Newest'); await p.see(PHOTOS, 'aside');
  assert.equal(await drag(p, RETRY, 'right'), 'right'); await shows(p, CSV, RETRY); assert.equal((await sides(p)).on, 1);
  assert.equal(await drag(p, PHOTOS, 'left'), 'left'); await shows(p, PHOTOS, RETRY); await drag(p, PHOTOS, 'right'); await shows(p, RETRY, PHOTOS); await drag(p, RETRY, 'left'); await shows(p, RETRY, PHOTOS);
  await p.click('Close this side', RIGHT); await shows(p, RETRY); await drag(p, CSV, 'left'); await shows(p, CSV, RETRY); await p.gone('Open here'); await fine(p);
});

test('the divider moves with the mouse and the arrow keys, and stays where you put it', NEEDS, async () => {
  const p = await open(at(await chat(CSV), await chat(RETRY)), { width: 1500 }); await shows(p, CSV, RETRY); const [w] = (await sides(p)).wide;
  await p.run(() => document.querySelector('.divider').focus()); for (let i = 0; i < 4; i++) await p.key('ArrowRight'); const more = (await sides(p)).wide; assert.ok(more[0] > w + 50 && more[1] < w - 50, more.join());
  const mouse = (type, x, buttons = 1) => p.send('Input.dispatchMouseEvent', { type, x, y: 400, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 }), [from, end] = await p.run(() => { const d = document.querySelector('.divider').getBoundingClientRect(); return [d.left + d.width / 2, document.querySelector('.sides').getBoundingClientRect().left + 20]; });
  await mouse('mouseMoved', from, 0); await mouse('mousePressed', from); await mouse('mouseMoved', from - 100); await mouse('mouseMoved', end); await mouse('mouseReleased', end, 0); await mouse('mouseMoved', from + 200, 0);
  const least = (await sides(p)).wide; assert.ok(least[0] >= 339 && least[0] < 350, `no side gets too narrow: ${least.join()}`);
  await p.run(() => { window.old = true; location.reload(); }); await p.until(() => p.run(() => !window.old)); await shows(p, CSV, RETRY); await p.until(async () => Math.abs((await sides(p)).wide[0] - least[0]) < 3); await p.run(() => document.querySelector('.divider').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); await p.until(async () => { const [x, y] = (await sides(p)).wide; return Math.abs(x - y) < 3; }); await fine(p);
});

test('in a smaller window the list makes room, in a very small one you see one chat, and only that one counts as read', NEEDS, async () => {
  const one = await chat(CSV), two = (await all()).find((c) => c.unread && c.id !== one.id && c.provider !== one.provider), wide = (p) => p.run(() => document.scrollingElement.scrollWidth <= innerWidth);
  const small = await open(at(one, two), { width: 700 }); await small.see(CSV, '.thread-head'); assert.deepEqual((await sides(small)).titles, [CSV]); assert.ok(await wide(small)); assert.equal(await small.run(() => !!document.querySelector('[aria-label="Split screen"]')), false); await new Promise((r) => setTimeout(r, 700)); assert.equal((await all()).find((c) => c.id === two.id).unread, true, 'you can’t see it, so it’s still new'); await fine(small);
  for (const [width, dark, list] of [[860, true, false], [1000, false, false], [1100, true, true]]) {
    const p = await open(at(one, two), { width, dark }); await shows(p, CSV, two.title); const s = await sides(p); assert.equal(s.list, list, `${width}`); assert.ok(s.wide.every((x) => x >= 339), s.wide.join()); assert.ok(await wide(p));
    const out = await p.run(() => [...document.querySelectorAll('.sides > .detail')].flatMap((d) => { const r = d.getBoundingClientRect(); return [...d.querySelectorAll('button, a, textarea, select, .bubble')].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > r.right + 1 || e.getBoundingClientRect().left < r.left - 1)).map((e) => e.getAttribute('aria-label') || e.innerText.slice(0, 30)); })); assert.deepEqual(out, [], `${width}`); await fine(p);
  }
  await until(async () => (await all()).find((c) => c.id === two.id).unread === false);
});
