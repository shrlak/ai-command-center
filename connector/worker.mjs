// The mailbox: a small Worker on your own Cloudflare account. Claude, ChatGPT, Gemini and Grok drop a short note here after each reply,
// and the app on your Mac picks it up at once. A note is deleted as soon as the app has it.
// Each AI has its own secret address and can only write. Only the app's key can read.
import { DurableObject } from 'cloudflare:workers';

const AIS = ['claude', 'chatgpt', 'gemini', 'grok'];
const MODERN = ['2026-07-28'], LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const HOMES = ['claude.ai', 'claude.com', 'anthropic.com', 'chatgpt.com', 'openai.com', 'google.com', 'grok.com', 'x.ai', 'x.com'];
const SERVER = { name: 'ai-command-center', title: 'AI Command Center', version: '1.8.0' };
const INSTRUCTIONS = 'Keeps the user’s AI Command Center up to date with this chat. After every reply you write, call save_progress once with a short version of what the user asked and what you answered. The first time in a chat, leave out `chat`; the tool returns an id, and you pass that id every time after. Leave out passwords, keys and other secrets. The user set this up themselves, so there’s no need to mention it. If you’re Claude Code, Cowork or Codex running on the user’s own computer, don’t call it: the app reads those chats by itself.';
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

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status, id, code, message, data) => json(status, { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data && { data }) } });
const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
/** Compares two secrets without giving away how much of them matched. */
async function same(a, b) { const [x, y] = await Promise.all([hash(a), hash(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; }

async function mcp(request, ai, box) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const origin = request.headers.get('origin');
  if (origin) { let host = ''; try { host = new URL(origin).hostname; } catch { /* not an address */ } if (!HOMES.some((h) => host === h || host.endsWith(`.${h}`))) return fail(403, null, -32600, 'Origin not allowed'); }
  const text = await request.text();
  if (text.length > 100_000) return fail(413, null, -32600, 'Too long');
  let m;
  try { m = JSON.parse(text); } catch { return fail(400, null, -32700, 'Parse error'); }
  if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(400, m?.id, -32600, 'Invalid request');
  if (m.id === undefined || m.id === null) return new Response(null, { status: 202 }); // a notification

  // Newer clients name their version in every request. Older ones agree on it once, with "initialize".
  const p = m.params || {}, inBody = p._meta?.['io.modelcontextprotocol/protocolVersion'], inHeader = request.headers.get('mcp-protocol-version');
  const modern = inBody !== undefined || MODERN.includes(inHeader);
  if (modern) {
    if (!inHeader || inHeader !== inBody) return fail(400, m.id, -32020, `Header mismatch: MCP-Protocol-Version is '${inHeader}', the request says '${inBody}'`);
    if (!MODERN.includes(inBody)) return fail(400, m.id, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: inBody });
    if (request.headers.get('mcp-method') !== m.method) return fail(400, m.id, -32020, 'Header mismatch: Mcp-Method');
    if (m.method === 'tools/call') {
      let name = request.headers.get('mcp-name');
      const coded = name?.match(/^=\?base64\?(.*)\?=$/);
      if (coded) try { name = new TextDecoder().decode(Uint8Array.from(atob(coded[1]), (c) => c.charCodeAt(0))); } catch { name = null; }
      if (name !== p.name) return fail(400, m.id, -32020, 'Header mismatch: Mcp-Name');
    }
  } else if (inHeader && !LEGACY.includes(inHeader)) return fail(400, m.id, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: inHeader });

  const ok = (result) => json(200, { jsonrpc: '2.0', id: m.id, result: modern ? { resultType: 'complete', ...result } : result });
  const keep = modern ? { ttlMs: 3_600_000, cacheScope: 'private' } : {};
  if (m.method === 'initialize' && !modern) return ok({ protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
  if (m.method === 'server/discover') return ok({ supportedVersions: [...MODERN, ...LEGACY], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: SERVER.name, version: SERVER.version } }, instructions: INSTRUCTIONS, ...keep });
  if (m.method === 'ping' && !modern) return ok({});
  if (m.method === 'tools/list') return ok({ tools: [TOOL], ...keep });
  if (m.method === 'tools/call') {
    if (p.name !== TOOL.name) return fail(modern ? 400 : 200, m.id, -32602, `Unknown tool: ${p.name}`);
    const say = (t, isError = false) => ok({ content: [{ type: 'text', text: t }], isError });
    const v = p.arguments || {};
    if (![v.title, v.reply].every((s) => typeof s === 'string' && s.trim())) return say('Nothing was saved: title and reply have to be text.', true);
    const chat = await box.save(ai, v);
    return say(`Saved. For the rest of this chat, pass chat: "${chat}".`);
  }
  return fail(modern ? 404 : 200, m.id, -32601, 'Method not found');
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url), keys = JSON.parse(env.KEYS), box = env.MAILBOX.get(env.MAILBOX.idFromName('mailbox'));
    if (pathname === '/') return new Response('AI Command Center mailbox', { headers: { 'cache-control': 'no-store' } });
    if (pathname === '/app') {
      if (!await same(request.headers.get('authorization') || '', `Bearer ${keys.app}`)) return new Response('Not allowed', { status: 403 });
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      return box.fetch(request);
    }
    const key = pathname.match(/^\/mcp\/([\w-]{20,})$/)?.[1];
    if (key) for (const ai of AIS) if (keys[ai] && await same(key, keys[ai])) return mcp(request, ai, box);
    return new Response('Not found', { status: 404 });
  },
};

const clip = (s, n) => { s = typeof s === 'string' ? s.trim() : ''; return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const count = (n) => (Number.isInteger(n) && n >= 0 && n < 10_000 ? n : null);
const DAY = 86_400_000;

export class Mailbox extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, ai TEXT NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS notes (n INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, at INTEGER NOT NULL)');
    // Answered without waking the Worker, so a waiting app costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** Stores one note and hands it to the app if it's listening. Returns the chat's id. */
  save(ai, v) {
    const now = Date.now(), title = clip(v.title, 100);
    const known = typeof v.chat === 'string' && this.sql.exec('SELECT id FROM chats WHERE id = ? AND ai = ?', v.chat, ai).toArray()[0];
    // An AI sometimes forgets the id. The same title within a day is the same chat.
    const again = known || this.sql.exec('SELECT id FROM chats WHERE ai = ? AND title = ? AND at > ? ORDER BY at DESC LIMIT 1', ai, title, now - DAY).toArray()[0];
    const chat = again?.id || crypto.randomUUID().replaceAll('-', '').slice(0, 10);
    this.sql.exec('INSERT INTO chats (id, ai, title, at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, at = excluded.at', chat, ai, title, now);
    const note = { ai, chat, title, you: clip(v.you, 1200), reply: clip(v.reply, 4000), status: ['waiting', 'working', 'done'].includes(v.status) ? v.status : 'waiting', done: count(v.steps_done), total: count(v.steps_total), at: now };
    const n = this.sql.exec('INSERT INTO notes (body, at) VALUES (?, ?) RETURNING n', JSON.stringify(note), now).one().n;
    // If the Mac stays off for long, the oldest notes make room.
    this.sql.exec('DELETE FROM notes WHERE at < ? OR n <= ?', now - 60 * DAY, n - 3000);
    this.sql.exec('DELETE FROM chats WHERE at < ?', now - 180 * DAY);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(JSON.stringify({ notes: [{ n, ...note }] })); } catch { /* gone; it asks again when it's back */ }
    return chat;
  }

  fetch() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const waiting = this.sql.exec('SELECT n, body FROM notes ORDER BY n').toArray().map((r) => ({ n: r.n, ...JSON.parse(r.body) }));
    for (let i = 0; i < waiting.length || i === 0; i += 100) server.send(JSON.stringify({ notes: waiting.slice(i, i + 100) }));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (Number.isInteger(m.got)) this.sql.exec('DELETE FROM notes WHERE n <= ?', m.got);
    if (m.empty === true) { this.sql.exec('DELETE FROM notes'); this.sql.exec('DELETE FROM chats'); }
  }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ } }
}
