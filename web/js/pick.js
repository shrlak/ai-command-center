// Which model answers next, and with how much thinking. The page shows it and the server asks for it, both from here, so they can't disagree.
// A model: { id, name, text, levels: [{ id, name, text, use }], level: the recommended one, usual: the tool's own choice, more: one of the older or special ones, real: its full name }.
// use: Gemini's tool has one id for each pair of model and level, so there the level is part of the name.
const LEVEL = { none: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
export const LEVELS = Object.keys(LEVEL);
export const levelName = (id) => LEVEL[id] || (id ? id[0].toUpperCase() + id.slice(1) : '');

const low = (s) => String(s ?? '').trim().toLowerCase();
/** Without the day it came out and the mark for a longer memory. */
const bare = (s) => low(s).replace(/\[1m\]$/, '').replace(/-\d{8}$/, '');

/** What a name stands for in a list: an id from it, an id with a level at its end, the full name that a chat notes, or the name you see. */
export function find(list, name) {
  const n = low(name);
  if (!n) return null;
  const by = (test) => { const m = list.find(test); return m && { m, level: null }; };
  const leveled = () => { for (const m of list) { const l = m.levels?.find((x) => low(x.use) === n); if (l) return { m, level: l.id }; } return null; };
  return by((m) => low(m.id) === n) || leveled() || by((m) => low(m.real) === n) || by((m) => bare(m.real || m.id) === bare(n)) || by((m) => low(m.name) === n || low(m.name) === n.replace(/^(claude|gemini) /, '')) || null;
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
/** A name to read for a model that's on no list: “claude-opus-9-5” is Opus 9.5. */
export function readable(id) {
  const s = bare(id);
  let m;
  if ((m = s.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/))) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  if ((m = s.match(/^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)$/))) return `${cap(m[3])} ${m[1]}${m[2] ? `.${m[2]}` : ''}`;
  if ((m = s.match(/^gpt-(\d[a-z\d.]*)(?:-(\d{1,2}))?((?:-[a-z]+)*)$/))) return `GPT-${m[1]}${m[2] ? `.${m[2]}` : ''}${m[3].split('-').map(cap).join(' ')}`;
  if ((m = s.match(/^gemini-(\d[\d.]*)-([a-z]+(?:-[a-z]+)*)$/))) { const parts = m[2].split('-'), level = LEVEL[parts.at(-1)] && parts.length > 1 ? ` ${levelName(parts.pop())}` : ''; return `${parts.map(cap).join(' ')}${level}`; }
  if ((m = s.match(/^grok-(\d.*)$/))) return `Grok ${m[1].split('-').map(cap).join(' ')}`;
  if (/^muse-[a-z]/.test(s)) return s.split('-').map(cap).join(' ');
  return String(id ?? '').trim();
}

/**
 * picked: your choice, { model, level }. Either can be empty.
 * noted: what one of the tool's own chats was last written with, { model, level }. Nothing for a chat that this app keeps, or a group.
 * Returns the model and the level, their names, and in `say` what the tool has to be told. That's empty where it does the same by itself.
 */
export function next(ai, list, picked, noted) {
  const usual = list.find((m) => m.usual) || (ai === 'claude' ? null : list[0]) || null;
  const wish = find(list, picked?.model), was = find(list, noted?.model);
  const has = (m, level) => (m?.levels?.some((l) => l.id === level) ? level : null);
  // Codex and Antigravity only take what's on their list. A chat that was written with something else goes on with the usual model.
  const lost = !picked?.model && !!noted?.model && !was && ai !== 'claude' && !!usual;
  const m = picked?.model ? wish?.m || null : was ? was.m : noted?.model && !lost ? null : usual;
  const other = m ? null : picked?.model || noted?.model || null; // a name that no list knows
  const level = m
    ? has(m, picked?.level) || (picked?.model ? has(m, wish.level) : lost ? null : has(m, was?.level) || has(m, noted?.level)) || m.level || null
    : picked?.level || (picked?.model ? null : noted?.level) || null;

  const say = { model: '', level: '' }, chose = !!(picked?.model || picked?.level);
  if (ai === 'gemini') say.model = m ? m.levels?.find((l) => l.id === level)?.use || m.id : other || '';
  else if (ai === 'chatgpt') {
    // Codex keeps both by itself. A level without a model would bring back the usual model, so they go together.
    if (chose || lost) { say.model = m ? m.id : other || ''; if (say.model) say.level = level || ''; }
  } else {
    // Claude Code keeps a chat's model by itself, but not its level. Grok keeps both.
    if (picked?.model) say.model = m ? m.id : other;
    if (chose || (noted && ai === 'claude')) say.level = level || '';
  }
  return { model: m?.id || null, level, name: m ? m.name : readable(other), levelName: levelName(level), real: m ? (ai === 'gemini' ? say.model : m.real || m.id) : other, say };
}

/** What's left of a choice: nothing, if the chat or the group does the same without it. That way it also follows the tool when a new model becomes the usual one. */
export function worthKeeping(ai, list, picked, noted) {
  const one = find(list, picked?.model), model = one ? one.m.id : String(picked?.model || '').trim(), level = picked?.level || one?.level || '';
  if (!model && !level) return null;
  const with_ = next(ai, list, { model, level }, noted), without = next(ai, list, null, noted);
  if (with_.model && with_.model === without.model && with_.level === without.level) return null;
  return { model, level: with_.model && with_.level !== level ? '' : level };
}
