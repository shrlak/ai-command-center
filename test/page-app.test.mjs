// Home, Usage, the widget, Projects and Settings, used through the app's own pages in a real browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { app, put, until } from './helper.mjs';

process.env.ACC_PACE = '0.01'; // limits are asked for every second or two, not every few minutes
const a = await app();
const { startBackground } = await import('../server/index.mjs');
startBackground();
await until(async () => Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1 && p.limits.length));
const open = await browser(a.port);

const world = (w = {}) => put(process.env.ACC_FAKE_WORLD, w), fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
const labels = (p, at) => p.run((s) => [...document.querySelectorAll(s)].map((e) => e.getAttribute('aria-label') || e.innerText.replace(/\s+/g, ' ')), at);
const tight = async (p, at) => (await p.text(at)).replace(/\s/g, ''); // the digits of a number that rolls stand on their own
/** What sticks out of its list at the side. */
const cut = (p) => p.run(() => { const s = document.querySelector('aside'); if (!s?.getClientRects().length) return []; const end = s.getBoundingClientRect().left + s.clientWidth + 0.5; return [...s.querySelectorAll('button, input, select, h1')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > end).map((e) => e.getAttribute('aria-label') || e.innerText); });
const wide = (p) => p.run(() => document.documentElement.scrollWidth - innerWidth);

test('Home shows what’s new, what’s left on every plan, this Mac, your turn, what’s running, groups and projects', NEEDS, async () => {
  const p = await open('#/home'), n = (await a.get('chats?limit=200')).chats.filter((c) => c.unread).length; await p.see(`${['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'][n]} new repl`, 'h1');
  await p.until(async () => (await labels(p, 'main .dial')).length === 5); assert.deepEqual((await labels(p, 'main .dial')).slice(0, 4).map((x) => x.replace(', working now', '')), ['Claude: 64% left', 'ChatGPT: 88% left', 'Gemini: 91% left', 'Grok: 69% left']);
  for (const x of ['This Mac', 'Pressure', 'Memory', 'Download', 'Upload', 'Your turn', 'Working now', 'Tokens per day', 'Projects']) await p.see(x, 'main');
  await p.see('Fix the menu that closes too early', 'main'); assert.ok(!(await labels(p, 'main .model-button')).join().includes('Duet')); await p.click('ChatGPT: 88% left'); await p.see('ChatGPT Plus', 'h2'); await fine(p);
});

test('a limit that moves shows everywhere by itself: Usage, Home and the widget', NEEDS, async () => {
  const u = await open('#/usage/claude'), h = await open('#/home'), w = await open('widget.html', { width: 480, height: 760 }); await u.until(async () => (await tight(u, '.limits')).includes('64%')); await w.see('Claude 64% left', '.strip');
  world({ claude: { short: 71, week: 40 } });
  await Promise.all([u.until(async () => (await tight(u, '.limits')).includes('29%')), u.see('60% left', '.limits'), h.until(async () => (await labels(h, 'main .dial'))[0].startsWith('Claude: 29% left')), w.see('Claude 29% left', '.strip')]);
  world({ claude: { short: 92, week: 40 } }); await w.until(async () => (await w.run(() => document.querySelectorAll('.strip-item')[0].dataset.alert)) === 'low'); world(); await u.until(async () => (await tight(u, '.limits')).includes('64%'));
  await u.see('Price'); await u.see('Renews'); await u.click('All AIs'); for (const x of ['Claude Pro', 'ChatGPT Plus', 'Google AI Pro']) await u.see(x, 'h2'); await u.click('Show table'); await u.see('Show chart'); await u.click('30 days'); await u.see('in 30 days'); await fine(u); await fine(h); await fine(w);
});

test('memory and network speed of this computer move by themselves', NEEDS, async () => {
  const p = await open('#/usage/mac'); for (const x of ['Memory pressure', 'of 16 GB used', 'Apps', 'Compressed', 'Swap'.toLowerCase(), 'Network', 'Download', 'Upload']) await p.see(x, 'main');
  const now = async () => (await tight(p, 'main')).match(/[\d.]+[KM]?B\/s/g).join(), was = await now(); await p.until(async () => (await now()) !== was, 'The speed stands still'); await fine(p);
});

test('the widget is a tiny upright strip with a ring for every AI, and opens on a click', NEEDS, async () => {
  const p = await open('widget.html', { width: 480, height: 760 }); await p.see('Status:', '.strip'); await p.until(async () => (await p.run(() => document.querySelectorAll('.strip-small .strip-item').length)) === 5, 'Four AIs and the memory aren’t there');
  const s = await p.run(() => { const r = document.querySelector('.strip-small').getBoundingClientRect(); return { w: r.width, h: r.height, items: [...document.querySelectorAll('.strip-small .strip-item')].map((e) => [e.querySelectorAll('svg circle').length > 0, e.innerText.trim()]) }; });
  assert.ok(s.w <= 40 && s.h > s.w * 3, `${s.w} by ${s.h}`); assert.ok(s.items.every(([ring]) => ring)); assert.deepEqual(s.items.slice(0, 4).map(([, n]) => n.replace(/\s/g, '')), ['64', '88', '91', '69']);
  await p.click(/^Status/); await p.until(async () => (await p.run(() => document.querySelector('.strip').dataset.open)) === 'true'); await p.see('Fix the menu that closes too early', '.strip-card'); for (const x of ['Claude', 'ChatGPT', 'Gemini', 'Grok', 'This Mac', 'of 16 GB used', 'Download', 'Pressure']) await p.see(x, '.strip-card');
  await p.key('Escape'); await p.until(async () => (await p.run(() => document.querySelector('.strip').dataset.open)) !== 'true'); await p.gone('Fix the menu that closes too early', '.strip-small'); await fine(p);
});

test('repositories, folders and the AIs’ own projects are there, each with its chats and what GitHub and Cloudflare say', NEEDS, async () => {
  const p = await open('#/projects'); for (const x of ['Repositories', 'Folders', 'Claude', 'ChatGPT', 'Gemini']) await p.see(x, 'aside h2');
  await p.click('Robotics site', 'aside'); for (const x of ['Fix the menu that closes too early', 'Photo page for the club', '1 file changed', 'Failed', 'Live']) await p.see(x, '.detail'); await p.click('Thesis', 'aside'); await p.see('Outline for the methods chapter', '.detail');
  const dir = path.join(process.env.ACC_HOME, '..', 'projects', 'pump-stand'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'notes.md'), 'x\n');
  await p.click('Add project'); await p.click('Choose repository'); await p.click(/sensor-logger|notes|robotics/, 'dialog'); await p.type('Name (optional)', 'Pump stand'); await p.click('Add project', 'dialog'); await p.see('Pump stand', '.detail'); await p.see('Pump stand', 'aside');
  await p.click('Remove project'); await p.click(/^Remove/, 'dialog'); await p.gone('Pump stand', 'aside'); await fine(p);
});

test('very long names stay inside their cards on every page', NEEDS, async () => {
  const chat = (await a.get('chats?limit=60')).chats.find((c) => c.source === 'claude-code').id;
  const pages = ['home', 'home/today', 'groups/new', 'chats', `chats/${encodeURIComponent(chat)}`, 'usage', 'usage/chatgpt', 'usage/mac', 'projects', 'settings/ais', 'settings/skills', 'settings/sync', 'settings/github', 'settings/cloudflare', 'settings/updates'];
  await Promise.all([[1280, 820], [480, 760]].map(async ([width, height]) => {
    const p = await open('#/settings/general', { width, height });
    await p.run(() => { // every name the server sends gets 121 characters without a space, as a real export from ChatGPT had
      const KEYS = /^(name|title|folder|branch|account|label|repo|file|path|project|email|login|plan|detail|error|note|role|where)$/, AI = /^(claude|chatgpt|gemini|grok|duet)$/, real = window.fetch;
      const long = (v, k) => (Array.isArray(v) ? v.map((x) => long(x, k)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([x, y]) => [x, long(y, x)])) : typeof v === 'string' && v && KEYS.test(k) && !AI.test(v) && !/^https?:/.test(v) ? (v + '-export_of_the_whole_year'.repeat(6)).slice(0, 121) : v);
      window.fetch = async (u, o) => { const r = await real(u, o); if (o?.method === 'POST' || !r.ok) return r; return new Response(JSON.stringify(long(await r.json(), '')), { status: 200, headers: { 'content-type': 'application/json' } }); };
    });
    for (const h of pages) {
      await p.run((x) => { location.hash = `#/${x}`; }, h); await p.until(async () => /export_of_the_whole_year/.test(await p.text('main')), `${h}: no long name`); await new Promise((ok) => setTimeout(ok, 200)); // the page before is gone by then
      const bad = await p.run(() => [document.documentElement, ...document.querySelectorAll('main, main *')].filter((e) => { const c = getComputedStyle(e); return (e === document.documentElement || /auto|scroll/.test(c.overflowX)) && e.scrollWidth > e.clientWidth + 1 && !e.matches('.segments, .panes, textarea, .scroll, pre, [data-block]'); }).map((e) => `${e.tagName}.${e.className} ${e.scrollWidth} > ${e.clientWidth}`)
        .concat([...document.querySelectorAll('.inset > div')].flatMap((card) => { const end = card.getBoundingClientRect().right; return [...card.querySelectorAll('.line > *, .line > * > *')].filter((e) => e.getBoundingClientRect().right > end + 1.5 && getComputedStyle(e.parentElement).overflowX === 'visible').map((e) => `${e.tagName}.${e.className} leaves its card`); })));
      assert.deepEqual(bad, [], `${h} at ${width}`);
    }
    await fine(p);
  }));
});

test('every part of Settings opens, and what you change there counts', NEEDS, async () => {
  const p = await open('#/settings'); for (const [x, what] of [['General', 'Appearance'], ['Widget', 'Show'], ['AIs', 'Grok'], ['Sync', 'Chats on this computer'], ['GitHub', 'GitHub'], ['Cloudflare', 'Cloudflare'], ['Updates', 'Update automatically']]) { await p.click(x, '[role="tablist"]'); await p.see(x, 'h1'); await p.see(what, 'main'); }
  await p.click('Check now'); await p.see(/You have the newest version of everything\.|This app is up to date\. .+ (is|are) busy right now/); for (const x of ['Claude Code', 'Codex', 'Antigravity', 'Grok Build']) assert.ok((await p.text('main')).includes(x) || (await p.run(() => document.querySelector('main').innerHTML)).includes(x), x);
  await p.click('General', '[role="tablist"]'); await p.click('Dark'); await p.until(async () => (await p.run(() => document.documentElement.dataset.look)) === 'dark'); assert.equal((await a.get('state')).settings.ui.appearance, 'dark'); await p.click('Auto'); await p.until(async () => (await p.run(() => document.documentElement.dataset.look)) === 'light');
  await p.click('AIs', '[role="tablist"]'); await p.see('Everything, without asking', 'main'); await fine(p);
});

test('Settings, Sync: Grok has its steps like the other AIs, and its chats and project are where they belong', NEEDS, async () => {
  const p = await open('#/settings/sync'); await p.click('Grok', 'main [role="tablist"]'); for (const x of ['They’re here up to', '3 chats', 'Ask Grok for your chats', 'sign-ins and bills', 'Works on grok.com']) await p.see(x, 'main');
  assert.equal(await p.run(() => [...document.querySelectorAll('main a')].find((x) => x.textContent.includes('Open Grok')).href), 'https://accounts.x.ai/data');
  const c = (await a.get('chats?limit=200&provider=grok')).chats.find((x) => x.title.startsWith('A bike made of glass')); await p.go(`#/chats/${encodeURIComponent(c.id)}`); await p.see('Made a video.', '.thread'); assert.match(await p.run(() => [...document.querySelectorAll('.thread a')].find((x) => x.textContent.includes('Open it in Grok')).href), /^https:\/\/grok\.com\/imagine\/post\//);
  assert.equal((await p.text('body')).includes('Private chat'), false); await p.go('#/projects'); await p.click('Lab newsletter', 'main'); await p.see('Name for the lab’s newsletter', 'main'); await p.see('Short and friendly, no buzzwords.', 'main'); await fine(p);
});

test('an export of the websites that lands in Downloads comes in by itself', NEEDS, async () => {
  const p = await open('#/settings/sync'), id = '5f0c3d52-0000-4000-8000-0000000000aa', iso = new Date(Date.now() - 60_000).toISOString(); await p.click('Look in Downloads'); await p.see('Stop watching');
  fs.mkdirSync(path.join(process.env.ACC_DOWNLOADS, 'conversations-007'), { recursive: true });
  fs.writeFileSync(path.join(process.env.ACC_DOWNLOADS, 'conversations-007', 'conversations.json'), JSON.stringify([{ uuid: id, name: 'Straight from Downloads', created_at: iso, updated_at: iso, chat_messages: [{ uuid: 'm1', sender: 'human', text: 'Hello from the website', created_at: iso, content: [{ type: 'text', text: 'Hello from the website' }], attachments: [], files: [] }] }]));
  await p.go('#/chats'); await p.see('Straight from Downloads', 'aside'); await fine(p);
});

test('no page is wider than a narrow window, light or dark, and none reports an error', NEEDS, async () => {
  const { projects } = await a.get('state'), [room] = await a.get('rooms'), chat = (await a.get('chats?limit=1')).chats[0];
  const all = ['home', 'home/today', 'groups', 'groups/new', 'groups/scheduled', ...(room ? [`groups/${room.id}`] : []), 'chats', `chats/${encodeURIComponent(chat.id)}`, 'usage', 'usage/claude', 'usage/grok', 'usage/mac', 'projects', `projects/${encodeURIComponent(projects[0].id)}`, ...['general', 'widget', 'notifications', 'ais', 'skills', 'sync', 'github', 'cloudflare', 'updates'].map((x) => `settings/${x}`)];
  await Promise.all([[375, false], [375, true], [900, false], [1180, true]].map(async ([width, dark]) => {
    const p = await open('#/home', { width, height: 800, dark }); await p.see('Tokens per day');
    for (const h of all) { await p.go(`#/${h}`); await p.until(async () => (await p.text('main')).length > 40 && !(await p.run(() => !!document.querySelector('main .skeleton, main .ghost'))), `${h} never filled`); assert.ok((await wide(p)) <= 0, `${h} sticks out at ${width}`); assert.deepEqual(await cut(p), [], `cut off in ${h} at ${width}`); }
    await fine(p);
  }));
});

test('the keys: ⌘1 to ⌘6 for the pages, ⌘, for Settings', NEEDS, async () => {
  const p = await open('#/home'); await p.see('Tokens per day'); for (const [k, h] of [['2', 'groups'], ['3', 'chats'], ['4', 'usage'], ['5', 'projects'], ['6', 'settings'], ['1', 'home'], [',', 'settings']]) { await p.run((key) => dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true })), k); await p.until(async () => (await p.run(() => location.hash)).startsWith(`#/${h}`), `${k} didn’t open ${h}`); } await fine(p);
});
