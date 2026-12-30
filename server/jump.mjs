// Jump anywhere: a few letters find a chat, a group, a project, a page or something of yours. Only names are looked at, so it's there while you type. The words inside chats are what the search on the Chats page is for.
import { GUESTS, MEMBERS } from './config.mjs';
import { q } from './db.mjs';
import { listLabels } from './marks.mjs';
import { folderName } from './store.mjs';
import { aiOf, linkOf, thing } from './things.mjs';

/** The pages of the app. also: other words for what's there. */
export const PAGES = [
  ['Home', '#/home', 'start overview'], ['Since yesterday', '#/home/today', 'today summary news'], ['Groups', '#/groups', 'group chats'], ['Chats', '#/chats', 'conversations'], ['Usage', '#/usage', 'limits plans tokens'],
  ['Projects', '#/projects', 'repositories folders'], ['Settings', '#/settings', 'preferences options'], ['Scheduled tasks', '#/groups/scheduled', 'schedule plan later'],
  ['Starred answers', '#/chats/starred', 'stars favorites'], ['Reminders', '#/home/today', 'later'], ['Snippets', '#/settings/snippets', 'text templates labels'], ['Flashcards', '#/chats/cards', 'cards decks study learn'],
];
const MOST = 30, FEW = 8;
/** Small letters without their accents, so “uber” finds “Über”. Korean stays as it's written. */
const fold = (s) => { s = String(s ?? '').toLowerCase(); return /^[\x00-\x7f]*$/.test(s) ? s : s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'); };
const isWord = (c) => /[\p{L}\p{N}]/u.test(c);
/** Does this word start one of the words in it? */
function starts(text, word) { for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) if (!i || !isWord(text[i - 1])) return true; return false; }
/** How well it fits: 0 it begins with that, 1 every word starts one of its words, 2 they're somewhere in it, 3 only in what else belongs to it. -1: not at all. */
function fit(name, more, whole, words) {
  const n = fold(name);
  if (words.every((w) => n.includes(w))) return n.startsWith(whole) ? 0 : words.every((w) => starts(n, w)) ? 1 : 2;
  if (!more) return -1;
  const all = `${n}\n${fold(more)}`;
  return words.every((w) => starts(all, w)) ? 3 : -1;
}
const plain = (s, n = 90) => { s = String(s ?? '').replace(/[#*`>_]/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const chat = (id) => { const c = q('SELECT id, provider, source, name, title, first_text, cwd, repo, project FROM chats WHERE id = ?').get(id); return { kind: 'chat', id, title: c.name || c.title || c.first_text || 'Untitled chat', sub: [MEMBERS[aiOf(c)].name, folderName(c.cwd) || c.repo?.split('/').pop()].filter(Boolean).join(' · '), provider: aiOf(c), hash: linkOf(id) }; };
const group = (id) => { const r = q('SELECT id, title, seats FROM rooms WHERE id = ?').get(id), seats = JSON.parse(r.seats).map((s) => s.provider); return { kind: 'group', id, title: r.title, sub: seats.map((p) => (MEMBERS[p] || GUESTS[p])?.name).filter(Boolean).join(', '), provider: seats.length === 1 ? seats[0] : null, hash: linkOf(`room:${id}`) }; };

export function jump(text) {
  const whole = fold(text).replace(/\s+/g, ' ').trim().slice(0, 200), words = [...new Set(whole.split(' ').filter(Boolean))];
  const chats = "SELECT id, name, COALESCE(title, first_text) AS title, updated_at AS at FROM chats WHERE (message_count > 0 OR source = 'claude-cloud')", rooms = 'SELECT id, title, about, updated_at AS at FROM rooms';
  if (!words.length) {
    return [...q(`${chats} ORDER BY updated_at DESC LIMIT ?`).all(FEW).map((c) => ({ at: c.at, row: () => chat(c.id) })), ...q(`${rooms} ORDER BY updated_at DESC LIMIT ?`).all(FEW).map((r) => ({ at: r.at, row: () => group(r.id) }))]
      .sort((a, b) => b.at - a.at).slice(0, FEW).map((x) => x.row());
  }
  const out = [], put = (rank, at, row) => { if (rank >= 0) out.push({ rank, at: at || 0, row }); }, first = Infinity; // what isn't of a day comes before what is
  for (const c of q(chats).all()) { const a = c.name ? fit(c.name, null, whole, words) : -1, b = fit(c.title, null, whole, words); put(a < 0 ? b : b < 0 ? a : Math.min(a, b), c.at, () => chat(c.id)); }
  // A second opinion has the name of its chat in its own. The chat itself comes first.
  for (const r of q(rooms).all()) { const n = fit(r.title, null, whole, words); put(r.about && n >= 0 ? n + 0.5 : n, r.at, () => group(r.id)); }
  for (const [title, hash, also] of PAGES) put(fit(title, also, whole, words), first, () => ({ kind: 'page', id: hash, title, sub: '', provider: null, hash }));
  for (const p of q("SELECT id, name, repo, path, key FROM projects WHERE hidden IS NULL AND name != ''").all()) { const ai = MEMBERS[p.key?.split(':')[0]]; put(fit(p.name, p.repo, whole, words), first, () => ({ kind: 'project', id: p.id, title: p.name, sub: ai?.name || p.repo || folderName(p.path), provider: ai?.id || null, hash: `#/projects/${p.id}` })); }
  for (const c of q('SELECT id, name, code, kind, words FROM courses WHERE archived = 0').all()) put(fit(c.name, `${c.code} ${c.words}`, whole, words), first, () => ({ kind: 'course', id: c.id, title: c.name, sub: c.code || (c.kind === 'lab' ? 'Lab' : 'Class'), provider: null, hash: `#/projects/${encodeURIComponent(`course:${c.id}`)}` }));
  for (const s of q('SELECT id, title, text FROM saved').all()) put(fit(s.title, s.text, whole, words), first, () => ({ kind: 'saved', id: s.id, title: s.title, sub: 'Saved task', provider: null, hash: '#/groups/saved' }));
  for (const l of listLabels()) put(fit(l.name, null, whole, words), first, () => ({ kind: 'label', id: l.id, title: l.name, sub: some(l.count, 'chat', 'chats'), provider: null, color: l.color, hash: `#/chats?label=${l.id}` }));
  for (const s of q('SELECT id, name, text FROM snippets').all()) put(fit(s.name, s.text, whole, words), first, () => ({ kind: 'snippet', id: s.id, title: s.name, sub: plain(s.text), provider: null, hash: `#/settings/snippets?snippet=${s.id}` }));
  for (const d of q('SELECT id, title, created_at AS at FROM decks').all()) put(fit(d.title, null, whole, words), d.at, () => ({ kind: 'deck', id: d.id, title: d.title, sub: 'Flashcards', provider: null, hash: `#/chats/cards?deck=${d.id}` }));
  for (const s of q('SELECT id, chat, message, author, title, note, text, created_at AS at FROM stars').all()) put(fit(plain(s.text), `${s.note} ${s.title} ${s.text}`, whole, words), s.at, () => ({ kind: 'star', id: s.id, title: plain(s.text), sub: s.note || s.title, provider: MEMBERS[s.author] ? s.author : null, hash: thing(s.chat) ? linkOf(s.chat, s.message) : '#/chats/starred' }));
  return out.sort((a, b) => a.rank - b.rank || (b.at === a.at ? 0 : b.at - a.at)).slice(0, MOST).map((x) => x.row());
}
