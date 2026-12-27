// How Grok's data export reads: your chats at grok.com, in the Grok app and in X, your projects there, and what you made with Imagine.
// xAI doesn't describe the file, so nothing is taken for granted. X has an archive of its own, with the chats you had with Grok inside X.
import { attached, images, titleFrom } from '../store.mjs';
import { noteAnywhere } from '../twins.mjs';

const list = (x) => (Array.isArray(x) ? x : []);
const text = (x) => (typeof x === 'string' ? x : '');
const idOf = (x) => { const id = x?.$oid ?? x; return typeof id === 'string' || typeof id === 'number' ? String(id) : ''; };
/** Chats have plain dates. Messages have those of xAI's database: { $date: { $numberLong: '…' } }. */
export function when(v) {
  const d = v?.$date ?? v, n = d?.$numberLong ?? d;
  return typeof n === 'number' ? n : /^\d{12,}$/.test(n) ? +n : Date.parse(n) || null;
}
const files = (n) => (n === 1 ? 'a file' : `${n} files`);

// ---- Text ----
const OPEN = '<grok:render', CLOSE = '</grok:render>';
const attr = (tag, name) => new RegExp(`\\s${name}=(["'])(.*?)\\1`).exec(tag)?.[2] || '';
const cardsOf = (r) => new Map(list(r.card_attachments_json).map((c) => { try { return typeof c === 'string' ? JSON.parse(c) : c; } catch { return null; } }).filter((c) => c?.id).map((c) => [String(c.id), c]));
/** A reply marks its sources, pictures and files with cards that only Grok's own page can draw. Files and pictures it made are named, the rest is left out. */
function plain(said, r) {
  const cards = cardsOf(r), made = new Set(), pieces = said.split(CLOSE), tail = pieces.pop();
  let pictures = 0, words = '', after = false;
  // The space in front of a card goes with it, unless the sentence goes on.
  const add = (s) => { if (after && s) { if (/^[\s.,;:!?)]/.test(s)) { let n = words.length; while (words[n - 1] === ' ') n--; words = words.slice(0, n); } after = false; } words += s; };
  for (const piece of pieces) {
    const at = piece.lastIndexOf(OPEN);
    if (at < 0) { add(piece + CLOSE); continue; }
    const tag = piece.slice(at), card = cards.get(attr(tag, 'card_id')) || {}, kind = `${card.cardType || attr(tag, 'card_type')} ${attr(tag, 'type')}`;
    if (/generated_image|edited_image/.test(kind)) pictures++;
    if (/render(ed)?_file/.test(kind)) made.add(text(card.file_name) || 'a file');
    add(piece.slice(0, at)); after = true;
  }
  add(tail);
  words = words
    // What Grok writes into a window of its own, such as a page or a program, is part of the reply.
    .replace(/<xaiArtifact\b([^>]*)>([\s\S]*?)<\/xaiArtifact>/g, (_, about, body) => {
      const title = attr(about, 'title'), type = attr(about, 'contentType'), fence = '`'.repeat(Math.max(3, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
      return `${title ? `**${title}**\n\n` : ''}${/markdown|plain/.test(type) ? body.trim() : `${fence}${(type.split('/').pop() || '').replace(/^x-/, '').replace(/[^\w+#-]/g, '')}\n${body.replace(/^\n+|\s+$/g, '')}\n${fence}`}`;
    })
    .replace(/ ?\[\]\(grok_render_[^)\n]*\)/g, '');
  return { words: words.trim(), pictures, made: [...made] };
}

// ---- Chats ----
/** Edits and retries stay in the export. What led to the message you last saw is the chat. A message that says nothing about the one before it is kept. */
function thread(c, all) {
  if (list(c.media_types).includes('audio')) return all; // spoken chats are one plain list
  const by = new Map(all.map((m) => [m.mid, m])), on = new Set(), kids = new Map();
  for (const m of all) if (by.has(m.from)) kids.set(m.from, [...(kids.get(m.from) || []), m]);
  let m = by.get(idOf(c.leaf_response_id)) || all.reduce((a, b) => ((b.ts || 0) >= (a.ts || 0) ? b : a));
  // The one you last saw can have been answered since.
  for (let next; (next = kids.get(m.mid)?.at(-1)) && !on.has(m.mid); m = next) on.add(m.mid);
  on.clear();
  for (; m && !on.has(m.mid); m = by.get(m.from)) on.add(m.mid);
  const first = all.filter((x) => !by.has(x.from)), otherStart = first.every((x) => x.role === 'user') && first.some((x) => on.has(x.mid)); // you wrote your first message anew
  const off = new Set();
  const gone = (x) => !on.has(x.mid) && (by.has(x.from) ? off.has(x.from) || kids.get(x.from).some((k) => on.has(k.mid)) : otherStart);
  // A message comes after the one it answers, so one pass from the start is enough once they're in this order.
  const seen = new Set(), go = (x) => { const todo = [x]; while (todo.length) { const y = todo.pop(); if (seen.has(y.mid)) continue; seen.add(y.mid); if (gone(y)) off.add(y.mid); todo.push(...(kids.get(y.mid) || [])); } };
  first.forEach(go);
  return all.filter((x) => !off.has(x.mid));
}
/** Your words and Grok's. Thinking, searches and steps are left out. */
function messages(c, responses) {
  const all = list(responses).map((x) => x?.response || x).filter((r) => r && typeof r.sender === 'string').map((r, i) => {
    const role = /^(human|user)$/i.test(r.sender) ? 'user' : 'assistant', ts = when(r.create_time), mid = idOf(r._id) || `m${i}`, from = idOf(r.parent_response_id);
    if (role === 'user') {
      const names = list(r.file_attachments).map((f) => text(f?.file_name || f?.fileName || f?.name)).filter(Boolean), pictures = list(r.image_attachments).length, count = list(r.file_attachments).length;
      return { mid, from, role, ts, text: [text(r.message).trim(), names.length || pictures ? attached(names, pictures) : count ? `Attached: ${files(count)}` : ''].filter(Boolean).join('\n\n') };
    }
    const { words, pictures, made } = plain(text(r.message), r), n = Math.max(pictures, list(r.generated_image_urls).length);
    return { mid, from, role, ts, model: r.metadata?.request_metadata?.resolved_model || r.model, text: [words, ...made.map((x) => (x === 'a file' ? 'Made a file.' : `Made “${x}”.`)), n && `Made ${images(n)}.`].filter(Boolean).join('\n\n') };
  });
  if (!all.length) return all;
  let last = 0;
  const seen = new Set(), timed = all.filter((m) => !seen.has(m.mid) && seen.add(m.mid)).map((m, i) => ({ m, i, at: (last = m.ts || last) })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.m);
  return thread(c, timed).filter((m) => m.text);
}
/** "grok-4-1-fast" is Grok 4.1 Fast. */
export function grokName(slug) {
  const m = /^grok-(\d+)(?:[-.](\d{1,2})(?=-|$))?(.*)$/i.exec(slug || '');
  return m ? [`Grok ${m[1]}${m[2] ? `.${m[2]}` : ''}`, ...m[3].split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1))].join(' ') : undefined;
}
export const isGrokChat = (d) => !!d?.conversation && Array.isArray(d.responses);
/** One chat, ready to be saved, or nothing for a private one: those were meant to disappear. */
export function grokChat({ conversation: c, responses }) {
  const id = idOf(c.id);
  if (!id || c.temporary) return null;
  const all = messages(c, responses), project = [c.project_id, c.workspace_id, ...list(c.project_ids), ...list(c.workspace_ids), ...[...list(c.projects), ...list(c.workspaces)].map((w) => w?.project_id ?? w?.workspace_id ?? w?.id ?? w)].map(idOf).find(Boolean);
  // What Grok's tools answered stands next to its words, never in them.
  const notes = list(responses).map((x) => x?.response || x).filter((r) => r && !/^(human|user)$/i.test(r.sender)).map(({ message, ...rest }) => noteAnywhere(rest)).findLast(Boolean) || null;
  // The date of the chat can be older than its newest message.
  return { notes, chat: { id: `grok-export:${id}`, nativeId: id, title: text(c.title).trim() || undefined, model: grokName(all.findLast((m) => m.model)?.model), projectKey: project ? `grok:${project}` : undefined, url: `https://grok.com/c/${encodeURIComponent(id)}`, createdAt: when(c.create_time), updatedAt: Math.max(when(c.modify_time) || 0, ...all.map((m) => m.ts || 0)) || null }, messages: all.map(({ mid, role, ts, text: t }) => ({ mid, role, ts, text: t })) };
}

// ---- Projects ----
const cut = (s, n) => text(s).trim().slice(0, n);
/** A project at grok.com: what it's for, what Grok is told in it, and the names of its files. chats: the ids of its chats, if the export lists them there. */
export function grokProject(d) {
  const p = d?.project || d?.workspace || d, id = idOf(p?.id ?? p?._id ?? p?.project_id ?? p?.workspace_id);
  if (!id) return null;
  const inside = [...list(d.conversations), ...list(p.conversations), ...list(p.conversation_ids)].map((x) => idOf(x?.conversation?.id ?? x?.id ?? x?.conversation_id ?? x)).filter(Boolean);
  return { key: `grok:${id}`, name: cut(p.name || p.title, 200), about: cut(p.description, 2000), instructions: cut(p.custom_personality || p.custom_instructions || p.instructions, 20_000), files: [...list(p.files), ...list(p.assets)].map((f) => cut(f?.file_name || f?.name || f?.filename, 200)).filter(Boolean).slice(0, 200), chats: inside };
}

// ---- Imagine ----
const GAP = 30 * 60_000, thing = (type) => (/video/i.test(type || '') ? 'a video' : 'an image');
/** Pictures and videos have no chat. What you made in one go becomes one. */
export function* imagineChats(posts) {
  const all = posts.map((p) => ({ id: idOf(p?.id), ts: when(p?.create_time), prompt: text(p?.original_prompt).trim(), type: p?.media_type, link: /^https:\/\/(\w+\.)?grok\.com\/[\w\-/]+$/.test(p?.link || '') ? p.link : null })).filter((p) => p.id && p.ts).sort((a, b) => a.ts - b.ts);
  let group = [];
  const chat = (g) => ({
    chat: { id: `grok-export:imagine-${g[0].id}`, nativeId: `imagine-${g[0].id}`, title: titleFrom(g.find((p) => p.prompt)?.prompt || 'Imagine'), url: 'https://grok.com/imagine', createdAt: g[0].ts, updatedAt: g.at(-1).ts },
    messages: g.flatMap((p) => [{ mid: `${p.id}-you`, role: 'user', ts: p.ts, text: p.prompt }, { mid: p.id, role: 'assistant', ts: p.ts, text: `Made ${thing(p.type)}.${p.link ? ` [Open it in Grok](${p.link})` : ''}` }]).filter((m) => m.text),
  });
  for (const p of all) {
    if (group.length && p.ts - group.at(-1).ts > GAP) { yield chat(group); group = []; }
    group.push(p);
  }
  if (group.length) yield chat(group);
}

// ---- Grok inside X ----
export const isXItem = (d) => !!d?.grokChatItem?.chatId;
/** X's archive lists single messages, the newest first. */
export function* xChats(items) {
  const chats = new Map();
  for (const { grokChatItem: m } of items) { const id = idOf(m.chatId); if (!chats.has(id)) chats.set(id, []); chats.get(id).push(m); }
  for (const [id, raw] of chats) {
    const seen = new Set(), all = raw.map((m) => {
      const role = /^(user|human)$/i.test(m.sender?.name ?? m.sender ?? '') ? 'user' : 'assistant', ts = when(m.createdAt), count = list(m.attachments).length;
      return { mid: `${ts}-${role}`, role, ts, text: [text(m.message).trim(), count && `${role === 'user' ? 'Attached:' : 'Made'} ${files(count)}${role === 'user' ? '' : '.'}`].filter(Boolean).join('\n\n') };
    }).filter((m) => m.ts && m.text && !seen.has(m.mid) && seen.add(m.mid)).sort((a, b) => a.ts - b.ts || (a.role === 'user' ? -1 : 1));
    if (all.length) yield { chat: { id: `grok-export:x-${id}`, nativeId: `x-${id}`, title: titleFrom((all.find((m) => m.role === 'user') || all[0]).text), url: `https://x.com/i/grok?conversation=${encodeURIComponent(id)}`, createdAt: all[0].ts, updatedAt: all.at(-1).ts }, messages: all };
  }
}
