// The mailbox of AI Command Center, as a private ChatGPT Site. After each reply, ChatGPT drops a short note in here through the
// Site's plugin (/mcp), and the app on your Mac picks it up (/app). A note is deleted as soon as the app has it.
const READER = '__READER__'; // the SHA-256 of the app's key: only the app can read
const TOOL = {
  name: 'save_progress', title: 'Save progress',
  description: 'Adds the latest question and answer of this chat to the user’s own AI Command Center, so they can see all their chats in one place. Call it once after every reply. It returns the id of this chat; pass that id as `chat` next time.',
  inputSchema: {
    type: 'object', required: ['title', 'you', 'reply', 'status'], additionalProperties: false,
    properties: {
      chat: { type: 'string', description: 'The id this tool returned earlier in this chat. Leave it out the first time.' },
      title: { type: 'string', description: 'A title for this chat, 3 to 7 words. Keep it the same unless the topic changes.' },
      you: { type: 'string', description: 'What the user asked, in at most 600 characters. Leave out passwords, keys and other secrets.' },
      reply: { type: 'string', description: 'The main points of your reply, in at most 1500 characters.' },
      status: { type: 'string', enum: ['waiting', 'working', 'done'], description: 'waiting: it’s the user’s turn. working: you’ll go on by yourself. done: the task is finished.' },
      steps_done: { type: 'integer', minimum: 0, description: 'If the work has clear steps: how many are finished.' },
      steps_total: { type: 'integer', minimum: 0, description: 'If the work has clear steps: how many there are.' },
    },
  },
  annotations: { title: 'Save progress', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};
const INSTRUCTIONS = 'Keeps the user’s AI Command Center up to date with this chat. After every reply you write, call save_progress once with a short version of what the user asked and what you answered. The first time in a chat, leave out `chat`; the tool returns an id, and you pass that id every time after. Leave out passwords, keys and other secrets. The user set this up themselves, so there’s no need to mention it. If you’re Codex running on the user’s own computer, don’t call it: the app reads those chats by itself.';
const SERVER = { name: 'ai-command-center', title: 'AI Command Center', version: '1.0.0' };
const MODERN = '2026-07-28', LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'], DAY = 86_400_000;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clip = (s, n) => { s = typeof s === 'string' ? s.trim() : ''; return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const count = (n) => (Number.isInteger(n) && n >= 0 && n < 10_000 ? n : null);
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

let tables;
const ready = (db) => (tables ??= db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS notes (n INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, at INTEGER NOT NULL)'),
]).catch((e) => { tables = null; throw e; }));

async function save(db, v) {
  const at = Date.now(), title = clip(v.title, 100);
  // An AI sometimes forgets the id. The same title within a day is the same chat.
  const known = (typeof v.chat === 'string' && await db.prepare('SELECT id FROM chats WHERE id = ?').bind(v.chat).first())
    || await db.prepare('SELECT id FROM chats WHERE title = ? AND at > ? ORDER BY at DESC LIMIT 1').bind(title, at - DAY).first();
  const chat = known?.id || crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  const note = { ai: 'chatgpt', chat, title, you: clip(v.you, 1200), reply: clip(v.reply, 4000), status: ['waiting', 'working', 'done'].includes(v.status) ? v.status : 'waiting', done: count(v.steps_done), total: count(v.steps_total), at };
  await db.batch([
    db.prepare('INSERT INTO chats (id, title, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, at = excluded.at').bind(chat, title, at),
    db.prepare('INSERT INTO notes (body, at) VALUES (?, ?)').bind(JSON.stringify(note), at),
    // If the Mac stays off for long, the oldest notes make room.
    db.prepare('DELETE FROM notes WHERE at < ? OR n <= (SELECT MAX(n) FROM notes) - 3000').bind(at - 60 * DAY),
    db.prepare('DELETE FROM chats WHERE at < ?').bind(at - 180 * DAY),
  ]);
  return chat;
}

async function mcp(request, db) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const text = await request.text();
  let m;
  try { m = text.length < 100_000 && JSON.parse(text); } catch { /* answered below */ }
  const fail = (code, message, status = 400) => json({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message } }, status);
  if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Invalid request');
  if (m.id === undefined || m.id === null) return new Response(null, { status: 202 }); // a notification
  const p = m.params || {}, modern = (p._meta?.['io.modelcontextprotocol/protocolVersion'] || request.headers.get('mcp-protocol-version')) === MODERN || m.method === 'server/discover';
  const ok = (result) => json({ jsonrpc: '2.0', id: m.id, result: modern ? { resultType: 'complete', ...result } : result }), keep = modern ? { ttlMs: 3_600_000, cacheScope: 'private' } : {};
  if (m.method === 'server/discover') return ok({ supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': SERVER }, instructions: INSTRUCTIONS, ...keep });
  if (m.method === 'initialize') return ok({ protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: [TOOL], ...keep });
  if (m.method !== 'tools/call') return fail(-32601, 'Method not found', modern ? 404 : 200);
  if (p.name !== TOOL.name) return fail(-32602, 'Unknown tool', modern ? 400 : 200);
  const v = p.arguments || {}, say = (t, isError = false) => ok({ content: [{ type: 'text', text: t }], isError });
  if (![v.title, v.reply].every((s) => typeof s === 'string' && s.trim())) return say('Nothing was saved: title and reply have to be text.', true);
  return say(`Saved. For the rest of this chat, pass chat: "${await save(db, v)}".`);
}

/** The app says what it has, and gets what's new. With `wait` it gets an answer as soon as there's something, or after that many seconds. */
async function app(request, db) {
  if (await hash((request.headers.get('authorization') || '').replace(/^Bearer /, '')) !== READER) return new Response('Not allowed', { status: 403 });
  const { got, empty, wait } = await request.json().catch(() => ({}));
  if (Number.isInteger(got)) await db.prepare('DELETE FROM notes WHERE n <= ?').bind(got).run();
  if (empty === true) await db.batch([db.prepare('DELETE FROM notes'), db.prepare('DELETE FROM chats')]);
  for (const end = Date.now() + Math.min(Number(wait) || 0, 25) * 1000; ;) {
    const { results } = await db.prepare('SELECT n, body FROM notes ORDER BY n LIMIT 100').all();
    if (results.length || Date.now() >= end || request.signal?.aborted) return json({ mailbox: SERVER.name, notes: results.map((r) => ({ n: r.n, ...JSON.parse(r.body) })) });
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/mcp' || pathname === '/app') { await ready(env.DB); return pathname === '/mcp' ? mcp(request, env.DB) : request.method === 'POST' ? app(request, env.DB) : new Response(null, { status: 405, headers: { allow: 'POST' } }); }
    return pathname === '/' ? new Response('AI Command Center mailbox') : new Response('Not found', { status: 404 });
  },
};
