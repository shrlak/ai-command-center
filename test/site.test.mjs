// Chats from chatgpt.com through a private ChatGPT Site: the text the app gives you, the Site's code in it, and the app's side.
// The code runs here on Node's own SQLite, and also on Cloudflare's local runtime if that is there: Sites run on the same kind of server.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { NEEDS, browser } from './browser.mjs';
import { app, tmp, until } from './helper.mjs';

const a = await app(), { DatabaseSync } = await import('node:sqlite'), config = await import('../server/config.mjs'), site = await import('../server/site.mjs');
const { Miniflare, convertV4MiniflareOptions: options } = await import(process.env.ACC_MINIFLARE || 'miniflare').catch(() => ({}));
const chats = async () => (await a.get('chats?limit=200')).chats.filter((c) => c.source === 'chatgpt-live');
const codeIn = (text) => text.match(/```js\n([\s\S]+)\n```$/)[1], TOKEN = 'siwc_bypass.sample-token_0123456789';

/** The parts of D1 that the Site uses. */
function d1() {
  const db = new DatabaseSync(':memory:');
  const st = (sql, args = []) => ({ bind: (...b) => st(sql, b), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => { db.prepare(sql).run(...args); } });
  return { prepare: (sql) => st(sql), batch: async (list) => { for (const s of list) await s.run(); }, db };
}
/** A stand-in for ChatGPT Sites: it lets in the owner's ChatGPT, and whoever has the token, and takes the token off. */
async function host(code, real) {
  let run, count, end = () => {};
  if (real) {
    const mf = new Miniflare(options({ modules: [{ type: 'ESModule', path: 'index.js', contents: code }], compatibilityDate: '2026-11-01', d1Databases: ['DB'] }));
    await mf.ready; const db = await mf.getD1Database('DB');
    run = (url, o) => mf.dispatchFetch(url, o); count = async () => (await db.prepare('SELECT COUNT(*) c FROM notes').first()).c; end = () => mf.dispose();
  } else {
    const file = path.join(tmp(), 'site.mjs'); fs.writeFileSync(file, code);
    const worker = (await import(pathToFileURL(file))).default, DB = d1();
    run = (url, o) => worker.fetch(new Request(url, o), { DB }); count = async () => DB.db.prepare('SELECT COUNT(*) c FROM notes').get().c;
  }
  const s = { asked: [], down: null, token: TOKEN, count };
  const server = http.createServer(async (req, res) => {
    const chunks = [], gone = new AbortController(); res.on('close', () => gone.abort()); for await (const c of req) chunks.push(c);
    const { 'oai-sites-authorization': pass, 'x-owner': owner, host: _, connection, 'content-length': __, 'transfer-encoding': ___, ...headers } = req.headers, body = Buffer.concat(chunks).toString();
    if (!owner && pass !== `Bearer ${s.token}`) { res.writeHead(302, { location: 'https://chatgpt.com/signin' }); return res.end(); }
    if (req.url === '/app') { const q = JSON.parse(body); s.asked.push(q); const no = s.down?.(q); if (no) { res.writeHead(no); return res.end(); } }
    try {
      const r = await run(`https://mailbox.example${req.url}`, { method: req.method, headers, signal: gone.signal, ...(body && { body }) });
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    } catch { res.destroy(); } // switched off while a request was open
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  s.url = `http://127.0.0.1:${server.address().port}`; s.close = async () => { server.closeAllConnections(); server.close(); await end(); };
  /** What ChatGPT does after a reply. */
  s.mcp = async (method, params, headers = {}) => { const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-owner': '1', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', ...(!method.startsWith('notifications/') && { id: 1 }), method, params }) }), t = await r.text(); return { status: r.status, ...(t && JSON.parse(t)) }; };
  s.note = async (v) => (await s.mcp('tools/call', { name: 'save_progress', arguments: { status: 'waiting', you: 'And why?', ...v } })).result;
  after(() => s.close()); return s;
}
after(() => { try { site.turnOffSite(); } catch { /* its folder is already gone */ } });

test('the text for ChatGPT holds the whole Site and no secret, and stays the same', async () => {
  const one = await a.get('site'), key = config.settings().chatgptSite.key;
  assert.deepEqual([one.state, one.address, one.last], ['off', null, null]);
  assert.ok(!one.text.includes(key)); assert.ok(!one.text.includes('__READER__')); assert.match(one.text, /READER = '[0-9a-f]{64}'/); assert.match(one.text, /for me only/);
  assert.equal((await a.get('site')).text, one.text, 'a copy from yesterday still works');
  assert.ok(!JSON.stringify(await a.get('state')).includes(key), 'the page never gets the key');
  // Cloudflare's mailbox and this one ask the AIs for the same thing.
  const read = (f) => fs.readFileSync(new URL(`../connector/${f}`, import.meta.url), 'utf8'), tool = (s) => s.match(/const TOOL = \{[\s\S]+?\n\};/)[0];
  // Only the Site can also bring answers to what you write in the app.
  assert.equal(tool(read('site.mjs')).replace(/\n +message: \{.*/, '').replace(/ If `message` is set:[^']*/, ''), tool(read('worker.mjs')));
});

test('finds the address and the key in whatever was copied', () => {
  const want = { url: 'https://my-mailbox-x1.example', token: TOKEN };
  for (const t of [`Address: https://my-mailbox-x1.example\nKey: ${TOKEN}`, `**Address:** https://my-mailbox-x1.example/\n**Key:** \`${TOKEN}\``, `It’s live! Manage it at https://chatgpt.com/sites.\n\nAddress: https://my-mailbox-x1.example/mcp\nKey: Bearer ${TOKEN}`, `https://my-mailbox-x1.example ${TOKEN}`]) assert.deepEqual(site.readAnswer(t), want, t);
  assert.deepEqual(site.readAnswer('Address: https://my-mailbox-x1.example'), { ...want, token: null });
  assert.deepEqual(site.readAnswer(`Key: ${TOKEN}`), { ...want, url: null });
  assert.equal(site.readAnswer(`http://my-mailbox-x1.example ${TOKEN}`).url, null, 'never over an open connection');
});

for (const real of [false, true]) test(`a reply in ChatGPT shows up in the app${real ? ', on Cloudflare’s local runtime' : ''}`, { skip: real && !Miniflare && 'Cloudflare’s local runtime isn’t installed' }, async () => {
  const box = await host(codeIn((await a.get('site')).text), real), title = real ? 'Beam deflection' : 'Bending moment';
  await assert.rejects(a.post('site/setup', { text: '  ' }), /Paste the last two lines/);
  await assert.rejects(a.post('site/setup', { text: `Address: ${box.url}` }), /key is missing/);
  await assert.rejects(a.post('site/setup', { text: `Address: ${box.url}\nKey: ${'x'.repeat(30)}` }), /doesn’t let this app in/);
  assert.equal((await a.get('site')).address, null, 'what doesn’t work isn’t kept');
  assert.deepEqual(await a.post('site/setup', { text: `Address: ${box.url}\nKey: ${TOKEN}` }), { ok: true });
  await until(async () => (await a.get('site')).state === 'live');
  assert.ok(!JSON.stringify([await a.get('site'), await a.get('state'), await a.get('sync')]).includes(TOKEN), 'the page never gets the token');

  // Both ways ChatGPT may speak
  const V = '2026-07-28', hello = await box.mcp('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(hello.result.protocolVersion, '2025-06-18'); assert.match(hello.result.instructions, /save_progress/); assert.equal((await box.mcp('notifications/initialized')).status, 202);
  assert.equal((await box.mcp('tools/list')).result.tools[0].name, 'save_progress');
  const found = await box.mcp('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': V } }, { 'mcp-protocol-version': V }); assert.equal(found.result.resultType, 'complete'); assert.ok(found.result.supportedVersions.includes(V));
  assert.equal((await box.mcp('nothing/here', {}, { 'mcp-protocol-version': V })).status, 404);

  const t = Date.now(), first = await box.note({ title, you: 'Where is it largest?', reply: 'In the middle.' }), id = first.content[0].text.match(/chat: "(\w+)"/)[1];
  const c = await until(async () => (await chats()).find((x) => x.id === `chatgpt-live:${id}`), 8000);
  assert.ok(Date.now() - t < 7000, 'within seconds'); assert.deepEqual([c.title, c.provider, c.status, c.messages], [title, 'chatgpt', 'waiting', 2]);
  await box.note({ title, chat: id, reply: 'The load is even.' }); await box.note({ title, reply: 'And the ends are free to turn.', status: 'done' });
  await until(async () => (await chats()).find((x) => x.id === c.id).messages === 6, 8000);
  assert.deepEqual((await a.get(`chat?id=${encodeURIComponent(c.id)}`)).messages.map((m) => m.text), ['Where is it largest?', 'In the middle.', 'And why?', 'The load is even.', 'And why?', 'And the ends are free to turn.']);
  const seen = (await chats()).find((x) => x.id === c.id); assert.deepEqual([seen.status, seen.unread], ['waiting', true], 'what ChatGPT calls done is still new to you');
  await until(async () => await box.count() === 0, 8000); // confirmed, so nothing stays in the mailbox
  assert.equal((await box.note({ title })).isError, true);

  // Only the app's key reads, also for someone who has the token.
  const read = (key) => fetch(`${box.url}/app`, { method: 'POST', headers: { 'oai-sites-authorization': `Bearer ${TOKEN}`, authorization: `Bearer ${key}` }, body: '{}' });
  assert.equal((await read('wrong')).status, 403); assert.equal((await read(config.settings().chatgptSite.key)).status, 200);
  const page = await fetch(box.url, { headers: { 'x-owner': '1' } }); assert.equal(await page.text(), 'AI Command Center mailbox');

  // Notes wait while the app is away.
  const s = config.settings().chatgptSite; config.saveSettings({ chatgptSite: { key: s.key } }); site.connectSite(); assert.equal((await a.get('site')).state, 'off');
  await box.note({ title: `${title} 2`, reply: 'Waiting.' }); config.saveSettings({ chatgptSite: s }); site.connectSite();
  await until(async () => (await chats()).some((x) => x.title === `${title} 2`), 8000);

  await box.note({ title: `${title} 3`, reply: 'Late.' }); await a.post('site/off', {});
  await until(async () => await box.count() === 0); const last = await a.get('site'); assert.deepEqual([last.state, last.address], ['off', null]); assert.notEqual(config.settings().chatgptSite.key, s.key, 'the old Site can’t be read with the new key');
  await box.close();
});

test('says what’s wrong, and goes on by itself', { timeout: 60_000 }, async () => {
  const box = await host(codeIn((await a.get('site')).text)), state = () => a.get('site');
  await a.post('site/setup', { text: `Address: ${box.url}\nKey: ${TOKEN}` }); await until(async () => (await state()).state === 'live');
  // The server cuts long requests: the app asks more often instead, and no note is lost.
  box.down = (q) => q.wait && 504; site.connectSite();
  await until(() => box.asked.filter((q) => q.wait).length >= 2, 30_000); await box.note({ title: 'Cut', reply: 'Still here.' });
  await until(async () => (await chats()).some((c) => c.title === 'Cut'), 20_000);
  // The token was replaced in ChatGPT.
  box.down = null; box.token = 'another'; site.connectSite();
  assert.match((await until(async () => { const s = await state(); return s.state === 'error' && s; }, 20_000)).error, /Set it up again/);
  box.token = TOKEN; site.connectSite(); await until(async () => (await state()).state === 'live'); assert.equal((await state()).error, null);
  box.down = () => 404; site.connectSite(); assert.match((await until(async () => { const s = await state(); return s.state === 'error' && s; }, 20_000)).error, /isn’t there any more/);
});

test('Settings, Sync, ChatGPT: the four steps lead to a connected mailbox', NEEDS, async () => {
  await a.post('site/off', {}); const p = await (await browser(a.port))('#/settings/sync'), box = await host(codeIn((await a.get('site')).text));
  await p.click('ChatGPT', 'main [role="tablist"]'); await p.see('New chats, by themselves', 'main'); await p.click('Set up', '.way'); for (const x of ['Let ChatGPT make your mailbox', 'Install the plugin', 'Personalization', 'January 31, 2027']) await p.see(x, 'main');
  await p.click('Connect mailbox', 'main'); await p.see('Paste the last two lines', 'main');
  const fill = (text) => p.run((t) => { const e = document.querySelector('main .way textarea'); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await fill(`Address: ${box.url}`); await p.click('Connect mailbox', 'main'); await p.see('The key is missing', 'main');
  await fill(`Address: ${box.url}\nKey: ${TOKEN}`); await p.click('Connect mailbox', 'main'); await p.see('A private website in your ChatGPT account', 'main');
  await box.note({ title: 'Shown on the page', reply: 'Yes.' }); await until(async () => (await chats()).some((c) => c.title === 'Shown on the page'), 8000); await p.see('Last note', 'main');
  await p.click('Shown on the page', '.way'); await p.see('Yes.', '.thread'); await p.run(() => { location.hash = '#/settings/sync'; }); await p.see('A private website in your ChatGPT account', 'main');
  await p.click('Turn off', '.way'); await p.see('Turn off new ChatGPT chats?'); await p.click('Turn off', 'dialog'); await p.see('New ChatGPT chats are off.'); assert.equal((await a.get('site')).address, null);
  assert.equal(p.errors.length, 2, p.errors.join('\n')); assert.ok(p.errors.every((e) => /400 .*site\/setup/.test(e)), 'only the two wrong answers were refused'); await p.close();
});

for (const real of [false, true]) test(`what you write here goes into the real chat at chatgpt.com, and its answer comes back${real ? ', on Cloudflare’s local runtime' : ''}`, { skip: real && !Miniflare && 'Cloudflare’s local runtime isn’t installed' }, async () => {
  const box = await host(codeIn((await a.get('site')).text), real), secret = `whsec_${randomBytes(32).toString('base64')}`, got = [], chat = (id) => a.get(`chat?id=${encodeURIComponent(id)}`);
  // A stand-in for the address where OpenAI takes events: it checks the signature, and says the word back.
  let answers = () => 200, honest = true;
  const receiver = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c); const text = Buffer.concat(parts).toString(), m = JSON.parse(text), h = req.headers;
    const want = `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${h['webhook-id']}.${h['webhook-timestamp']}.${text}`).digest('base64')}`;
    if (h['webhook-signature'] !== want || Math.abs(Date.now() / 1000 - h['webhook-timestamp']) > 60) { res.writeHead(401); return res.end(); }
    if (m.type === 'verification') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ challenge: honest ? m.challenge : 'something else' })); }
    assert.equal(h['webhook-id'], m.eventId); got.push({ path: req.url, ear: h['x-mcp-subscription-id'], ...m }); res.writeHead(answers(m)); res.end();
  });
  await new Promise((ok) => receiver.listen(0, '127.0.0.1', ok)); process.env.ACC_RECEIVER = `http://127.0.0.1:${receiver.address().port}`; after(() => receiver.close());
  await a.post('site/setup', { text: `Address: ${box.url}\nKey: ${TOKEN}` }); await until(async () => (await a.get('site')).state === 'live');

  const hello = await box.mcp('initialize', { protocolVersion: '2025-06-18' }); assert.ok(hello.result.capabilities.events); assert.ok((await box.mcp('server/discover')).result.capabilities.events);
  const { events } = (await box.mcp('events/list')).result; assert.deepEqual([events[0].name, events[0].delivery], ['message.sent', ['webhook']]);
  const title = `Shear stress ${real}`, native = (await box.note({ title, you: 'What is it?', reply: 'A force along the area.' })).content[0].text.match(/chat: "(\w+)"/)[1], id = `chatgpt-live:${native}`;
  await until(async () => (await chats()).some((c) => c.id === id), 8000);
  const before = await chat(id); assert.equal(before.same, false); assert.equal(before.ear.on, false); assert.ok(before.ear.say.includes(native) && before.ear.say.includes('message.sent'));

  const listen = (over = {}) => box.mcp('events/subscribe', { name: 'message.sent', arguments: { chat: native }, delivery: { mode: 'webhook', url: 'https://receiver.example/cb/1', secret }, cursor: null, ...over });
  assert.match((await listen({ arguments: { chat: 'zzzzzzzz' } })).error.message, /no chat with this id/); assert.ok((await listen({ name: 'other' })).error);
  assert.ok((await listen({ delivery: { mode: 'webhook', url: 'http://receiver.example/x', secret } })).error, 'never over an open connection'); assert.ok((await listen({ delivery: { mode: 'webhook', url: 'https://receiver.example/x', secret: 'short' } })).error);
  honest = false; const no = await listen(); assert.deepEqual([no.error.code, no.error.data.reason], [-32015, 'challenge_failed']); assert.equal((await chat(id)).same, false);
  honest = true; const yes = await listen(); assert.ok(new Date(yes.result.refreshBefore) > Date.now() + 86_400_000); assert.equal((await listen()).result.id, yes.result.id, 'the same subscription, not a second one');
  await until(async () => (await chat(id)).ear.on === true, 8000); const on = await chat(id); assert.equal(on.same, true); assert.equal(on.elsewhere, null);
  assert.ok(!JSON.stringify([on, await a.get('state'), await a.get('site')]).includes(secret), 'the page never gets the secret');

  // Your message arrives there word for word, and the answer comes back to it.
  const words = 'Please give me the formula, and one example.\n\nThanks!'; assert.equal((await a.post('chat/say', { id, text: words })).id, id);
  const e = await until(() => got[0], 8000); assert.deepEqual([e.path, e.ear, e.name, e.data.chat, e.data.text], ['/cb/1', yes.result.id, 'message.sent', native, words]);
  const wait = await until(async () => { const d = await chat(id); return d.turns[0]?.activity && d; }); assert.deepEqual([wait.turns[0].state, wait.chat.status], ['working', 'working']); assert.match(wait.turns[0].activity, /chatgpt\.com/);
  await assert.rejects(a.post('chat/say', { id, text: 'And?' }), /still answering/);
  const whole = `τ = F / A\n\n${'For example, 100 N on 20 mm². '.repeat(200)}`.trim(); await box.note({ title, chat: native, you: 'Asked for the formula', reply: whole, message: e.data.message });
  const after1 = await until(async () => { const d = await chat(id); return !d.turns.length && d.messages.length === 4 && d; }, 8000); assert.deepEqual(after1.messages.slice(-2).map((m) => [m.role, m.text]), [['user', words], ['assistant', whole]]); assert.equal((await chats()).find((c) => c.id === id).status, 'waiting');

  // An answer that takes too long says so, and still arrives later, once.
  process.env.ACC_LONG = '300'; await a.post('chat/say', { id, text: 'Second question' }); await until(async () => (await chat(id)).turns[0]?.state === 'failed', 8000); assert.match((await chat(id)).turns[0].error, /hasn’t come back yet/); delete process.env.ACC_LONG;
  await box.note({ title, chat: native, you: 'x', reply: 'Second answer', message: got.at(-1).data.message }); const after2 = await until(async () => { const d = await chat(id); return d.messages.length === 6 && d; }, 8000); assert.deepEqual([after2.turns, after2.messages.slice(-2).map((m) => m.text)], [[], ['Second question', 'Second answer']]);

  // OpenAI's limits, and a chat that stopped listening
  answers = () => 429; await a.post('chat/say', { id, text: 'Third' }); const full = await until(async () => { const t = (await chat(id)).turns[0]; return t?.state === 'failed' && t; }, 8000); assert.match(full.error, /30 messages an hour/);
  answers = () => 200; await a.post('chat/retry', { id, turn: full.id }); await until(async () => (await chat(id)).turns[0]?.activity); await a.post('chat/stop', { id }); await until(async () => (await chat(id)).turns[0]?.state === 'stopped'); await a.post('chat/drop', { id, turn: (await chat(id)).turns[0].id });
  answers = () => 410; await a.post('chat/say', { id, text: 'Fourth' }); assert.match((await until(async () => { const t = (await chat(id)).turns[0]; return t?.state === 'failed' && t; }, 8000)).error, /Connect it again/); assert.equal((await chat(id)).ear.on, false);
  answers = () => 200; const again = await listen(); assert.ok(again.result, JSON.stringify(again)); await until(async () => (await chat(id)).ear.on, 9000); await box.mcp('events/unsubscribe', { name: 'message.sent', arguments: { chat: native }, delivery: { url: 'https://receiver.example/cb/1' } });
  assert.equal((await a.get('site')).renew, null);
  await box.note({ title, chat: native, reply: 'Bye.' }); await until(async () => (await chat(id)).ear.on === false, 9000); await a.post('site/off', {}); assert.equal((await chat(id)).ear, null);
});

test('events only ever go to addresses on the open internet', async () => {
  const { open } = await import('../server/ears.mjs');
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.5', '172.20.0.1', '169.254.169.254', '100.64.3.3', '0.0.0.0', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2001:db8::1', 'nonsense']) assert.equal(open(ip), false, ip);
  for (const ip of ['8.8.8.8', '104.18.32.47', '2606:4700::6812:202f']) assert.equal(open(ip), true, ip);
});

test('a mailbox from before can be brought up to date without losing anything', async () => {
  const text = (await a.get('site')).text, box = await host(codeIn(text).replace(/version: '2\.\d+\.\d+'/, "version: '1.0.0'"));
  await a.post('site/setup', { text: `Address: ${box.url}\nKey: ${TOKEN}` }); await until(async () => (await a.get('site')).renew);
  const { renew } = await a.get('site'); assert.equal(codeIn(renew), codeIn(text)); assert.match(renew, /Keep the Site, its address/); assert.ok(!renew.includes(TOKEN) && !renew.includes(config.settings().chatgptSite.key));
  await box.note({ title: 'Old mailbox', reply: 'Hello.' }); const c = await until(async () => (await chats()).find((x) => x.title === 'Old mailbox'), 8000), d = await a.get(`chat?id=${encodeURIComponent(c.id)}`);
  assert.deepEqual([d.same, d.ear], [false, { on: false, old: true }]); await a.post('site/off', {});
});
