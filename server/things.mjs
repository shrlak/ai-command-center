// A chat or a group, seen the same way: what it's called, where the app shows it, and who said what in it. For everything that works with single answers
// (stars, second opinions, sources, flashcards) and for the whole conversation as text.
import { bare } from './attach.mjs';
import { GUESTS, MEMBERS, settings } from './config.mjs';
import { kvGet, q } from './db.mjs';
import { starRows, starsIn } from './marks.mjs';
import { titleOf } from './store.mjs';

const enc = encodeURIComponent;
export const linkOf = (key, message) => `#/${key.startsWith('room:') ? `groups/${key.slice(5)}` : `chats/${enc(key)}`}${message == null ? '' : `?message=${enc(message)}`}`;
/** Duet's chats run on the Claude account, but you know them as Duet's. */
export const aiOf = (c) => (c.source?.startsWith('duet-') ? 'duet' : c.provider);
/** id: of a chat or a group, with or without “room:” in front. key: how the marks name it. null if it's gone. */
export function thing(id) {
  const s = String(id ?? ''), c = q('SELECT * FROM chats WHERE id = ?').get(s);
  if (c) return { kind: 'chat', id: s, key: s, title: titleOf(c), provider: aiOf(c), source: c.source, cwd: c.cwd, at: c.updated_at, hash: linkOf(s) };
  const r = q('SELECT id, title, seats, places, updated_at FROM rooms WHERE id = ?').get(s.replace(/^room:/, ''));
  if (!r) return null;
  const seats = JSON.parse(r.seats), places = JSON.parse(r.places || '[]');
  return { kind: 'room', id: r.id, key: `room:${r.id}`, title: r.title, provider: seats.length === 1 ? seats[0].provider : null, places, cwd: places.find((p) => p.kind === 'folder')?.path || null, at: r.updated_at, hash: linkOf(`room:${r.id}`) };
}
export function must(id) { const t = thing(id); if (!t) throw new Error('This chat no longer exists.'); return t; }

/** Everything that was said, oldest first: { id, author ('you' or an AI), text, at, final }. A chat that was handed over keeps the writer of each message. */
export function said(t) {
  if (t.kind === 'room') return q("SELECT id, author, stage, text, created_at FROM room_messages WHERE room_id = ? AND text != '' AND status != 'writing' AND COALESCE(stage, '') != 'pass' ORDER BY id").all(t.id).map((m) => ({ id: String(m.id), author: m.author, text: m.text, at: m.created_at, final: m.stage === 'final' }));
  const voices = t.source === 'app' ? kvGet(`from:${t.id}`)?.voices : null;
  return q('SELECT mid, seq, role, text, ts FROM messages WHERE chat_id = ? ORDER BY seq').all(t.id).map((m) => ({ id: m.mid, author: m.role === 'user' ? 'you' : voices?.find((v) => m.seq <= v.upTo)?.provider || t.provider, text: m.text, at: m.ts, final: false }));
}
/** One message, and what you had asked before it. */
export function find(t, message) {
  const all = said(t), i = all.findIndex((m) => m.id === String(message ?? ''));
  if (i < 0) throw new Error('This message no longer exists.');
  return { ...all[i], question: all.slice(0, i).findLast((m) => m.author === 'you')?.text || '' };
}
export const callOf = (author, me = 'You') => (author === 'you' ? me : MEMBERS[author]?.name || GUESTS[author]?.name || 'AI');

/** Your starred answers, newest first. The name comes from the chat as it's called now, or from the copy if the chat is gone. */
export function listStars({ search, label } = {}) {
  const find = String(search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return starRows({ label }).map((s) => {
    const t = thing(s.chat);
    return { sid: s.id, id: s.chat, message: s.message, author: s.author, provider: s.author === 'you' ? t?.provider ?? null : s.author, title: t?.title || s.title, text: s.text, note: s.note, at: s.created_at, hash: t && linkOf(s.chat, s.message), gone: !t };
  }).filter((s) => { const all = `${s.title}\n${s.note}\n${s.text}`.toLowerCase(); return find.every((w) => all.includes(w)); });
}

// ---- Second opinions ----
/** What a group is a second opinion on. Its question and answer are kept with the group, so it goes on when the chat is gone. */
export function aboutOf(r) {
  if (!r.about) return null;
  const { id, message, author } = JSON.parse(r.about), t = thing(id);
  return { id, message, author, title: t?.title || null, hash: t && linkOf(id, message) };
}
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}\n[… the rest is left out …]` : s);
/** For the AI that checks it. */
export function toCheck(room) {
  const { author, question, answer } = JSON.parse(q('SELECT about FROM rooms WHERE id = ?').get(room).about), tag = (name, by, text) => `<${name} by="${by}">\n${text.replaceAll(`</${name}`, `< /${name}`)}\n</${name}>`;
  return `This chat is a second opinion. Below is one answer from another chat, and the question it was given to.\n\n${question ? `${tag('question', settings().name || 'the human', cut(question, 20_000))}\n\n` : ''}${tag('answer_to_check', callOf(author), cut(answer, 60_000))}`;
}

/** What the app's page needs on each message: its star, and who gave a second opinion on it. opinions: message → list. */
export function withMarks(key, messages, opinions) { const stars = starsIn(key); return messages.map((m) => { const id = String(m.mid ?? m.id); return { ...m, star: stars.get(id) || null, opinions: opinions.get(id) || [] }; }); }

// ---- The whole conversation as text ----
const DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }), TIME = new Intl.DateTimeFormat('en-US', { timeStyle: 'short' });
const day = (at) => DAY.format(at), time = (at) => TIME.format(at).replace(/\s/g, ' ');
const wordsIn = (s) => s.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}’'.,-]*/gu)?.length || 0;
/** Files of a message are only named: their addresses inside this app are of no use anywhere else. */
const withNames = (s) => { const text = bare(s), names = [...s.slice(text.length).matchAll(/^- (.+?)(?: \(only its text: .+\))?$/gm)].map((m) => m[1].split(/[\\/]/).pop()); return names.length ? `${text}\n\nAttached: ${names.join(', ')}` : s; };
/** Clean Markdown with names, dates and answers. What the AIs did in between isn't in it. */
export function asText(id) {
  const t = must(id), me = settings().name || 'You', list = said(t), who = [...new Set(list.map((m) => m.author))].filter((a) => a !== 'you').map((a) => callOf(a));
  const first = list.find((m) => m.at)?.at, head = [who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0], first && day(first)].filter(Boolean).join(' · ');
  let last = first && day(first), words = 0;
  const parts = list.map((m) => {
    const text = withNames(m.text).trim(), d = m.at && day(m.at), when = m.at ? `, ${d === last ? '' : `${d}, `}${time(m.at)}` : '';
    if (d) last = d;
    words += wordsIn(text);
    return `**${callOf(m.author, me)}${m.final ? ', final answer' : ''}**${when}\n\n${text}`;
  });
  return { title: t.title, text: `${[`# ${t.title}`, head, ...parts].filter(Boolean).join('\n\n')}\n`, words };
}
