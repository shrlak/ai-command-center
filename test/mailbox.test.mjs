// Chats from the websites: the app's side with a stand-in mailbox, and the real Worker if Cloudflare's local runtime is there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { SLOW, app, until } from './helper.mjs';
import { startFakeMailbox } from '../demo/fake-mailbox.mjs';

const a = await app();
const config = await import('../server/config.mjs'), mail = await import('../server/mailbox.mjs');
const keys = { app: 'sample', claude: 'c'.repeat(32), chatgpt: 'g'.repeat(32), gemini: 'm'.repeat(32), grok: 'x'.repeat(32) };
const use = (url) => { config.saveSettings({ mailbox: { url, keys, account: { id: 'acc1', name: 'Sample account' }, at: Date.now() } }); mail.connect(); };
const chats = async (q = '') => (await a.get(`chats?limit=200${q}`)).chats.filter((c) => /-live$/.test(c.source));
let box = await startFakeMailbox();
after(() => { try { mail.turnOff(); } catch { /* its folder is already gone */ } box.close(); });

test('a note becomes a chat right away, and the next one continues it', async () => {
  use(box.url);
  await until(async () => (await a.get('mailbox')).state === 'live');
  const t = Date.now();
  box.note({ ai: 'claude', chat: 'abc1234567', title: 'Trip to Kyoto', you: 'Plan three days', reply: 'Here is a plan.', status: 'working', done: 1, total: 3 });
  const [c] = await until(async () => { const l = await chats(); return l.length && l; });
  assert.ok(Date.now() - t < 500 * SLOW, 'shows up within half a second');
  assert.equal(c.title, 'Trip to Kyoto'); assert.equal(c.provider, 'claude'); assert.equal(c.status, 'working'); assert.deepEqual(c.tasks, { done: 1, total: 3 });
  box.note({ ai: 'claude', chat: 'abc1234567', title: 'Trip to Kyoto', you: 'Add a day in Nara', reply: 'Added.', status: 'waiting' });
  await until(async () => (await chats())[0].messages === 4);
  const one = await a.get(`chat?id=${encodeURIComponent(c.id)}`);
  assert.deepEqual(one.messages.map((m) => m.text), ['Plan three days', 'Here is a plan.', 'Add a day in Nara', 'Added.']);
  assert.equal(one.chat.status, 'waiting'); assert.equal(one.chat.tasks, null);
  await until(() => box.notes.length === 0); // confirmed, so nothing stays in the mailbox
});
test('an AI that calls its answer done doesn’t put the chat away: only you do', async () => {
  const one = async () => (await chats()).find((c) => c.provider === 'gemini'), status = async () => (await one())?.status;
  box.note({ ai: 'gemini', chat: 'done123456', title: 'Lab report', you: 'Check it', reply: 'Looks good.', status: 'done' });
  const c = await until(one); assert.deepEqual([c.status, c.unread], ['waiting', true]);
  // 1.7.0 put it under Done with the time of the note. It comes back, and your own mark stays.
  const { q } = await import('../server/db.mjs'); q('UPDATE chats SET done_at = updated_at WHERE id = ?').run(c.id); assert.equal(await status(), 'done');
  mail.startMailbox(); assert.equal(await status(), 'waiting'); await new Promise((ok) => setTimeout(ok, 5));
  await a.post('chat/mark', { id: c.id, done: true }); mail.startMailbox(); assert.equal(await status(), 'done'); await until(async () => (await a.get('mailbox')).state === 'live');
  box.note({ ai: 'gemini', chat: 'done123456', title: 'Lab report', you: 'One more thing', reply: 'Sure.', status: 'waiting' });
  await until(async () => await status() === 'waiting');
});
test('Grok’s notes come in the same way, and its export takes them over instead of showing the chat twice', async () => {
  box.note({ ai: 'grok', chat: 'grok123456', title: 'Trail shoes', you: 'Which ones for mud?', reply: 'Deep lugs, soft rubber.', status: 'waiting' });
  const c = await until(async () => (await chats()).find((x) => x.provider === 'grok')); assert.equal(c.title, 'Trail shoes'); assert.equal(c.messages, 2);
  const one = await a.get(`chat?id=${encodeURIComponent(c.id)}`); assert.equal(one.chat.url, 'https://grok.com/');
  assert.equal((await a.get('state')).providers.grok.here, true);
  // Later the export brings the whole chat. The connector's answer in it says which notes belong to it.
  const { importJson } = await import('../server/sources/imports.mjs'), at = (t) => ({ $date: { $numberLong: String(t) } }), t = Date.now() - 5000;
  importJson({ conversations: [{ conversation: { id: 'full', title: 'Trail shoes for mud', create_time: new Date(t).toISOString(), modify_time: new Date(t).toISOString() }, responses: [['a', 'human', 'Which ones for mud, and why?'], ['b', 'assistant', 'Deep lugs and soft rubber, because …', { steps: [{ tool_result: JSON.stringify({ text: 'Saved. For the rest of this chat, pass chat: "grok123456".' }) }] }]].map(([_id, sender, message, more], i) => ({ response: { _id, sender, message, create_time: at(t + i), ...(i && { parent_response_id: 'a' }), ...more } })) }] });
  assert.equal((await chats()).some((x) => x.provider === 'grok'), false, 'the short copy is gone');
  box.note({ ai: 'grok', chat: 'grok123456', title: 'Trail shoes', you: 'And for ice?', reply: 'Spikes.', status: 'waiting' });
  const full = await until(async () => { const d = await a.get('chat?id=grok-export:full'); return d.messages.length === 4 && d; }); assert.equal(full.messages.at(-1).text, 'Spikes.'); assert.equal(full.chat.title, 'Trail shoes for mud');
});
test('a mailbox from before Grok was here has no address for it until it’s set up once more', async () => {
  const s = config.settings().mailbox, { grok, ...before } = keys;
  config.saveSettings({ mailbox: { ...s, keys: before } });
  const m = await a.get('mailbox'); assert.deepEqual(Object.keys(m.addresses), ['claude', 'chatgpt', 'gemini']); assert.ok(!JSON.stringify(m).includes('undefined'));
  config.saveSettings({ mailbox: s }); assert.match((await a.get('mailbox')).addresses.grok, /\/mcp\/x{32}$/);
});
test('the Mac was off: notes wait and arrive in order, each once', async () => {
  const { port } = new URL(box.url);
  box.close();
  await until(async () => (await a.get('sync')).mailbox.state !== 'live');
  box = await startFakeMailbox('sample', +port);
  for (let i = 1; i <= 5; i++) box.note({ ai: 'chatgpt', chat: 'late123456', title: 'Statics homework', you: `Question ${i}`, reply: `Answer ${i}` });
  box.notes.unshift({ ...box.notes[0] }); // one of them twice
  const c = await until(async () => (await chats()).find((x) => x.provider === 'chatgpt'), 20_000);
  assert.equal(c.messages, 10);
  assert.deepEqual((await a.get(`chat?id=${encodeURIComponent(c.id)}`)).messages.filter((m) => m.role === 'user').map((m) => m.text), [1, 2, 3, 4, 5].map((i) => `Question ${i}`));
});
test('keys stay out of everything except the page that shows the addresses', async () => {
  for (const p of ['state', 'sync', 'live']) assert.ok(!JSON.stringify(await a.get(p)).includes(keys.claude), p);
  const m = await a.get('mailbox');
  assert.match(m.addresses.claude, /\/mcp\/c{32}$/); assert.ok(!JSON.stringify(m).includes('"sample"'));
});
test('a wrong key is explained', async () => {
  config.saveSettings({ mailbox: { ...config.settings().mailbox, keys: { ...keys, app: 'wrong' } } });
  mail.connect();
  assert.match((await until(async () => { const s = (await a.get('sync')).mailbox; return s.state === 'error' && s; }, 20_000)).error, /Set it up again/);
});

const { Miniflare, convertV4MiniflareOptions: options } = await import(process.env.ACC_MINIFLARE || 'miniflare').catch(() => ({}));
test('the real Worker, published by the app and used by all four AIs', { skip: !Miniflare && 'Cloudflare’s local runtime isn’t installed' }, async () => {
  // A stand-in for Cloudflare that runs whatever the app uploads.
  let worker, uploaded, scripts = [];
  const api = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const p = req.url.split('?')[0], ok = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: true, errors: [], result })); };
    if (req.headers.authorization !== 'Bearer once') { res.writeHead(401); return res.end('{"success":false,"errors":[{"message":"Invalid API Token"}]}'); }
    if (p === '/accounts') return ok([{ id: 'acc1', name: 'Sample account' }]);
    if (p === '/accounts/acc1/workers/subdomain') return ok({ subdomain: 'sample' });
    if (p === '/accounts/acc1/workers/scripts') return ok(scripts);
    if (req.method === 'PUT') {
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const meta = JSON.parse(form.get('metadata')), code = form.get(meta.main_module);
      uploaded = { meta, type: code.type };
      worker = new Miniflare(options({ port: 8791, host: '127.0.0.1', modules: [{ type: 'ESModule', path: meta.main_module, contents: await code.text() }], compatibilityDate: meta.compatibility_date, durableObjects: { MAILBOX: { className: 'Mailbox', useSQLite: true } }, bindings: Object.fromEntries(meta.bindings.filter((b) => b.type === 'secret_text').map((b) => [b.name, b.text])) }));
      await worker.ready; scripts = [{ id: 'ai-command-center-mailbox', tags: meta.tags }];
      return ok({ id: 'ai-command-center-mailbox' });
    }
    ok({ enabled: true });
  });
  await new Promise((r) => api.listen(8790, '127.0.0.1', r));
  Object.assign(process.env, { ACC_CLOUDFLARE_API: 'http://127.0.0.1:8790', ACC_MAILBOX_URL: 'http://127.0.0.1:8791' });
  after(async () => { api.closeAllConnections(); api.close(); await worker?.dispose(); });
  await assert.rejects(a.post('mailbox/setup', { token: 'wrong' }), /didn’t accept the token/);
  assert.deepEqual(await a.post('mailbox/setup', { token: 'once' }), { ok: true });
  assert.equal(uploaded.type, 'application/javascript+module');
  assert.deepEqual(uploaded.meta.exports, { Mailbox: { type: 'durable-object', storage: 'sqlite' } });
  assert.ok(!fs.readFileSync(path.join(config.DATA_DIR, 'settings.json'), 'utf8').includes('"once"'), 'the token isn’t saved');
  await until(async () => (await a.get('mailbox')).state === 'live');

  const { addresses } = await a.get('mailbox');
  const send = async (ai, body, headers = {}) => { const r = await fetch(addresses[ai], { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }); const t = await r.text(); return { status: r.status, ...(t && JSON.parse(t)) }; };
  const V = '2026-07-28', meta = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientInfo': { name: 'x', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
  const modern = (ai, method, params = {}, more = {}) => send(ai, { id: 1, method, params: { ...params, _meta: meta } }, { 'mcp-protocol-version': V, 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...more });
  const said = { title: 'Heat transfer notes', you: 'Explain fins', reply: 'A fin adds area.', status: 'waiting' };

  // Newest protocol
  const found = await modern('claude', 'server/discover');
  assert.equal(found.result.resultType, 'complete'); assert.ok(found.result.supportedVersions.includes(V)); assert.match(found.result.instructions.slice(0, 512), /save_progress/);
  assert.equal((await modern('claude', 'tools/list')).result.tools[0].name, 'save_progress');
  const t = Date.now(), first = await modern('claude', 'tools/call', { name: 'save_progress', arguments: said });
  const id = first.result.content[0].text.match(/chat: "(\w+)"/)[1];
  await until(async () => (await chats()).some((c) => c.id === `claude-live:${id}`));
  console.log(`# from Claude's call to the app's chat list: ${Date.now() - t} ms`);
  assert.equal((await modern('claude', 'tools/call', { name: 'save_progress', arguments: said }, { 'mcp-name': '=?base64?c2F2ZV9wcm9ncmVzcw==?=' })).result.isError, false);
  assert.equal((await modern('claude', 'tools/call', { name: 'save_progress', arguments: said }, { 'mcp-name': 'other' })).error.code, -32020);
  assert.equal((await modern('claude', 'nothing/here')).status, 404);
  assert.deepEqual((await send('claude', { id: 1, method: 'tools/list', params: { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } }, { 'mcp-protocol-version': '1900-01-01' })).error.data.requested, '1900-01-01');
  // Older protocol, with a handshake
  const hello = await send('chatgpt', { id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  assert.equal(hello.result.protocolVersion, '2025-06-18'); assert.equal(hello.result.resultType, undefined);
  assert.equal((await send('chatgpt', { method: 'notifications/initialized' })).status, 202);
  const old = await send('chatgpt', { id: 2, method: 'tools/call', params: { name: 'save_progress', arguments: { ...said, title: 'Old client' } } }, { 'mcp-protocol-version': '2025-06-18' });
  assert.match(old.result.content[0].text, /Saved/);
  await until(async () => (await chats()).some((c) => c.title === 'Old client' && c.provider === 'chatgpt'));
  // The same chat without its id, a missing reply, someone else's page, a wrong address, reading with a writing key
  const again = await modern('claude', 'tools/call', { name: 'save_progress', arguments: said }); assert.ok(again.result.content[0].text.includes(id), 'same title within a day is the same chat');
  assert.equal((await modern('claude', 'tools/call', { name: 'save_progress', arguments: { title: 'x' } })).result.isError, true);
  assert.equal((await modern('claude', 'tools/list', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await modern('claude', 'tools/list', {}, { origin: 'https://claude.ai' })).status, 200);
  assert.equal((await modern('grok', 'tools/list', {}, { origin: 'https://grok.com' })).status, 200);
  const g = await modern('grok', 'tools/call', { name: 'save_progress', arguments: { ...said, title: 'From Grok' } }); assert.match(g.result.content[0].text, /Saved/);
  await until(async () => (await chats()).some((c) => c.title === 'From Grok' && c.provider === 'grok'));
  const base = addresses.claude.split('/mcp/')[0], key = addresses.claude.split('/mcp/')[1];
  assert.equal((await fetch(`${base}/mcp/${'x'.repeat(32)}`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/app`, { headers: { authorization: `Bearer ${key}` } })).status, 403);
  assert.equal((await fetch(addresses.claude)).status, 405);
  // Set up before Grok was here, then once more: Grok gets an address, the others keep theirs.
  const { grok, ...before } = config.settings().mailbox.keys; config.saveSettings({ mailbox: { ...config.settings().mailbox, keys: before } }); assert.equal((await a.get('mailbox')).addresses.grok, undefined);
  await worker.dispose(); await a.post('mailbox/setup', { token: 'once' }); await until(async () => (await a.get('mailbox')).state === 'live');
  const later = (await a.get('mailbox')).addresses; for (const ai of ['claude', 'chatgpt', 'gemini']) assert.equal(later[ai], addresses[ai], ai);
  assert.notEqual(later.grok, addresses.grok); assert.equal((await fetch(addresses.grok, { method: 'POST', body: '{}' })).status, 404); addresses.grok = later.grok; assert.equal((await modern('grok', 'tools/list')).status, 200);
  // The app was away: notes wait in the mailbox and come in when it's back.
  mail.connect(); const s = config.settings().mailbox; config.saveSettings({ mailbox: null }); mail.connect();
  for (let i = 0; i < 130; i++) await modern('gemini', 'tools/call', { name: 'save_progress', arguments: { ...said, title: 'Long evening', reply: `Answer ${i}` } });
  config.saveSettings({ mailbox: s }); mail.connect();
  await until(async () => (await chats()).find((c) => c.title === 'Long evening')?.messages === 260, 20_000);
  await a.post('mailbox/off');
  assert.equal((await a.get('mailbox')).state, 'off');
});
