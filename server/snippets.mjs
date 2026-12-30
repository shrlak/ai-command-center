// Text you use again and again, under a short name. A blank like {topic} is filled in when you use it.
import { randomUUID } from 'node:crypto';
import { q } from './db.mjs';
import { emit } from './events.mjs';

/** The blanks in a text, each once. Braces of code and formulas, like \frac{a}{b}, aren't blanks. */
export const blanksOf = (text) => [...new Set([...String(text).matchAll(/(?<![\\\p{L}\p{N}_^}$])\{([\p{L}\p{N}][\p{L}\p{N} _-]{0,39})\}/gu)].map((m) => m[1].trim()))];
/** You type the name, so it has no spaces and nothing that would end it. */
const nameOf = (s) => String(s ?? '').trim().replace(/^\/+/, '').replace(/\s+/g, '-').replace(/[^\p{L}\p{M}\p{N}_.-]/gu, '').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40);
const one = (id) => { const s = q('SELECT * FROM snippets WHERE id = ?').get(String(id)); if (!s) throw new Error('This snippet no longer exists.'); return s; };
const taken = (name, id) => q('SELECT id, name FROM snippets').all().some((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase());

/** The ones you use most come first. */
export const listSnippets = () => q('SELECT id, name, text, uses, updated_at AS updatedAt FROM snippets ORDER BY uses DESC, updated_at DESC, name').all().map((s) => ({ ...s, blanks: blanksOf(s.text) }));
export function saveSnippet({ id, name, text }) {
  const was = id ? one(id) : null, n = name === undefined && was ? was.name : nameOf(name), t = text === undefined && was ? was.text : String(text ?? '').trim();
  if (!n) throw new Error('Give the snippet a name with letters or numbers.');
  if (!t) throw new Error('Write the text of the snippet.');
  if (t.length > 50_000) throw new Error('That’s too long for a snippet. Keep it under 50,000 characters.');
  if (taken(n, was?.id)) throw new Error(`There’s already a snippet called “${n}”.`);
  const at = was?.id || randomUUID();
  q('INSERT INTO snippets (id, name, text, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, text = excluded.text, updated_at = excluded.updated_at').run(at, n, t, Date.now());
  emit('snippets');
  return { id: at, name: n };
}
export function usedSnippet(id) { q('UPDATE snippets SET uses = uses + 1 WHERE id = ?').run(one(id).id); emit('snippets'); }
export function deleteSnippet(id) { const s = one(id); q('DELETE FROM snippets WHERE id = ?').run(s.id); emit('snippets'); return { ...s }; }
export function restoreSnippet(s) {
  if (typeof s?.id !== 'string' || typeof s.text !== 'string' || !nameOf(s.name)) throw new Error('That snippet can’t be brought back.');
  // The name may have gone to another one in the meantime.
  let n = nameOf(s.name);
  for (let i = 2; taken(n, s.id); i++) n = `${nameOf(s.name)}-${i}`;
  q('INSERT OR IGNORE INTO snippets (id, name, text, uses, updated_at) VALUES (?, ?, ?, ?, ?)').run(s.id, n, s.text, Number(s.uses) || 0, Number(s.updated_at) || Date.now());
  emit('snippets');
}
