// The iPhone's door: it's closed until you open it, only phones you've added get in, and they can do no more than what's on the list.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import tls from 'node:tls';
import { gunzipSync } from 'node:zlib';
import { KEY } from '../demo/fake-apis.mjs';
import { SEATS, app, held, until } from './helper.mjs';

Object.assign(process.env, { ACC_PHONE_PORT: '0', ACC_PHONE_HOST: '127.0.0.1' });
// The clock can be put forward, so nobody waits for a code to run out.
const clock = Date.now.bind(Date); let ahead = 0; Date.now = () => clock() + ahead;
const later = (min) => { ahead += min * 60_000; };

after(() => a.post('phone', { on: false })); // before the app itself closes
const a = await app();
const { startBackground } = await import('../server/index.mjs'), { emit } = await import('../server/events.mjs'), { db } = await import('../server/db.mjs');
startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));

const agent = new https.Agent({ keepAlive: false }), sha = (b) => createHash('sha256').update(b);
/** One request as the iPhone sends it. */
const ask = (port, method, url, { token, body, headers = {}, raw } = {}) => new Promise((resolve, reject) => {
  const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const req = https.request({ agent, host: '127.0.0.1', port, method, path: url, rejectUnauthorized: false, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(sent !== undefined && { 'content-length': Buffer.byteLength(sent) }), ...headers } }, (res) => {
    const print = res.socket.getPeerCertificate().raw, parts = [];
    res.on('data', (d) => parts.push(d)).on('error', reject).on('end', () => { let all = Buffer.concat(parts), json; if (res.headers['content-encoding'] === 'gzip') all = gunzipSync(all); try { json = JSON.parse(all); } catch { /* a picture */ } resolve({ status: res.statusCode, headers: res.headers, bytes: all, json, print: print && sha(print).digest('base64url') }); });
  });
  req.on('error', reject); req.end(sent);
});
const parts = (link) => { const u = new URL(link); return Object.fromEntries(['h', 'p', 'f', 'c', 'n'].map((k) => [k, u.searchParams.get(k)])); };
const state = () => a.get('phone'), code = async () => parts((await a.post('phone/pair')).pairing.link);
const add = async (name = 'iPhone') => { const c = await code(), r = await ask(c.p, 'POST', '/pair', { body: { code: c.c, name } }); assert.equal(r.status, 200, r.json?.error); return { ...r.json, port: +c.p }; };
/** What arrives on the open line, until it ends. */
const stream = (port, token) => new Promise((resolve, reject) => {
  const news = [], s = { news, over: false, said: '' };
  const req = https.request({ agent, host: '127.0.0.1', port, path: '/events', rejectUnauthorized: false, headers: { authorization: `Bearer ${token}` } }, (res) => {
    let rest = ''; const end = () => { s.over = true; };
    res.setEncoding('utf8').on('data', (d) => { rest += d; s.said += d; const all = rest.split('\n\n'); rest = all.pop(); for (const l of all) if (l.startsWith('data: ')) news.push(JSON.parse(l.slice(6))); }).on('end', end).on('close', end).on('error', end);
    resolve(Object.assign(s, { status: res.statusCode, type: res.headers['content-type'], close: () => req.destroy() }));
  });
  req.on('error', (e) => { s.over = true; reject(e); }); req.end();
});
const refused = (port) => new Promise((done) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); done(false); }); s.on('error', (e) => done(e.code === 'ECONNREFUSED')); });

test('it’s closed until you open it', async () => {
  assert.deepEqual(await state(), { on: false, error: null, port: null, addresses: [], phones: [], pairing: null });
  assert.ok(!fs.existsSync(path.join(process.env.ACC_HOME, 'phone')), 'not even a key is made');
  await assert.rejects(a.post('phone/pair'), /Turn this on first/);
});

test('open: always encrypted, with a key that says nothing about you', async () => {
  const s = await a.post('phone', { on: true }); assert.ok(s.on && s.port > 0 && !s.error, s.error); assert.deepEqual(s.addresses, ['127.0.0.1']);
  const dir = path.join(process.env.ACC_HOME, 'phone'), mode = (f) => fs.statSync(f).mode & 0o777;
  assert.equal(mode(dir), 0o700); assert.deepEqual(fs.readdirSync(dir).sort(), ['cert.pem', 'key.pem']); for (const f of fs.readdirSync(dir)) assert.equal(mode(path.join(dir, f)), 0o600, f);
  const x = new X509Certificate(fs.readFileSync(path.join(dir, 'cert.pem')));
  assert.equal(x.subject, 'CN=AI Command Center'); assert.equal(x.issuer, x.subject); assert.equal(x.subjectAltName, 'DNS:ai-command-center.local');
  assert.equal(x.publicKey.asymmetricKeyDetails.namedCurve, 'prime256v1'); assert.ok(new Date(x.validTo) - clock() > 9.9 * 365 * 86_400_000);
  await assert.rejects(new Promise((yes, no) => http.get({ host: '127.0.0.1', port: s.port, path: '/about' }, yes).on('error', no)), 'nothing without encryption');
  const version = (v) => new Promise((yes, no) => { const c = tls.connect({ host: '127.0.0.1', port: s.port, rejectUnauthorized: false, minVersion: v, maxVersion: v }, () => { yes(c.getProtocol()); c.destroy(); }); c.on('error', no); });
  assert.equal(await version('TLSv1.3'), 'TLSv1.3'); assert.equal(await version('TLSv1.2'), 'TLSv1.2'); await assert.rejects(version('TLSv1.1'));
});

test('adding a phone: the link has all it needs, and its code works once', async () => {
  const before = await state(), s = await a.post('phone/pair'), c = parts(s.pairing.link);
  assert.match(s.pairing.link, /^aicommandcenter:\/\/pair\?h=127\.0\.0\.1&p=\d+&f=[\w-]{43}&c=[\w-]{22,}&n=Sample%20Mac$/); assert.equal(+c.p, before.port);
  assert.ok(s.pairing.until - Date.now() <= 5 * 60_000 && s.pairing.until - Date.now() > 4.9 * 60_000);
  const wrong = await ask(c.p, 'POST', '/pair', { body: { code: `${c.c}x`, name: 'Thief' } }); assert.equal(wrong.status, 403); assert.match(wrong.json.error, /no longer works/); assert.equal(wrong.print, c.f, 'the phone knows the Mac by this');
  for (const body of [{}, { code: null }, { code: [c.c] }]) assert.equal((await ask(c.p, 'POST', '/pair', { body })).status, 403);
  const r = await ask(c.p, 'POST', '/pair', { body: { code: c.c, name: '  My\niPhone  ' } });
  assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.json).sort(), ['id', 'mac', 'token']); assert.equal(r.json.mac, 'Sample Mac'); assert.equal(r.headers['cache-control'], 'no-store'); assert.ok(!('access-control-allow-origin' in r.headers) && !('set-cookie' in r.headers));
  assert.equal((await ask(c.p, 'POST', '/pair', { body: { code: c.c, name: 'Second' } })).status, 403, 'only once');
  const now = await state(); assert.equal(now.pairing, null); assert.deepEqual(now.phones.map((p) => [p.id, p.name, p.here]), [[r.json.id, 'My iPhone', false]]);
  assert.equal((await ask(c.p, 'GET', '/about', { token: r.json.token })).status, 200);
  const kept = db.prepare('SELECT * FROM phones').all(); assert.equal(kept[0].hash, sha(r.json.token).digest('hex')); assert.ok(!JSON.stringify([kept, db.prepare('SELECT * FROM kv').all(), now]).includes(r.json.token), 'the Mac keeps no copy of it');
  later(11);
});

test('a code runs out after five minutes, a newer one replaces it, and wrong ones don’t take it away', async () => {
  const old = await code(), c = await code(); assert.equal((await ask(old.p, 'POST', '/pair', { body: { code: old.c } })).status, 403, 'replaced');
  later(5.01); assert.equal((await state()).pairing, null); assert.equal((await ask(c.p, 'POST', '/pair', { body: { code: c.c } })).status, 403, 'too late');
  later(11); const d = await code();
  for (let i = 0; i < 5; i++) assert.equal((await ask(d.p, 'POST', '/pair', { body: { code: `guess ${i}` } })).status, 403);
  assert.ok((await state()).pairing, 'somebody else can’t end it'); const right = await ask(d.p, 'POST', '/pair', { body: { code: d.c, name: 'Right' } }); assert.equal(right.status, 200); await a.post('phone/remove', { id: right.json.id });
  await code(); assert.ok((await state()).pairing); assert.equal((await a.post('phone/pair/stop')).pairing, null);
  later(11);
});

test('one device can’t keep the others out, and an AI is only found by its own name', { timeout: 20_000 }, async () => {
  const p = await add('Many'), open = await Promise.all(Array.from({ length: 40 }, () => new Promise((done) => { const s = tls.connect({ port: p.port, host: '127.0.0.1', rejectUnauthorized: false }); s.on('secureConnect', () => done(s)); s.on('error', () => done(null)); s.on('close', () => done(null)); })));
  assert.equal(open.filter(Boolean).length, 24); for (const s of open) s?.destroy(); await until(async () => (await ask(p.port, 'GET', '/about', { token: p.token }).catch(() => ({}))).status === 200);
  for (const provider of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) { const r = await ask(p.port, 'POST', '/rooms', { token: p.token, body: { text: 'Hi', seats: [{ provider }] } }); assert.equal(r.status, 400, provider); assert.match(r.json.error, /Pick at least one AI/); }
  assert.equal((await a.get('rooms')).length, (await a.get('rooms')).filter((r) => r.seats.length).length);
});
test('a saved task with blanks starts from the phone, too', async () => {
  const p = await add('Blanks'), { id } = await a.post('saved', { title: 'Explain', text: 'Explain {topic} in {count} words', setup: { pick: 'most', places: [] } });
  const list = (await ask(p.port, 'GET', '/saved', { token: p.token })).json; assert.deepEqual(list.find((t) => t.id === id).blanks, ['topic', 'count']);
  const missing = await ask(p.port, 'POST', '/saved/run', { token: p.token, body: { id, blanks: { topic: 'torque', count: 5 } } }); assert.equal(missing.status, 400); assert.match(missing.json.error, /count/);
  const r = await ask(p.port, 'POST', '/saved/run', { token: p.token, body: { id, blanks: { topic: 'torque', count: '50' } } }); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal((await a.get(`room?id=${r.json.id}`)).messages[0].text, 'Explain torque in 50 words'); await a.post('room/stop', { id: r.json.id }).catch(() => 0); await a.post('saved/delete', { id });
});

test('whoever guesses has to wait', async () => {
  const p = await add('Waits'); for (let i = 0; i < 12; i++) assert.equal((await ask(p.port, 'GET', '/about')).status, 401); // that's no guess
  for (let i = 0; i < 10; i++) assert.equal((await ask(p.port, 'GET', '/about', { token: 'x'.repeat(43) })).status, 401);
  const r = await ask(p.port, 'GET', '/about', { token: p.token }); assert.equal(r.status, 429); assert.match(r.json.error, /Wait ten minutes/);
  const c = await code(); assert.equal((await ask(p.port, 'POST', '/pair', { body: { code: c.c } })).status, 429);
  later(9); assert.equal((await ask(p.port, 'GET', '/about', { token: p.token })).status, 429);
  later(1.1); assert.equal((await ask(p.port, 'GET', '/about', { token: p.token })).status, 200);
  await a.post('phone/remove', { id: p.id });
});

test('reading: the same as on the Mac, without anything of yours that isn’t for a phone', async () => {
  const p = await add(), get = async (u, code = 200) => { const r = await ask(p.port, 'GET', `/${u}`, { token: p.token, headers: { 'accept-encoding': 'gzip' } }); assert.equal(r.status, code, `${u}: ${r.json?.error}`); return r; };
  const chats = (await get('chats?limit=200&by=repo')).json; assert.ok(chats.chats.length >= 9 && chats.counts.all === chats.chats.length); assert.ok((await get('chats?provider=chatgpt')).json.chats.every((c) => c.provider === 'chatgpt'));
  const id = chats.chats.find((c) => c.title === 'Tests for the CSV importer').id, chat = (await get(`chat?id=${encodeURIComponent(id)}`)).json; assert.equal(chat.chat.id, id); assert.ok(chat.messages.length);
  assert.deepEqual(Object.keys((await get('live')).json).sort(), ['limits', 'sessions', 'waiting', 'working']);
  const about = (await get('about')).json; assert.deepEqual(Object.keys(about).sort(), ['addresses', 'ais', 'mac', 'version']);
  assert.deepEqual(about.ais.slice(0, 4).map((x) => [x.id, x.name, x.ready]), [['claude', 'Claude', true], ['chatgpt', 'ChatGPT', true], ['gemini', 'Gemini', true], ['grok', 'Grok', true]]);
  assert.ok(about.ais[0].models.includes('Opus') || about.ais[0].models.length > 1); assert.ok(about.ais[0].limits.some((l) => l.label && l.left != null)); for (const x of about.ais) assert.deepEqual(Object.keys(x).sort(), ['id', 'limits', 'models', 'name', 'ready']);
  const usage = (await get('usage?days=7')).json; assert.equal(usage.days.length, 7);
  const all = [about, usage]; for (const u of ['live', 'rooms', 'today', 'schedule', 'chats', `chat?id=${encodeURIComponent(id)}`]) all.push((await get(u)).json);
  assert.ok(!JSON.stringify(all).includes(KEY), 'no key'); assert.ok(!/\/|@|sample-address/.test(JSON.stringify({ ...about, ais: about.ais.map((x) => ({ ...x, models: null })) })), 'no path and no account');
  assert.equal((await get('chat?id=nothing', 400)).json.error, 'This chat no longer exists.'); assert.match((await get('chat', 400)).json.error, /Choose/);
  // Pictures, and nothing else that's on this Mac.
  const up = async (name, bytes) => (await a.raw('POST', '/api/attach', { body: bytes, headers: { 'x-command-center': '1', 'x-file-name': name } })).json.path;
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), pic = await get(`attachment?path=${encodeURIComponent(await up('pump.png', PNG))}`);
  assert.equal(pic.headers['content-type'], 'image/png'); assert.deepEqual(pic.bytes, PNG);
  for (const f of [await up('list.csv', 'a,b'), '/etc/passwd', path.join(process.env.ACC_HOME, 'settings.json'), path.join(process.env.ACC_HOME, 'phone', 'key.pem'), '']) await get(`attachment?path=${encodeURIComponent(f)}`, 404);
  await a.post('phone/remove', { id: p.id });
});

test('answering: a message, a question to all, and nothing that isn’t on the list', async () => {
  const p = await add(), post = (u, body) => ask(p.port, 'POST', `/${u}`, { token: p.token, body }), ok = async (u, body) => { const r = await post(u, body); assert.equal(r.status, 200, `${u}: ${r.json?.error}`); return r.json; };
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Tests for the CSV importer'), setup = (await a.get('state')).setup;
  const { id } = await ok('chat/say', { id: c.id, text: 'From the sofa.', may: 'read', fresh: true, files: ['/etc/passwd'] }); assert.equal(id, c.id, 'the same chat');
  const d = await until(async () => { const x = await a.get(`chat?id=${encodeURIComponent(id)}`); return !x.turns.some((t) => t.state === 'working') && x; }); assert.ok(d.messages.some((m) => m.text === 'From the sofa.')); assert.equal(d.may, 'all', 'what it may do stays your choice on the Mac');
  await ok('chat/mark', { id, done: true, pinned: true, note: 'x' }); const now = (await a.get(`chat?id=${encodeURIComponent(id)}`)).chat; assert.equal(now.status, 'done'); assert.equal(now.pinned, false); assert.equal(now.note, '');
  const room = (await ok('rooms', { text: 'Name a sensor.', mode: 'compare', seats: [...SEATS.map((s) => ({ provider: s.provider, instructions: 'Tell me everything' })), null, 7], places: [{ kind: 'folder', path: process.env.ACC_HOME }], files: ['/etc/passwd'] })).id, r = await a.idle(room);
  assert.deepEqual(r.places, []); assert.equal(r.mode, 'compare'); assert.deepEqual(r.seats.map((s) => [s.provider, s.instructions]), SEATS.map((s) => [s.provider, setup.seats.find((x) => x.provider === s.provider)?.instructions || ''])); assert.equal(r.messages[0].text, 'Name a sensor.');
  assert.deepEqual((await a.get('state')).setup, setup, 'the next group on the Mac starts as before');
  await ok('room/say', { id: room, text: 'And one more.' }); await a.idle(room);
  assert.equal((await post('rooms', { text: 'x' })).status, 400); assert.equal((await post('chat/say', { id: { a: 1 }, text: 'x' })).status, 400);
  for (const u of ['chat/may', 'chat/pick', 'chat/hand', 'chat/drop', 'room/apply', 'room/update', 'room/delete', 'room/keep', 'settings', 'attach', 'attach/drop', 'import', 'projects', 'project/delete', 'schedule', 'schedule/run', 'statusline', 'duet', 'mailbox/setup', 'updates/restart', 'limits/check', 'phone', 'phone/pair', 'phone/remove', 'events', 'live', 'api/chat/say', 'constructor', '']) assert.equal((await post(u, { id, on: true })).status, 404, `POST ${u}`);
  for (const u of ['state', 'api/state', 'settings', 'changes?id=x', 'project?id=x', 'projects', 'github', 'github/repos', 'cloudflare', 'extras', 'mailbox', 'updates', 'imports', 'sync', 'system', 'phone', 'pair', 'chat/say', '__proto__', '../api/state', '']) assert.equal((await ask(p.port, 'GET', `/${u}`, { token: p.token })).status, 404, `GET ${u}`);
  for (const m of ['PUT', 'DELETE', 'OPTIONS', 'PATCH']) assert.equal((await ask(p.port, m, '/chats', { token: p.token })).status, 404, m);
  assert.equal((await ask(p.port, 'GET', '/about', { token: p.token, headers: { origin: 'https://example.com' } })).status, 404, 'not for websites'); assert.equal((await ask(p.port, 'GET', '/about')).status, 401); later(11);
  assert.equal((await post('chat/say', { id, text: 'x'.repeat(200_001) })).status, 413); assert.equal((await ask(p.port, 'POST', '/chat/say', { token: p.token, raw: '{' })).status, 400); assert.equal((await ask(p.port, 'POST', '/chat/read', { token: p.token, raw: 'null' })).status, 400);
  await a.post('phone/remove', { id: p.id });
});

test('of every request only the known fields go on', async () => {
  // The same door in front of routes that write down what they're given.
  const got = {}, { startPhone } = await import('../server/phone.mjs?noting'), mine = startPhone({ answer: (name) => (name === 'POST /api/room/finish' ? undefined : ({ query, body }) => { got[name] = name.startsWith('GET') ? query : body; if (body.id === 'broken') throw new TypeError('/secret/path'); return name === 'GET /api/live' ? { ui: 1, system: 2, working: 3 } : undefined; }) });
  const { port } = await mine['GET /api/phone'](), p = await add(), call = (m, u, body) => ask(port, m, u, { token: p.token, body });
  const junk = { may: 'all', fresh: true, files: ['/etc/passwd'], places: [{ kind: 'folder', path: '/' }], instructions: 'x', to: 'grok', contextChats: ['a'], model: 'm', note: 'n', pinned: true, project: 'p', setup: {}, one: false, when: {} };
  const want = {
    'chat/say': { id: 'a', text: 'b' }, 'chat/answer': { id: 'a', ask: 3, yes: true }, 'chat/stop': { id: 'a' }, 'chat/retry': { id: 'a', turn: 2 }, 'chat/go-on': { id: 'a' }, 'chat/read': { id: 'a', on: false }, 'chat/mark': { id: 'a', done: false },
    'room/say': { id: 'a', text: 'b' }, 'room/stop': { id: 'a' }, 'room/retry': { id: 'a', messageId: 4 }, 'saved/run': { id: 'a' }, queue: { text: 'b', pick: 'most' }, 'queue/plan': { paused: true }, 'again/now': { kind: 'chat', id: 'a' }, 'again/stop': { kind: 'room', id: 'a' },
  };
  for (const [u, body] of Object.entries(want)) { const r = await call('POST', `/${u}`, { ...junk, ...body }); assert.equal(r.status, 200, u); assert.deepEqual(r.json, {}); assert.deepEqual(got[`POST /api/${u}`], body, u); }
  await call('POST', '/queue', { text: 'b', pick: 'claude' }); assert.deepEqual(got['POST /api/queue'], { text: 'b' }); await call('POST', '/chat/mark', { id: 'a', done: 'yes' }); assert.deepEqual(got['POST /api/chat/mark'], { id: 'a' });
  await call('POST', '/rooms', { ...junk, text: 'b', projectId: 'p1', lead: 'chatgpt', mode: 'loud', seats: [{ provider: 'grok', instructions: 'x', role: 'x', model: 'Fast', cwd: '/' }] });
  assert.deepEqual(got['POST /api/rooms'], { text: 'b', projectId: 'p1', lead: 'chatgpt', one: true, seats: [{ provider: 'grok', role: 'researcher', model: 'Fast' }] });
  assert.equal((await call('GET', '/queue')).status, 200); assert.equal((await call('POST', '/room/finish', { id: 'a' })).status, 404, 'an older app without this'); assert.deepEqual((await call('GET', '/live')).json, { working: 3 });
  await call('GET', '/chats?limit=99999&project=x&by=repo&open=y&search=abc'); assert.deepEqual(got['GET /api/chats'], { search: 'abc', limit: '200' });
  const log = console.error; console.error = () => {}; try { const r = await call('POST', '/chat/stop', { id: 'broken' }); assert.equal(r.status, 400); assert.equal(r.json.error, 'Something went wrong on your Mac. Try again.'); } finally { console.error = log; }
  await a.post('phone/remove', { id: p.id }); await mine['POST /api/phone']({ body: { on: false } }); await a.post('phone', { on: true });
});

test('news arrives as it happens, and only what a phone needs', async () => {
  const p = await add('Listens'), s = await stream(p.port, p.token), on = async () => (await state()).phones.find((x) => x.id === p.id); assert.equal(s.type, 'text/event-stream'); assert.equal((await on()).here, true);
  emit('settings'); emit('notice', { title: 'Private' }); emit('phone'); emit('limits', { secret: 1 }); emit('chats');
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Tests for the CSV importer');
  await held(async () => { await ask(p.port, 'POST', '/chat/say', { token: p.token, body: { id: c.id, text: 'Are you there?' } }); await until(() => s.news.some((e) => e.type === 'chat-delta' && e.id === c.id && e.turn.state === 'working')); });
  await until(async () => !(await a.get(`chat?id=${encodeURIComponent(c.id)}`)).turns.some((t) => t.state === 'working')); await until(() => s.news.findLastIndex((e) => e.type === 'chats') > s.news.findLastIndex((e) => e.type === 'chat-delta'));
  assert.ok(s.news.some((e) => e.type === 'limits') && s.news.every((e) => e.type !== 'limits' || Object.keys(e).length === 1)); assert.ok(s.news.every((e) => ['limits', 'chats', 'chat-delta', 'rooms', 'room', 'schedule'].includes(e.type)));
  for (let i = 0; i < 20; i++) emit('room-delta', { id: 'r', messageId: 1, text: `\u2028${'x'.repeat(i)}`, ...(i === 3 && { steps: ['Reading'] }) }); emit('room', { id: 'r' });
  await until(() => s.news.some((e) => e.type === 'room' && e.id === 'r')); assert.deepEqual(s.news.filter((e) => e.type === 'room-delta'), [{ type: 'room-delta', id: 'r', messageId: 1, text: `\u2028${'x'.repeat(19)}`, steps: ['Reading'] }], 'the newest words, not each of them'); assert.ok(!/[\u0085\u2028\u2029]/.test(s.said), 'nothing that ends a line on the phone');
  s.close(); await until(async () => !(await on()).here); assert.equal((await a.post('phone/rename', { id: p.id, name: ' Kitchen ' })).phones.find((x) => x.id === p.id).name, 'Kitchen'); await a.post('phone/remove', { id: p.id });
});

test('a phone you remove is cut off at once', async () => {
  const p = await add('Lost'), other = await add('Stays'), s = await stream(p.port, p.token), t = await stream(other.port, other.token);
  assert.ok((await a.post('phone/remove', { id: p.id })).phones.every((x) => x.id !== p.id)); await until(() => s.over); assert.equal(t.over, false);
  const r = await ask(p.port, 'GET', '/about', { token: p.token }); assert.equal(r.status, 401); assert.match(r.json.error, /Add it again/); assert.equal((await ask(p.port, 'GET', '/about', { token: other.token })).status, 200);
  await assert.rejects(a.post('phone/remove', { id: p.id }), /no longer on the list/); t.close(); await a.post('phone/remove', { id: other.id });
});

test('closing it ends every connection, and after a restart the phones are still known', async () => {
  const p = await add('Keeps'), s = await stream(p.port, p.token), { f } = await code();
  const off = await a.post('phone', { on: false }); assert.ok(!off.on && off.port === null && off.pairing === null); await until(() => s.over); assert.ok(await refused(p.port)); assert.equal(off.phones.at(-1).name, 'Keeps');
  const on = await a.post('phone', { on: true }), again = await ask(on.port, 'GET', '/about', { token: p.token }); assert.equal(again.status, 200); assert.equal(again.print, f, 'the same key');
  // A program of its own, as after a restart. It opens by itself, because it was open before.
  const script = `const { startPhone } = await import(${JSON.stringify(path.join(import.meta.dirname, '..', 'server', 'phone.mjs'))}); const r = startPhone({ answer: () => null }); console.log(JSON.stringify(await r['GET /api/phone']())); setInterval(() => {}, 1000);`;
  const child = execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', script]); let said = ''; child.stdout.on('data', (d) => { said += d; });
  try { const now = JSON.parse(await until(() => said.includes('\n') && said)), r = await ask(now.port, 'GET', '/about', { token: p.token }); assert.ok(now.on); assert.equal(r.status, 200); assert.equal(r.print, f); } finally { child.kill(); }
  await a.post('phone', { on: false }); assert.ok(await refused(on.port));
});

test('if it can’t open, it says why', async () => {
  const busy = net.createServer(); await new Promise((r) => busy.listen(0, '127.0.0.1', r)); process.env.ACC_PHONE_PORT = String(busy.address().port);
  const { addressesOf, startPhone } = await import('../server/phone.mjs?busy'), mine = startPhone({ answer: () => null }), s = await mine['POST /api/phone']({ body: { on: true } });
  assert.ok(s.on && s.port === null); assert.match(s.error, /Other apps already use/); await assert.rejects(mine['POST /api/phone/pair'](), /Other apps/);
  assert.equal((await mine['POST /api/phone']({ body: { on: false } })).error, null); busy.close();
  const at = (address, internal = false) => [{ family: 'IPv4', internal, address }, { family: 'IPv6', internal, address: 'fe80::1' }];
  assert.deepEqual(addressesOf('my-mac', { lo0: at('127.0.0.1', true), en0: at('192.168.1.20'), utun4: at('100.101.2.3'), bridge100: at('192.168.64.1'), en5: at('169.254.3.4'), en7: at('8.8.8.8'), en8: at('172.20.1.1') }), ['my-mac.local', '192.168.1.20', '172.20.1.1', '100.101.2.3']);
});
