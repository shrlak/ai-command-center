// Is every chat in the app, with every message? Compares what the AI tools keep on this computer with what the app shows.
//   node tools/check.mjs                 asks the app that's running
//   node tools/check.mjs --copy          first starts this version on a copy of the app's data, to try it before it's installed
//   node tools/check.mjs --copy --add f  the copy also takes in the export f; --add can be there more than once
//   node tools/check.mjs --copy --cloud 20  it also waits until 20 of the cloud's chats are here with their messages
//   node tools/check.mjs --why           says what kind of message is missing or different, never what's in it
// It reads the tools' files with its own few lines, so a mistake in the app's code can't hide itself. It changes nothing in your
// chats and prints only numbers and the names of models.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.removeAllListeners('warning'); // Node's notice about its built-in database means nothing here

const H = os.homedir(), E = process.env, START = Date.now(), options = (name) => process.argv.filter((_, i) => process.argv[i - 1] === name), option = (name) => options(name)[0];
const DATA = E.ACC_HOME || path.join(H, '.ai-command-center'), PORT = Number(E.PORT) || 4820;
const CLAUDE = E.CLAUDE_CONFIG_DIR || path.join(H, '.claude'), CLAUDE_APP = E.ACC_CLAUDE_APP_DIR || path.join(H, 'Library', 'Application Support', 'Claude');
const CODEX = E.CODEX_HOME || path.join(H, '.codex'), ANTIGRAVITY = E.ACC_AGY_DIR || path.join(H, '.gemini', 'antigravity-cli');
const GROK = E.GROK_HOME || path.join(H, '.grok'), HOSTED = path.join(GROK, 'agent-host', 'sessions');
const own = path.join(DATA, 'scratch'); // where the app itself asks the tools something, and where a copy lies
const folderOf = (p) => p.replace(/[^a-z\d]/gi, '-'), ours = (name) => [own, real(own)].some((p) => name.startsWith(folderOf(p))); // Claude Code names a folder after the place it ran in

function real(p) { try { return fs.realpathSync(p); } catch { return p; } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), after = () => `${Math.round((Date.now() - START) / 1000)} s`;
const ask = (what, port) => new Promise((ok, no) => {
  http.get({ host: '127.0.0.1', port, path: `/api/${what}`, headers: { host: `localhost:${port}` } }, (r) => {
    let s = ''; r.setEncoding('utf8').on('data', (d) => { s += d; }).on('end', () => { try { ok(JSON.parse(s)); } catch (e) { no(e); } });
  }).on('error', no);
});
const add = (o, key, n = 1) => { o[key] = (o[key] || 0) + n; };
const squash = (s) => s.replace(/\s+/g, ' ').trim();

// ---- What the tools have stored ----
const inside = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
/** All files in a folder and at most `deep` levels below it. */
const below = (dir, deep, want) => inside(dir).flatMap((e) => { const p = path.join(dir, e.name); return e.isDirectory() ? (deep ? below(p, deep - 1, want) : []) : want.test(e.name) ? [p] : []; });
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function lines(file) {
  let data; try { data = fs.readFileSync(file); } catch { return []; }
  if (file.endsWith('.zst')) data = zlib.zstdDecompressSync(data);
  const out = [];
  for (let from = 0, to; from < data.length; from = to + 1) {
    to = data.indexOf(10, from); if (to < 0) to = data.length;
    try { if (to > from) out.push(JSON.parse(data.toString('utf8', from, to))); } catch { /* a damaged line, or one that's being written right now */ }
  }
  return out;
}
/** What a tool writes into a chat itself starts with a tag or one of these lines. */
const byTool = (text) => /^\s*(<\/?[a-z][\w-]*|\[Request interrupted|# AGENTS\.md|No response requested\.?\s*$|$)/i.test(text);
const count = { queued: 0, frames: 0, asked: 0 };
/** What kind of line a message comes from: the names of its fields, how long it is and the shape of its first characters. No words. */
const formOf = (d, text) => `${Object.keys(d).filter((k) => !/^(uuid|parentUuid|timestamp|sessionId|session_id|version|cwd|gitBranch|requestId|slug)$/.test(k)).join()} ${text.length} ${text.slice(0, 12).replace(/\p{L}/gu, 'a').replace(/\d/g, '0').replace(/\s/g, ' ')}`;

function fromClaude(file) {
  const said = [];
  for (const d of lines(file)) {
    if (d.cwd && `${d.cwd}/`.startsWith(`${own}/`)) return null;
    if (d.isSidechain || d.isMeta || d.isCompactSummary) continue;
    const queued = d.type === 'attachment' && d.attachment?.type === 'queued_command' ? d.attachment : null; // written while Claude was at work
    if (queued ? queued.isMeta || (queued.commandMode || 'prompt') !== 'prompt' || (queued.origin?.kind || 'human') !== 'human' : d.type !== 'user' && d.type !== 'assistant') continue;
    const c = queued ? queued.prompt : d.message?.content, parts = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c.filter(Boolean) : [];
    const text = parts.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n\n');
    const files = !parts.some((p) => p.type === 'tool_result') && parts.some((p) => p.type === 'image' || p.type === 'document');
    if (queued) count.queued += 1;
    if (text.trim() || files) said.push({ uuid: d.uuid, role: queued ? 'user' : d.type, ts: Date.parse(d.timestamp) || null, text, files, form: () => formOf(d, text) });
  }
  return said;
}
function fromCodex(file) {
  const rows = lines(file), info = rows.find((d) => d.type === 'session_meta')?.payload;
  if (!info || info.thread_source === 'subagent' || (info.source && typeof info.source === 'object')) return null;
  const said = [];
  for (const { type, payload: p, timestamp } of rows) {
    if (type !== 'response_item' || p?.type !== 'message' || !/^(user|assistant)$/.test(p.role)) continue;
    const parts = (p.content || []).filter((c) => /text$/.test(c.type) && c.text).map((c) => c.text), yours = parts.filter((t) => !byTool(t)), files = (p.content || []).some((c) => c.type === 'input_image');
    if (parts.length || files) said.push({ role: p.role, ts: Date.parse(timestamp) || null, text: (yours.length ? yours : parts).join('\n\n'), files, form: () => formOf({ ...p, ...Object.fromEntries((p.content || []).map((c, i) => [`${c.type}${i}`, 1])) }, parts.join('\n\n')) });
  }
  return { id: info.id, said };
}
const fromAntigravity = (id) => lines(path.join(ANTIGRAVITY, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'))
  .filter((d) => /^(USER_INPUT|PLANNER_RESPONSE)$/.test(d.type) && typeof d.content === 'string' && d.content.trim())
  .map((d) => ({ role: d.type === 'USER_INPUT' ? 'user' : 'assistant', ts: Date.parse(d.created_at) || null, text: /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(d.content)?.[1] ?? d.content }));
/** The old Grok keeps what it was told in a second file, which the app doesn't read. Only what you wrote carries a number. */
const fromGrok = (dir) => lines(path.join(dir, 'chat_history.jsonl')).filter((d) => (d.type === 'user' ? Number.isInteger(d.prompt_index) : d.type === 'assistant')).map((d) => {
  const text = typeof d.content === 'string' ? d.content : (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n\n');
  return { role: d.type, ts: null, text: /<user_query>\n?([\s\S]*?)\n?<\/user_query>/.exec(text)?.[1] ?? text };
}).filter((m) => m.text.trim());
/** The new Grok says itself what was said in its chats. */
async function fromNewGrok(each) {
  const kept = inside(HOSTED).filter((e) => fs.existsSync(path.join(HOSTED, e.name, 'grok-last-active-at'))).map((e) => e.name);
  if (!kept.length) return;
  const bin = [json(path.join(DATA, 'settings.json'))?.binPaths?.grok, path.join(GROK, 'bin', 'grok'), path.join(H, '.local', 'bin', 'grok')].find((f) => f && fs.existsSync(f)) || 'grok';
  const talk = spawn(bin, ['agent', '--no-leader', 'stdio'], { cwd: own, stdio: ['pipe', 'pipe', 'ignore'] }), open = new Map(); let rest = '', n = 0;
  const over = () => { for (const { no } of open.values()) no(new Error('Grok stopped answering.')); open.clear(); };
  talk.on('error', over).on('close', over); talk.stdin.on('error', over);
  talk.stdout.setEncoding('utf8').on('data', (d) => {
    const all = (rest + d).split('\n'); rest = all.pop();
    for (const l of all) { let m; try { m = JSON.parse(l); } catch { continue; } const q = open.get(m.id); if (!q || m.method) continue; open.delete(m.id); if (m.error) q.no(new Error(m.error.message)); else q.ok(m.result?.result ?? m.result ?? {}); }
  });
  const say = (method, params) => new Promise((ok, no) => { open.set(++n, { ok, no }); talk.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  try {
    await say('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    const listed = new Map(((await say('_x.ai/session/list', { limit: 100_000 })).sessions || []).map((c) => [c.sessionId, c]));
    for (const sid of kept) {
      const about = json(path.join(HOSTED, sid, 'meta.json')), cwd = listed.get(sid)?.cwd || about?.workspacePaths?.[0], said = [];
      if (!cwd || /^subagent/.test(listed.get(sid)?.sessionKind)) continue;
      let last = '';
      for (let at = 0, p; !p || p.hasMore; at += p.updates.length) {
        p = await say('_x.ai/session/updates', { sessionId: sid, cwd, offset: at, limit: 200 });
        if (!p.updates?.length) break;
        for (const { params } of p.updates) {
          const u = params?.update, kind = u?.sessionUpdate, turn = `${kind}${kind === 'user_message_chunk' ? u._meta?.promptIndex : ''}`, text = u?.content?.type === 'text' ? u.content.text : '';
          if (/^(user|agent)_message_chunk$/.test(kind) && !u._meta?.hideFromScrollback) { if (turn !== last) said.push({ role: kind.startsWith('user') ? 'user' : 'assistant', ts: params._meta?.agentTimestampMs || null, text: '' }); said.at(-1).text += text; }
          last = turn;
        }
      }
      await each(sid, said.filter((m) => m.text.trim()));
    }
  } finally { talk.kill(); }
}

// ---- One chat against the other ----
const FRAME = /<\/?(image|audio|heartbeat|objective|system-reminder|task-notification|command-name|local-command-stdout)\b|^# Files mentioned by the user|^## My request/m, ATTACHED = /(^|\n\n)Attached: [^\n]*$/;
/** The app leaves out what a tool wrote around your words, and names what you attached. Everything else has to be there. */
function agrees(m, text) {
  const shown = squash(text.replace(ATTACHED, '')), stored = squash(m.text);
  if (m.files && !ATTACHED.test(text) && !/\[Image #\d+\]/.test(stored)) return false;
  if (!shown.split(' ').every((w) => stored.includes(w))) return false;
  return /<[a-z][\w-]*[ >]|^# /i.test(stored) || shown.length >= stored.length * 0.98;
}
async function comparison(port) {
  const shown = new Map(), known = new Set(), totals = {}, odd = [], forms = [];
  for (let at = 0, r; !r || r.chats.length === 200; at += 200) { r = await ask(`chats?limit=200&offset=${at}`, port); for (const c of r.chats) shown.set(c.id, c); }
  const messages = async (id) => { const all = []; for (let r; !r || r.more;) { r = await ask(`chat?id=${encodeURIComponent(id)}${r ? `&before=${r.messages[0].seq}` : ''}`, port); all.unshift(...r.messages); } return all; };
  async function compare(source, id, said) {
    const real = said.filter((m) => m.files || !byTool(m.text));
    if (!real.length && !shown.has(id)) return; // nobody said anything in there
    // When a chat goes on in a new file, Claude copies what was said before. The copies of a message count as one.
    const each = [...Map.groupBy(real, (m) => m.uuid || m).values()];
    const t = (totals[source] ??= { chats: 0, complete: 0, messages: 0 }); t.chats += 1; t.messages += each.length; known.add(id);
    if (!shown.has(id)) { odd.push({ source, what: 'not in the app', messages: each.length }); return; }
    const have = await messages(id), used = new Set(), texts = new Set(have.map((m) => m.role + squash(m.text))); let missing = 0, different = 0;
    for (const copies of each) {
      let best = null;
      for (const m of copies) {
        const same = have.filter((x) => x.role === m.role && x.ts === m.ts && !used.has(x.seq)), one = same.find((x) => agrees(m, x.text)) || same[0], ok = !!one && agrees(m, one.text);
        if (one && (!best || (ok && !best.ok))) best = { m, one, ok };
      }
      if (best) used.add(best.one.seq);
      if (best?.ok || (!best && copies.some((m) => texts.has(m.role + squash(m.text))))) continue;
      if (best) different += 1; else missing += 1;
      const m = best?.m || copies[0], one = best?.one;
      if (forms.length < 60) forms.push({ source, what: one ? 'different' : 'missing', copies: copies.length, role: m.role, form: m.form?.(), ...(one && { shown: one.text.length, stored: m.text.length, sameUntil: [...squash(m.text)].findIndex((c, i) => c !== squash(one.text)[i]) }) });
    }
    count.frames += have.filter((m) => m.role === 'user' && FRAME.test(m.text)).length;
    if (missing || different) odd.push({ source, what: 'not the same', messages: each.length, shown: have.length, missing, different }); else t.complete += 1;
  }

  const sessions = inside(path.join(CLAUDE, 'projects')).filter((e) => e.isDirectory() && !ours(e.name)).flatMap((e) => below(path.join(CLAUDE, 'projects', e.name), 0, /^(?!agent-).*\.jsonl$/));
  for (const f of sessions) { const said = fromClaude(f); if (said) await compare('Claude Code', `claude-code:${path.basename(f, '.jsonl')}`, said); }
  const cowork = below(path.join(CLAUDE_APP, 'local-agent-mode-sessions'), 2, /^local_.*\.json$/);
  for (const f of cowork) {
    const said = below(path.join(f.slice(0, -'.json'.length), '.claude', 'projects'), 1, /^(?!agent-).*\.jsonl$/).flatMap((x) => fromClaude(x) || []).sort((x, y) => x.ts - y.ts);
    await compare('Cowork', `cowork:${path.basename(f, '.json').slice('local_'.length)}`, said);
  }
  const codex = new Map(), archived = below(path.join(CODEX, 'archived_sessions'), 0, /\.jsonl(\.zst)?$/);
  for (const f of [...below(path.join(CODEX, 'sessions'), 3, /\.jsonl(\.zst)?$/), ...archived]) { const c = fromCodex(f); if (c && (codex.get(c.id)?.said.length ?? -1) < c.said.length) codex.set(c.id, { ...c, archived: archived.includes(f) }); }
  for (const c of codex.values()) await compare('Codex', `codex:${c.id}`, c.said);
  try {
    const { DatabaseSync } = await import('node:sqlite'), open = (f) => new DatabaseSync(f, { readOnly: true }), db = open(path.join(ANTIGRAVITY, 'conversation_summaries.db')), app = open(path.join(DATA, 'data.db'));
    const rows = db.prepare("SELECT * FROM conversation_summaries WHERE COALESCE(parent_conversation_id, '') = ''").all(); db.close();
    // What the app itself asked Gemini, in a group for example, isn't a chat of yours.
    const mine = new Set(JSON.parse(app.prepare("SELECT value FROM kv WHERE key = 'agy-own'").get()?.value || '[]')); app.close();
    for (const { conversation_id: id, workspace_uris: at } of rows) {
      if (mine.has(id)) { count.asked += 1; continue; }
      const said = fromAntigravity(id); await compare('Antigravity', `antigravity:${id}`, said);
      if (!shown.has(`antigravity:${id}`)) forms.push({ source: 'Antigravity', what: 'not in the app', lengths: said.map((m) => m.text.length), first: new Date(said[0]?.ts || 0).toISOString(), inTheAppsFolder: String(at).includes('.ai-command-center'), folder: !!at });
    }
  } catch { /* not in use here */ }
  if (inside(GROK).length) {
    const { DatabaseSync } = await import('node:sqlite'), app = new DatabaseSync(path.join(DATA, 'data.db'), { readOnly: true }), mine = new Set(JSON.parse(app.prepare("SELECT value FROM kv WHERE key = 'grok-own'").get()?.value || '[]')); app.close();
    const written = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
    for (const f of below(path.join(GROK, 'sessions'), 2, /^summary\.json$/)) {
      const dir = path.dirname(f), sid = path.basename(dir), d = json(f);
      if (mine.has(sid)) { count.asked += 1; continue; }
      if (!d || d.hidden || /^subagent/.test(d.session_kind) || written(path.join(HOSTED, sid, 'meta.json')) >= written(path.join(dir, 'updates.jsonl'))) continue; // a helper's, or it went on in the new Grok
      await compare('Grok', `grok:${sid}`, fromGrok(dir));
    }
    try { await fromNewGrok(async (sid, said) => { if (mine.has(sid)) count.asked += 1; else await compare('Grok', `grok:${sid}`, said); }); } catch (e) { odd.push({ source: 'Grok', what: `couldn’t be asked: ${e.message}` }); }
  }

  // Names and the archive, as the tools have them
  const names = {}, called = (tool, id, title, done) => {
    const c = shown.get(id); if (!c) return;
    if (title?.trim()) add(names, `${tool} ${squash(c.title).startsWith(squash(title).slice(0, 50)) ? 'same name' : 'other name'}`);
    if (done) add(names, `${tool} archived, ${c.status === 'done' ? 'also here' : 'but not here'}`);
  };
  for (const d of below(path.join(CLAUDE_APP, 'claude-code-sessions'), 2, /^local_.*\.json$/).map(json)) if (d?.cliSessionId) called('Claude Code', `claude-code:${d.cliSessionId}`, d.titleSource === 'auto' ? '' : d.title, d.isArchived);
  for (const f of cowork) { const d = json(f); if (d) called('Cowork', `cowork:${path.basename(f, '.json').slice('local_'.length)}`, d.title, d.isArchived); }
  const index = new Map(lines(path.join(CODEX, 'session_index.jsonl')).map((d) => [d.id, d.thread_name]));
  for (const c of codex.values()) called('Codex', `codex:${c.id}`, index.get(c.id), c.archived);

  const others = {}, cloud = { chats: 0, withMessages: 0, withRepository: 0 }, projects = {};
  for (const c of shown.values()) {
    if (c.source === 'claude-cloud') { cloud.chats += 1; cloud.withMessages += c.messages > 0; cloud.withRepository += !!c.repo; } else if (!known.has(c.id)) add(others, c.source);
  }
  for (const p of (await ask('state', port)).projects) add(projects, p.app || p.kind);
  const sections = await ask('chats?by=repo', port);

  for (const [source, t] of Object.entries(totals)) console.log(`${source}: ${t.complete} of ${t.chats} chats complete, ${t.messages} messages`);
  console.log('Claude Code in the cloud:', JSON.stringify(cloud));
  console.log('Only in the app, from exports or because the tool deleted them:', JSON.stringify(others));
  console.log('Names and archive:', JSON.stringify(names));
  console.log('Projects:', JSON.stringify(projects), 'Sections by repository:', sections.sections);
  console.log('Messages you wrote while Claude was at work:', count.queued, 'Messages with a tool’s tags in them:', count.frames);
  if (count.asked) console.log('Asked by the app itself, so not in the list:', count.asked);
  console.log(odd.length ? `Not the same: ${odd.length}` : 'Every stored chat is in the app with every message.');
  for (const o of odd.slice(0, 40)) console.log(' ', JSON.stringify(o));
  if (process.argv.includes('--why')) for (const f of forms) console.log('   ', JSON.stringify(f));
  return odd.length;
}

// ---- This version on a copy of the data ----
/** In the copy nothing goes on by itself: no continuing, no updates, no tokens. It lies where the app keeps its own questions to the tools, so the installed app takes nothing of it for a chat of yours. */
async function onCopy(exports) {
  const { DatabaseSync } = await import('node:sqlite'), home = path.join(DATA, 'scratch', 'check'), port = Number(option('--port')) || 4899, settings = path.join(CLAUDE, 'settings.json');
  if (await ask('live', port).catch(() => null)) throw new Error('Another check is still running.');
  const sum = () => { try { return createHash('sha256').update(fs.readFileSync(settings)).digest('hex'); } catch { return ''; } }, before = sum();
  const perSource = (db) => JSON.stringify(Object.fromEntries(db.prepare('SELECT source, COUNT(*) chats, SUM(message_count) messages FROM chats GROUP BY source').all().map((r) => [r.source, [r.chats, r.messages]])));
  fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home, { recursive: true, mode: 0o700 }); // a check that was cut off can have left one behind
  let child, look;
  try {
    const from = new DatabaseSync(path.join(DATA, 'data.db'), { readOnly: true }); from.prepare('VACUUM INTO ?').run(path.join(home, 'data.db')); from.close();
    const db = new DatabaseSync(path.join(home, 'data.db')); db.prepare("DELETE FROM kv WHERE key = 'again'").run(); console.log('Chats and messages before:', perSource(db)); db.close();
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ ...json(path.join(DATA, 'settings.json')), autoContinue: false, updates: { auto: false }, githubToken: '', cloudflareToken: '', mailbox: null }), { mode: 0o600 });
    fs.mkdirSync(path.join(home, 'import'), { mode: 0o700 });
    for (const f of [...below(path.join(DATA, 'import'), 0, /./), ...exports]) { const to = path.join(home, 'import', path.basename(f)); fs.copyFileSync(f, to); fs.utimesSync(to, 1, 1); } // it waits with new files, in case they're still being copied
    let log = '';
    child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'bin', 'start.mjs')], { env: { ...E, ACC_HOME: home, PORT: String(port), ACC_NO_OPEN: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.setEncoding('utf8').on('data', (d) => { log = (log + d).slice(-4000); });
    for (let i = 0; ; i++) { try { await ask('live', port); break; } catch { if (i > 100 || child.exitCode !== null) throw new Error(`It didn't start. ${log.slice(-400)}`); await wait(200); } }
    console.log('Started after', after());
    look = http.get({ host: '127.0.0.1', port, path: '/api/events?at=main', headers: { host: `localhost:${port}` } }, (r) => r.resume()).on('error', () => {}); // as if its window were open
    const limit = (Number(option('--seconds')) || 75) * 1000; let last = '', calm = 0, sync;
    while (Date.now() - START < limit && calm < 8) { await wait(1000); sync = await ask('sync', port); const now = JSON.stringify([(await ask('chats?limit=1', port)).counts.all, sync.sources.map((s) => s.state)]); calm = now === last && !/reading|starting/.test(now) ? calm + 1 : 0; last = now; }
    const store = new DatabaseSync(path.join(home, 'data.db'), { readOnly: true }), cloud = () => store.prepare('SELECT COUNT(loaded_at) here, COUNT(error) failed FROM cloud').get(), enough = Number(option('--cloud')) || 0;
    while (enough && Date.now() - START < limit && cloud().here < enough && cloud().failed < 5) await wait(1000);
    if (enough) console.log('Cloud chats read:', JSON.stringify(cloud()), 'each in ms:', JSON.stringify(store.prepare('SELECT MIN(took) fastest, CAST(AVG(took) AS INT) usually, MAX(took) slowest FROM cloud WHERE loaded_at IS NOT NULL').get()));
    for (const r of store.prepare('SELECT error, COUNT(*) n FROM cloud WHERE error IS NOT NULL GROUP BY error').all()) console.log(`  ${r.n}x ${r.error}`);
    store.close();
    console.log('Read everything after', after(), JSON.stringify(Object.fromEntries(sync.sources.map((s) => [s.key, s.error || s.state]))));
    const { providers } = await ask('state', port), counts = async (p) => { const { counts: c } = await ask('chats?limit=1', p); return { chats: c.all, new: c.unread }; };
    for (const p of Object.values(providers)) console.log(`${p.name}:`, p.status?.state, JSON.stringify((p.status?.models || []).map((m) => m.name)), p.status?.limitsError || '');
    console.log('The copy', JSON.stringify(await counts(port)), 'the installed app', JSON.stringify(await counts(PORT).catch(() => 'not running')));
    const failed = await comparison(port), end = new DatabaseSync(path.join(home, 'data.db'), { readOnly: true }), one = (sql) => Object.values(end.prepare(sql).get())[0];
    console.log('Chats and messages after:', perSource(end));
    console.log('The same message twice:', one("SELECT COUNT(*) FROM (SELECT 1 FROM messages WHERE ts IS NOT NULL AND LENGTH(text) > 20 GROUP BY chat_id, role, ts, text HAVING COUNT(*) > 1)"), 'Cloud chats read, with an error:', one('SELECT COUNT(loaded_at) FROM cloud'), one('SELECT COUNT(*) FROM cloud WHERE error IS NOT NULL'));
    console.log('Projects in the tools’ own apps:', JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(one("SELECT COALESCE(MAX(value), '{}') FROM kv WHERE key = 'app-projects'"))).map(([k, l]) => [k, l.length])))); end.close();
    console.log('Processor time and memory (KB):', spawnSync('ps', ['-o', 'time=,rss=', '-p', String(child.pid)], { encoding: 'utf8' }).stdout.trim(), log.trim() ? `Its log: ${log.trim().split('\n').length} lines` : '');
    return failed;
  } finally {
    look?.destroy();
    for (let i = 0; child && child.exitCode === null && child.signalCode === null; i++) { child.kill(i > 50 ? 'SIGKILL' : 'SIGTERM'); await wait(100); }
    fs.rmSync(home, { recursive: true, force: true });
    // Claude Code makes a folder for every place it runs in. Those of the copy go away again, if nothing is in them.
    const made = inside(path.join(CLAUDE, 'projects')).filter((e) => [home, path.join(real(DATA), 'scratch', 'check')].some((p) => e.name.startsWith(folderOf(p)))); let left = 0;
    for (const e of made) try { fs.rmdirSync(path.join(CLAUDE, 'projects', e.name)); } catch { left += 1; }
    console.log('The copy is gone:', !fs.existsSync(home), 'Claude Code’s settings are as before:', sum() === before, 'Folders left at Claude Code:', left);
  }
}

try { process.exitCode = (await (process.argv.includes('--copy') ? onCopy(options('--add')) : comparison(PORT))) ? 1 : 0; } catch (e) { console.error(e.code === 'ECONNREFUSED' ? `The app isn't running on port ${PORT}.` : e.message); process.exitCode = 2; }
console.log(`Took ${after()}.`);
