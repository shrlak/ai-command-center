// Official data exports from claude.ai, chatgpt.com, grok.com, X and Google Takeout: a zip, the folder it unpacks to, or a single JSON file.
// They can be larger than what fits into memory, so a file is taken apart while it's being read.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { DATA_DIR, IMPORT_DIR } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { noteProjects } from '../found.mjs';
import { madeText } from '../steps.mjs';
import { UNNAMED, addMessages, attached, summarize, titleFrom, upsertChat } from '../store.mjs';
import { NOTE, join, noteIn } from '../twins.mjs';
import { chatgptMessages, chatgptModel } from './chatgpt-export.mjs';
import { isCloudList, takeCloudList } from './claude-cloud.mjs';
import { grokChat, grokProject, imagineChats, isGrokChat, isXItem, xChats } from './grok-export.mjs';

const MIN = 60_000;
const secs = (n) => (typeof n === 'number' ? Math.round(n * 1000) : null);
const day = (t) => Date.parse(t) || null;
const base = (n) => n.split('/').pop();
/** The export is fine, there are just no chats in it. */
export class NoChats extends Error {}

// ---- Claude ----
/** Edits and retries stay in the export. The newest message and what led to it is the branch you last saw. */
function claudeThread(list) {
  const top = '00000000-0000-4000-8000-000000000000', by = new Map(list.map((m) => [m.uuid, m]));
  if (list.length < 2 || !list.every((m) => m.uuid && (m.parent_message_uuid === top || by.has(m.parent_message_uuid)))) return list; // older exports are one plain list
  const out = [], seen = new Set();
  let m = list.reduce((a, b) => ((day(b.created_at) || 0) >= (day(a.created_at) || 0) ? b : a));
  for (; m && !seen.has(m.uuid); m = by.get(m.parent_message_uuid)) { seen.add(m.uuid); out.push(m); }
  return out.reverse();
}
const blocksOf = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : Array.isArray(m.content?.content) ? m.content.content : []);
/** What was said. Searches, tool calls and thinking are left out; a document Claude made comes with its text. */
function claudeText(m, human) {
  const said = [], made = new Set();
  for (const b of blocksOf(m)) {
    if ((b?.type === 'text' || b?.type === 'voice_note') && typeof b.text === 'string' && b.text.trim()) said.push(b.text.trim());
    if (b?.type === 'tool_use' && b.name === 'artifacts' && b.input?.title && b.input.command !== 'update') { const t = madeText(b.input.title, b.input.content, b.input.language || b.input.type); if (!made.has(t)) { made.add(t); said.push(t); } }
  }
  if (!said.length && typeof m.text === 'string') { const t = m.text.replace(/```\s*This block is not supported on your current device yet\.\s*```/g, '').trim(); if (t) said.push(t); }
  if (human) {
    // Long text you paste turns into an attachment. Without other words, it is the message.
    const pasted = !said.length && (m.attachments || []).map((a) => a?.extracted_content).find((t) => typeof t === 'string' && t.trim());
    if (pasted) said.push(pasted.length > 4000 ? `${pasted.slice(0, 4000).trimEnd()}…` : pasted.trim());
    const files = [...new Set([...(m.attachments || []), ...(m.files || [])].map((f) => f?.file_name).filter(Boolean))];
    if (files.length) said.push(attached(files));
  }
  return said.join('\n\n');
}
/** Claude Design keeps each message in a box: the text, the steps Claude took, and what came with it. What you pasted stands in the text once more, and so do notes that only Claude got to see. */
function unbox(m) {
  const c = m.content;
  if (typeof c?.content !== 'string') return m;
  const list = (x) => (Array.isArray(x) ? x : []), typed = c.content.replace(/<(system-info|pasted_text)\b[^>]*>[\s\S]*?<\/\1>/g, '').trim(), said = list(c.contentBlocks).filter((b) => b?.type === 'text');
  const files = list(c.attachments).filter((a) => a && a.type !== 'skill' && (a.type !== 'text' || (typeof a.content === 'string' && a.content.trim()))), paste = !typed && files.find((a) => a.type === 'text');
  const made = list(c.turnChanges?.created).filter((f) => typeof f === 'string').map((f) => ({ type: 'tool_use', name: 'artifacts', input: { title: base(f) } }));
  return { ...m, content: [...(said.length ? said : [{ type: 'text', text: typed }]), ...made], attachments: files.map((a) => ({ file_name: a === paste ? '' : a.name, extracted_content: a.type === 'text' ? a.content : null })) };
}
function claudeMessages(list) {
  return claudeThread(list.filter(Boolean)).map(unbox).map((m, i) => {
    const human = /^(human|user)$/.test(m.sender || m.role || '');
    return { mid: m.uuid || `m${i}`, role: human ? 'user' : 'assistant', ts: day(m.created_at), text: claudeText(m, human) };
  }).filter((m) => m.text);
}

// ---- Gemini ----
const unhtml = (h) => h.replace(/<(br|\/p|\/li|\/h\d|\/div|\/tr|\/pre)[^>]*>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all; }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e.toLowerCase()] ?? all;
  }).replace(/\n{3,}/g, '\n\n').trim();

const GAP = 30 * MIN;
const isActivity = (r) => (r?.header === 'Gemini Apps' || r?.products?.includes?.('Gemini Apps')) && r.time;
function* geminiChats(records) {
  const items = records.map((r) => ({ ts: Date.parse(r.time), prompt: String(r.title || '').replace(/^(Prompted|Asked|Said)\s+/, '').trim(), reply: unhtml((r.safeHtmlItem || []).map((h) => h.html || '').join('\n')) }))
    .filter((r) => r.prompt && !Number.isNaN(r.ts)).sort((a, b) => a.ts - b.ts);
  // Google exports single prompts with no conversation id, so prompts close together in time are grouped.
  let group = [];
  for (const r of items) {
    if (group.length && r.ts - group[group.length - 1].ts > GAP) { yield group; group = []; }
    group.push(r);
  }
  if (group.length) yield group;
}

// ---- Saving ----
/** Adds a chat, or what's new in it. An export that's older than what's here changes nothing. */
function save(n, { archived, ...chat }, messages) {
  if (!messages.length) return;
  n[chat.provider]++;
  const last = Math.max(0, ...messages.map((m) => m.ts || 0)), at = chat.updatedAt || last;
  const old = q('SELECT exported_at, archived FROM chats WHERE id = ?').get(chat.id);
  if (old?.exported_at > at) return;
  const before = old ? q('SELECT mid, role, text, ts FROM messages WHERE chat_id = ? ORDER BY seq').all(chat.id) : [];
  const later = before.filter((m) => NOTE.test(m.mid) && m.ts > at + MIN); // notes that came in after this export was made
  // The day of its last message. A chat you only renamed or moved is no newer for that.
  upsertChat({ ...chat, exportedAt: at, updatedAt: Math.max(last || at, later.at(-1)?.ts || 0) || null });
  if (archived !== undefined) {
    // Archived there is done here, until something new happens or you take it back.
    if (archived && (!old?.archived || at > old.exported_at)) q('UPDATE chats SET done_at = ? WHERE id = ?').run(Date.now(), chat.id);
    if (!archived && old?.archived) q('UPDATE chats SET done_at = NULL WHERE id = ?').run(chat.id);
    q('UPDATE chats SET archived = ? WHERE id = ?').run(archived ? 1 : 0, chat.id);
  }
  const now = [...messages, ...later];
  if (old && before.length === now.length && before.every((m, i) => m.mid === now[i].mid && m.text === now[i].text)) return;
  q('DELETE FROM messages WHERE chat_id = ?').run(chat.id);
  addMessages(chat.id, now);
  summarize(chat.id);
  n[old ? 'changed' : 'added']++;
}

/** Collects what one export holds. Everything is recognised by what it looks like, not by its file name. */
function collector() {
  const n = { chatgpt: 0, claude: 0, gemini: 0, grok: 0, added: 0, changed: 0 }, names = kvGet('claude-projects') || {}, activity = [], projects = [], posts = [], items = [];
  let waiting = [], links = null;
  const grok = (c) => {
    const before = n.grok;
    if (c) save(n, { ...c.chat, provider: 'grok', source: 'grok-export' }, c.messages);
    if (c?.notes && n.grok > before) join(`grok-live:${c.notes}`, c.chat.id, c.chat.updatedAt || 1);
  };
  const one = (c) => {
    if (isGrokChat(c)) return grok(grokChat(c));
    if (c.mapping) {
      const nid = c.conversation_id || c.id;
      if (!nid) return;
      // Custom GPTs are in the same fields. Projects have ids of their own kind, and no name anywhere.
      const id = `chatgpt-export:${nid}`, pid = [c.gizmo_id, c.conversation_template_id].find((x) => /^g-p-/.test(x || ''));
      save(n, { id, provider: 'chatgpt', source: 'chatgpt-export', nativeId: nid, title: c.title || undefined, model: chatgptModel(c), projectKey: pid ? `chatgpt:${pid}` : undefined, url: `https://chatgpt.com/c/${encodeURIComponent(nid)}`, createdAt: secs(c.create_time), updatedAt: secs(c.update_time), archived: !!c.is_archived }, chatgptMessages(c));
      return;
    }
    // Chats have a name and chat_messages, chats of Claude Design a title and messages. There, every chat is called “Chat”.
    const list = c.chat_messages || c.messages, id = `claude-export:${c.uuid}`, state = {}, messages = claudeMessages(list), at = day(c.updated_at);
    const project = c.project?.name || names[c.project_uuid] || (c.project_uuid ? UNNAMED + c.project_uuid : undefined), pid = c.project_uuid || c.project?.uuid;
    const before = n.claude;
    save(n, { id, provider: 'claude', source: 'claude-export', nativeId: c.uuid, title: c.name || (c.title === 'Chat' ? '' : c.title) || undefined, project, projectKey: pid ? `claude:${pid}` : undefined, url: c.chat_messages ? `https://claude.ai/chat/${encodeURIComponent(c.uuid)}` : undefined, createdAt: day(c.created_at), updatedAt: at }, messages);
    if (n.claude === before) return;
    for (const m of list) noteIn(blocksOf(m || {}), state);
    if (state.notes) join(`claude-live:${state.notes}`, id, at || 1);
  };
  const flush = () => { const list = waiting; waiting = []; if (list.length) tx(() => list.forEach(one)); };
  return {
    /** list: which list of Grok's file this is from. */
    take(d, list) {
      if (!d || typeof d !== 'object') return;
      if (list === 'media_posts') posts.push(d);
      else if (list === 'projects') { const p = grokProject(d); if (p) projects.push(p); }
      else if (isXItem(d)) items.push(d);
      else if (isGrokChat(d) || d.mapping || (typeof d.uuid === 'string' && (Array.isArray(d.chat_messages) || Array.isArray(d.messages)))) { waiting.push(d); if (waiting.length >= 25) flush(); }
      else if (isActivity(d)) activity.push(d);
      else if (Array.isArray(d.data_files)) links = linksIn(d);
      else if (isCloudList(d)) { const { all, added } = takeCloudList(d); n.claude += all; n.added += added; }
      else if (Array.isArray(d.conversations)) for (const key of LISTS) (Array.isArray(d[key]) ? d[key] : []).forEach((x) => this.take(x, key));
      else if (typeof d.uuid === 'string' && typeof d.name === 'string' && ('prompt_template' in d || 'docs' in d || 'is_starter_project' in d)) { if (d.name.trim()) names[d.uuid] = d.name; projects.push(claudeProject(d)); }
    },
    finish() {
      flush();
      tx(() => {
        for (const g of geminiChats(activity)) {
          const nid = new Date(g[0].ts).toISOString();
          const messages = g.flatMap((r, i) => [{ mid: `p${i}`, role: 'user', text: r.prompt, ts: r.ts }, ...(r.reply ? [{ mid: `r${i}`, role: 'assistant', text: r.reply, ts: r.ts }] : [])]);
          save(n, { id: `gemini-export:${nid}`, provider: 'gemini', source: 'gemini-export', nativeId: nid, title: titleFrom(g[0].prompt), createdAt: g[0].ts, updatedAt: g[g.length - 1].ts }, messages);
        }
        for (const c of [...imagineChats(posts), ...xChats(items)]) grok(c);
        for (const p of projects) for (const id of p.chats || []) q('UPDATE chats SET project_key = ? WHERE id = ? AND placed IS NULL').run(p.key, `grok-export:${id}`);
        if (projects.length) { noteProjects(projects.map(({ chats, ...p }) => p)); kvSet('claude-projects', names); for (const [id, name] of Object.entries(names)) q('UPDATE chats SET project = ? WHERE project = ?').run(name, UNNAMED + id); }
      });
      return { n, links, projects: projects.length ? projects.filter((p) => p.name && !p.quiet).length : null };
    },
  };
}
const cut = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
/** A project at claude.ai: what it's for, what Claude is told in it, and the names of its files. Their content stays in the export. A deleted one is still in there, with everything taken out. */
const claudeProject = (d) => ({ key: `claude:${d.uuid}`, name: d.name.trim() && d.name, about: cut(d.description, 2000), instructions: cut(d.prompt_template, 20_000), files: (Array.isArray(d.docs) ? d.docs : []).map((f) => cut(f?.filename || f?.name, 200)).filter(Boolean).slice(0, 200), quiet: !!d.is_starter_project });

/** The same for data that's in memory already. */
export function importJson(data) { const all = collector(); for (const d of Array.isArray(data) ? data : [data]) all.take(d); return all.finish().n; }

/** Claude first sends a small list of links, one for each part of the export. Only those with chats and projects matter here, chats first. */
function linksIn(d) {
  const ok = (u) => { try { const { protocol, hostname: h } = new URL(u); return protocol === 'https:' && ['claude.ai', 'claude.com', 'anthropic.com'].some((x) => h === x || h.endsWith(`.${x}`)); } catch { return false; } };
  const at = day(d.created_at);
  return { at, items: d.data_files.filter((f) => /^(conversations|design_chats|projects)/.test(f?.category || f?.filename || '') && ok(f.export_url)).map((f) => ({ name: String(f.filename || f.category), url: f.export_url })).sort((a, b) => /^projects/.test(a.name) - /^projects/.test(b.name)) };
}

// ---- Reading files ----
/** Grok's file is an object with a list for each kind of thing. Its scheduled tasks aren't read: what they write is a chat like any other. */
const LISTS = ['conversations', 'projects', 'media_posts'];
/** Calls take(entry, name) with every entry of the lists in the outermost object, one at a time as well. */
async function eachListed(stream, take) {
  let depth = 0, quoted = false, escaped = false, listed = false, word = [], name = '', parts = [];
  for await (const b of stream) {
    let from = parts.length ? 0 : -1;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (quoted) { if (escaped) escaped = false; else if (c === 92) escaped = true; else if (c === 34) { quoted = false; continue; } if (depth === 1 && word.length < 100) word.push(c); continue; }
      if (c === 34) { quoted = true; if (depth === 1) word = []; }
      else if (c === 91 || c === 123) { // [ {
        if (depth === 1) { listed = c === 91; name = Buffer.from(word).toString('utf8'); }
        else if (depth === 2 && listed && LISTS.includes(name)) from = i;
        depth++;
      } else if (c === 93 || c === 125) { // ] }
        depth--;
        if (depth === 2 && from >= 0) { parts.push(b.subarray(from, i + 1)); take(JSON.parse(Buffer.concat(parts).toString('utf8')), name); parts = []; from = -1; }
      }
    }
    if (from >= 0) parts.push(Buffer.from(b.subarray(from)));
  }
  if (depth || quoted || !name) throw new Error('cut off');
}
/** Calls take() with every entry of the outermost list, without ever holding the whole file. Anything but a list comes in one piece. */
async function eachItem(stream, take) {
  let list = null, depth = 0, quoted = false, escaped = false, parts = [];
  for await (const b of stream) {
    let from = parts.length || list === false ? 0 : -1;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (quoted) { if (escaped) escaped = false; else if (c === 92) escaped = true; else if (c === 34) quoted = false; continue; }
      if (c === 34) quoted = true;
      else if (c === 91 || c === 123) { // [ {
        if (list === null) { list = c === 91; if (!list) from = i; }
        else if (list && depth === 1) from = i;
        depth++;
      } else if (c === 93 || c === 125) { // ] }
        depth--;
        if (list && depth === 1) { parts.push(b.subarray(from, i + 1)); take(JSON.parse(Buffer.concat(parts).toString('utf8'))); parts = []; from = -1; }
      }
    }
    if (from >= 0) parts.push(Buffer.from(b.subarray(from)));
  }
  if (depth || quoted || list === null) throw new Error('cut off');
  if (!list) take(JSON.parse(Buffer.concat(parts).toString('utf8')));
}

const CHATS = /(^|\/)conversations[^/]*\.json$/i, DESIGN = /(^|\/)design_chats?[^/]*(\/[^/]+)?\.json$/i;
// Grok keeps everything in one file. The others in its export hold your sign-ins, your bills and files without a name. X's archive has the chats with Grok inside X.
const GROK = /(^|\/)prod-grok-backend[^/]*\.json$/i, GROK_X = /(^|\/)grok-chat-item[^/]*\.js$/i;
const ACTIVITY = /gemini[^/]*\/[^/]*\.json$|My ?Activity\.json$/i, ACTIVITY_PAGE = /gemini[^/]*\/[^/]*activity[^/]*\.html$/i;
// Parts of an export that never hold chats. Skipping them saves time, and nobody's sign-in history is read.
const OTHER = /(^|\/)(users?|memories|memory|login_history|reflections?|routines?|routine_runs|frames|artifacts?|comments|message_feedback|model_comparisons|shared_conversations|shopping|user_settings|export_manifest|prod-mc-[\w-]+)(-\d+)?(\/.*)?(\.json)?$/i;
// Claude's parts, and the export from OpenAI's privacy page, are zips of their own that may lie in a folder or in another zip.
const PART = /(^|\/)(conversations|design_chats|projects)[^/]*\.zip$/i, CHAT_PART = /(^|\/)(conversations|design_chats)[^/]*\.zip$/i;
const PROJECT = /(^|\/)projects[^/]*\/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}\.json$/i;
const real = (names) => names.filter((n) => !n.endsWith('/') && !/(^|\/)(\.|__MACOSX\/)/.test(n));
/** The files worth reading. Once there are files that clearly hold chats, nothing but those and the project names is opened. */
function wanted(names) {
  const files = real(names).filter((n) => /\.json$/i.test(n) || PART.test(n) || GROK_X.test(n)), holds = (n) => GROK.test(n) || GROK_X.test(n) || CHATS.test(n) || DESIGN.test(n) || ACTIVITY.test(n) || PART.test(n);
  const takeout = names.some((n) => /(^|\/)Takeout\//.test(n));
  const list = files.some(holds) || takeout ? files.filter((n) => holds(n) || /(^|\/)projects?[^/]*(\/[^/]+)?\.json$/i.test(n)) : files.filter((n) => !OTHER.test(n));
  return list.sort((x, y) => /projects/i.test(y) - /projects/i.test(x)); // the names of projects first
}
/** 'sure' if these files look like an export, 'maybe' if they could be one. */
export function looksLikeExport(names) {
  const files = real(names);
  if (files.some((n) => GROK.test(n) || GROK_X.test(n) || CHATS.test(n) || PROJECT.test(n) || DESIGN.test(n) || CHAT_PART.test(n) || /gemini[^/]*\/[^/]*\.(json|html)$/i.test(n) || /(^|\/)My ?Activity\.json$/i.test(n))) return 'sure';
  return files.length && files.length <= 200 && files.every((n) => /\.json$/i.test(n)) ? 'maybe' : null;
}

/** `at`: where a file of the export lies on the disk, if it does. */
async function takeParts(all, names, open, at) {
  const parts = wanted(names);
  for (const name of parts) {
    if (PART.test(name)) { await takeZip(all, name, open, at); continue; }
    try { await (GROK.test(name) ? eachListed : eachItem)(await open(name), (d, list) => all.take(d, list)); } catch (e) {
      const cut = e instanceof SyntaxError || e.message === 'cut off';
      if (!cut || CHATS.test(name) || GROK.test(name) || parts.length === 1) throw new Error(cut ? `${base(name)} isn’t complete. Download the export again.` : e.message);
    }
  }
}
for (const n of fs.readdirSync(DATA_DIR)) if (n.startsWith('part-')) fs.rmSync(path.join(DATA_DIR, n), { recursive: true, force: true }); // left behind if the app was closed in the middle
async function takeZip(all, name, open, at) {
  const tmp = at ? null : fs.mkdtempSync(path.join(DATA_DIR, 'part-'));
  try {
    const file = at ? at(name) : path.join(tmp, 'part.zip');
    if (tmp) await pipeline(await open(name), fs.createWriteStream(file));
    const zip = await openZip(file).catch(() => { throw new Error(`${base(name)} isn’t complete. Download the export again.`); });
    try { await takeParts(all, zip.names.filter((n) => !PART.test(n)), zip.open); } finally { zip.close(); }
  } finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
}
let reading = 0;
/** Is an export being read right now? */
export const importing = () => reading > 0;
async function readParts(names, open, at) {
  const all = collector();
  reading++;
  try { await takeParts(all, names, open, at); } finally { reading--; }
  const { n, links, projects } = all.finish();
  if (projects !== null) return { ...n, projects };
  if (n.chatgpt || n.claude || n.gemini || n.grok) return n;
  if (links) return { ...n, links };
  if (names.some((x) => ACTIVITY_PAGE.test(x))) throw new Error('This Google export holds your Gemini activity as HTML. Export it again and set the “My Activity” format to JSON.');
  throw new NoChats(names.some((x) => OTHER.test(x)) ? 'This part of the export holds no chats. They’re in the part called “conversations”.' : 'No chats found in this file. Use the export from Claude, ChatGPT, Grok or Google Takeout (My Activity, Gemini Apps, as JSON).');
}

/** This part of Claude's export sounds like the chats of Claude Code in the cloud, but it only holds what they're scheduled to do. */
const CODE = /(^|\/)claude_code[^/]*(\/|\.zip$|\.jsonl?$|$)/i, codePart = () => new NoChats('This part of the export holds no chats, only what you’ve scheduled in Claude Code. You don’t need it. Your cloud chats come from Claude Code itself.');
const openZip = (file) => new Promise((resolve, reject) => {
  yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => {
    const broken = () => { zip?.close(); reject(new Error('That zip file can’t be opened. It may be incomplete, so download the export again.')); };
    if (err) return broken();
    const entries = new Map();
    zip.on('error', broken);
    zip.on('end', () => resolve({ names: [...entries.keys()], open: (n) => new Promise((ok, no) => zip.openReadStream(entries.get(n), (e, s) => (e ? no(e) : ok(s)))), close: () => zip.close() }));
    zip.on('entry', (e) => { entries.set(e.fileName, e); zip.readEntry(); });
    zip.readEntry();
  });
});
const isZip = (file) => { const head = Buffer.alloc(4), fd = fs.openSync(file, 'r'); try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); } return head[0] === 0x50 && head[1] === 0x4b; };
const stream = (file) => fs.createReadStream(file, { highWaterMark: 1 << 20 });

/**
 * Reads one export: a zip or a JSON file. Returns how many chats it holds per AI, and how many of them are new or have something new.
 * `sure`: leave files alone that only might be an export. A list of links comes back as { links }.
 */
export async function importFile(file, { name = path.basename(file), sure } = {}) {
  if (!isZip(file)) {
    if (sure && !/\.json$/i.test(name)) throw new NoChats('Not an export.');
    try { return await readParts([/\.json$/i.test(name) ? name : 'conversations.json'], () => stream(file)); } catch (e) { if (e instanceof NoChats || !/isn’t complete/.test(e.message)) throw e; throw new Error('This isn’t a zip or JSON export, or it’s incomplete. Use the file exactly as Claude, ChatGPT, Grok or Google sent it.'); }
  }
  const zip = await openZip(file).catch((e) => { throw sure && !/conversations/i.test(name) ? new NoChats(e.message) : e; });
  try {
    const kind = looksLikeExport(zip.names);
    if (kind !== 'sure' && [name, ...real(zip.names)].some((n) => CODE.test(n))) throw codePart();
    if (sure && !kind) throw new NoChats('Not an export.');
    return await readParts(zip.names, zip.open).catch((e) => { throw sure && kind === 'maybe' ? new NoChats(e.message) : e; });
  } finally { zip.close(); }
}
/** Reads an export that is unpacked already. `names`: its files, seen from `dir`. */
export const importFolder = (dir, names) => readParts(names, (n) => stream(path.join(dir, n)), (n) => path.join(dir, n));

// ---- The import folder ----
export const remember = (key, size, mtime, state) => q('INSERT INTO files (path, offset, size, mtime, state) VALUES (?, 0, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state').run(key, size, mtime, JSON.stringify(state));
/** Picks up any export dropped into the import folder. */
export async function syncImportFolder() {
  let changed = 0;
  // This version reads more of an export: the documents the AIs made. The ones that are still here are read once more.
  if (kvGet('reader:imports') !== 2) { q('DELETE FROM files WHERE substr(path, 1, ?) = ? AND size > 0').run(IMPORT_DIR.length + 1, IMPORT_DIR + path.sep); kvSet('reader:imports', 2); }
  for (const name of fs.readdirSync(IMPORT_DIR)) {
    if (!/\.(zip|json)$/i.test(name)) continue;
    const file = path.join(IMPORT_DIR, name);
    const st = fs.statSync(file);
    const mtime = Math.floor(st.mtimeMs);
    const seen = q('SELECT size, mtime FROM files WHERE path = ?').get(file);
    if ((seen && seen.size === st.size && seen.mtime === mtime) || Date.now() - st.mtimeMs < 2000) continue; // still being copied
    let state;
    try { state = result(await importFile(file)); changed++; } catch (e) { state = { error: e.message }; }
    remember(file, st.size, mtime, { ...state, at: Date.now() });
  }
  return changed;
}
export const result = ({ links, ...n }) => (links ? { links } : { ok: n });

// ---- What came in ----
export const FOUND = 'download:'; // files found in Downloads are kept apart from those in the import folder
const rows = () => q('SELECT path, mtime, state FROM files WHERE substr(path, 1, ?) = ? OR substr(path, 1, ?) = ?').all(IMPORT_DIR.length, IMPORT_DIR, FOUND.length, FOUND)
  .map((r) => ({ name: path.basename(r.path), at: r.mtime, ...JSON.parse(r.state || '{}') })).filter((r) => r.ok || r.error || r.links).sort((a, b) => b.at - a.at);
export const importHistory = () => rows().filter((r) => !r.links).slice(0, 20);

const DAY = 24 * 60 * MIN;
/** Claude's newest list of links, without the parts that are here already. The links stop working after a day. */
export function openLinks(now = Date.now()) {
  const all = rows(), list = all.find((r) => r.links);
  if (!list) return null;
  const made = list.links.at || list.at, since = all.filter((r) => (r.ok?.claude || r.ok?.projects >= 0) && r.at >= made);
  const part = (n) => base(n).replace(/\.(zip|json)$/i, '').replace(/ ?\(\d+\)$/, '');
  let items = list.links.items.filter((i) => !since.some((r) => part(r.name) === part(i.name) || (r.ok.projects >= 0 && /^projects/.test(i.name))));
  // Safari unpacks a part to a plain "conversations.json", which no longer says which part it was.
  const plain = since.filter((r) => /^conversations( ?\(?\d+\)?|-\d)?\.json$/i.test(r.name)).length;
  items = items.slice(plain);
  if (!items.length && list.links.items.length) return null;
  return { until: made + DAY, expired: now > made + DAY, items };
}
/** How many chats came from exports, and how far they go. */
export const have = () => Object.fromEntries(q("SELECT provider, COUNT(*) n, MAX(exported_at) upTo, MAX(updated_at) latest FROM chats WHERE source LIKE '%-export' AND message_count > 0 GROUP BY provider").all().map((r) => [r.provider, { chats: r.n, upTo: r.upTo || r.latest }]));
