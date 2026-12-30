// The week in review: what got done, for which project, and where the limits went. Everything is read from what's already on this computer, so it costs no usage.
import { PROVIDERS } from './config.mjs';
import { q } from './db.mjs';
import { byPlace } from './found.mjs';
import { dayOf } from './library.mjs';
import { here } from './limits.mjs';
import { failedBuilds, weekSummed } from './notices.mjs';
import { githubNow } from './places.mjs';
import { titleFrom, titleOf } from './store.mjs';

const REST = 'Everything else', DAY = 86_400_000;
/** The first moment of a day, some days later. Days have 23 or 25 hours when the clocks change. */
const dayAt = (t, more = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + more).getTime(); };
export const monday = (now = Date.now()) => dayAt(now, -((new Date(now).getDay() + 6) % 7));

/** Everything that happened between two times, each with the project it was for. An answer is what came back to one message of yours, however many pieces it had. */
function gather(from, to, places, projects) {
  const chats = new Map(), rooms = new Map(), things = [];
  const add = (x) => { const p = projects.get(x.project) || null; things.push({ ...x, project: p?.id || null, tokens: 0, answers: 0, files: 0, said: false }); return things.at(-1); };
  const chat = (id) => { if (chats.has(id)) return chats.get(id); const c = q('SELECT id, provider, name, title, first_text, place_of(repo, cwd, project_key) AS place FROM chats WHERE id = ?').get(id); const t = c ? add({ kind: 'chat', id, title: titleOf(c), project: places.get(c.place)?.id }) : null; if (t) t.provider = c.provider; chats.set(id, t); return t; };
  const room = (id) => { if (rooms.has(id)) return rooms.get(id); const r = q('SELECT id, title, project_id FROM rooms WHERE id = ?').get(id), t = r ? add({ kind: 'group', id, title: r.title, project: r.project_id }) : null; rooms.set(id, t); return t; };
  const answers = {}, days = [], tokens = {}, of = {}; // provider → …
  const answered = (provider, at) => { const p = PROVIDERS[provider] ? provider : 'claude'; answers[p] = (answers[p] || 0) + 1; days.push(at); }; // Duet answers on Claude's plan
  // What was copied into a chat or a group when you went on there was said and answered before.
  for (const m of q(`WITH m AS (SELECT chat_id, ts, role, LEAD(role) OVER (PARTITION BY chat_id ORDER BY seq) AS next FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE COALESCE(updated_at, 0) >= ? AND COALESCE(created_at, 0) < ?) AND NOT (chat_id LIKE 'app:%' AND mid LIKE 'e%'))
    SELECT chat_id AS id, ts, role = 'assistant' AND next IS NOT 'assistant' AS answer FROM m WHERE ts >= ? AND ts < ?`).all(from, to, from, to)) {
    const c = chat(m.id);
    if (!c) continue;
    c.said = true;
    if (m.answer) { c.answers++; answered(c.provider, m.ts); }
  }
  for (const m of q("SELECT room_id AS id, author, m.created_at AS at, author != 'you' AND m.status = 'done' AND text != '' AND m.stage IS NOT 'pass' AS answer FROM room_messages m JOIN rooms r ON r.id = room_id WHERE m.created_at >= ? AND m.created_at < ? AND m.created_at >= r.created_at").all(from, to)) {
    const r = room(m.id);
    if (!r) continue;
    r.said = true;
    if (m.answer) { r.answers++; answered(m.author, m.at); }
  }
  let rest = 0;
  for (const u of q("SELECT u.provider, u.chat_id AS chat, m.room_id AS room, u.input + u.output AS n FROM usage u LEFT JOIN room_messages m ON u.source = 'group-chat' AND m.id = CAST(SUBSTR(u.id, 6) AS INTEGER) AND u.id = 'room:' || m.id WHERE u.ts >= ? AND u.ts < ?").all(from, to)) {
    const t = u.chat ? chat(u.chat) : u.room ? room(u.room) : null, key = t?.project || '';
    if (t) t.tokens += u.n; else rest += u.n;
    tokens[u.provider] = (tokens[u.provider] || 0) + u.n;
    (of[u.provider] ??= new Map()).set(key, (of[u.provider].get(key) || 0) + u.n);
  }
  const files = new Map();
  for (const f of q('SELECT DISTINCT path, chat, room FROM library_days WHERE day >= ? AND day < ?').all(dayOf(from), dayOf(to))) {
    const t = f.chat ? chat(f.chat) : room(f.room), key = t?.project || '';
    if (!t) continue;
    t.files++;
    (files.get(f.path) || files.set(f.path, new Set()).get(f.path)).add(key);
  }
  const all = Object.values(tokens).reduce((a, b) => a + b, 0), said = things.filter((t) => t.said);
  return { things, answers, days, tokens, of, rest, files, all, totals: { chats: said.filter((t) => t.kind === 'chat').length, answers: days.length, files: files.size, groups: said.filter((t) => t.kind === 'group').length, tokens: all } };
}
const share = (n, of) => (of ? Math.round((n / of) * 1000) / 1000 : 0);

/** The highest each limit got to, and how often one was used up. Null for a week nobody took readings in. A window counts once, however many days it was full on. */
function limitsOf(provider, from, to) {
  const rows = q("SELECT key, label, used, resets_at FROM peaks WHERE provider = ? AND at >= ? AND at < ? AND key NOT LIKE 'other:%' ORDER BY used DESC, resets_at").all(provider, from, to);
  if (!rows.length) return { highest: null, full: null };
  const full = [];
  for (const r of rows) if (r.used >= 99.5 && !full.some((f) => f.key === r.key && Math.abs(f.resets_at - r.resets_at) < 600_000)) full.push(r);
  const [top] = rows, label = top.label || q('SELECT label FROM limits WHERE provider = ? AND key = ?').get(provider, top.key)?.label || 'Limit';
  return { highest: { key: top.key, label, used: Math.min(100, Math.round(top.used)) }, full: full.length };
}
/** What the queue got done, or null if nothing in it finished that week. */
function queued(from, to) {
  const r = Object.fromEntries(q("SELECT state, COUNT(*) AS n FROM queue WHERE finished_at >= ? AND finished_at < ? GROUP BY state").all(from, to).map((x) => [x.state, x.n])); return r.done || r.failed ? { done: r.done || 0, failed: r.failed || 0 } : null;
}
/** Only the last thirty failed builds are known. For a week before those, nothing can be said. */
function builds(from, to) {
  const all = failedBuilds();
  if (!githubNow().connected && !all.length) return null;
  return all.length >= 30 && Math.min(...all.map((b) => b.at)) > from ? null : { failed: all.filter((b) => b.at >= from && b.at < to).length };
}

/** start: the first moment of the week, in case yours doesn't begin on Monday. */
export function week(start = monday()) {
  if (!Number.isFinite(start) || Math.abs(start) > 8e15) throw new Error('Say which week, by its first moment.');
  const from = dayAt(start), to = dayAt(from, 7), before = dayAt(from, -7), places = byPlace(), projects = new Map(q('SELECT id, name FROM projects WHERE hidden IS NULL').all().map((p) => [p.id, p]));
  for (const p of places.values()) if (projects.has(p.id)) projects.set(p.id, p); // these also have a name when nobody gave them one
  const now = gather(from, to, places, projects), was = gather(before, from, places, projects), groups = new Map();
  for (const t of now.things) {
    const key = t.project || '', g = groups.get(key) || groups.set(key, { id: t.project, name: projects.get(t.project)?.name || REST, chats: 0, groups: 0, answers: 0, files: 0, tokens: 0, share: 0, list: [] }).get(key);
    if (t.said) g[t.kind === 'chat' ? 'chats' : 'groups']++;
    g.answers += t.answers; g.tokens += t.tokens; g.list.push(t);
  }
  if (now.rest) (groups.get('') || groups.set('', { id: null, name: REST, chats: 0, groups: 0, answers: 0, files: 0, tokens: 0, share: 0, list: [] }).get('')).tokens += now.rest;
  for (const keys of now.files.values()) for (const k of keys) if (groups.has(k)) groups.get(k).files++;
  const name = (id) => projects.get(id)?.name || REST;
  return {
    start: from, end: to, totals: { ...now.totals, was: was.totals },
    projects: [...groups.values()].sort((a, b) => !a.id - !b.id || b.tokens - a.tokens || b.answers - a.answers || a.name.localeCompare(b.name)).map(({ list, ...g }) => ({ ...g, share: share(g.tokens, now.all), top: list.sort((a, b) => b.tokens - a.tokens || b.answers - a.answers).slice(0, 3).map((t) => ({ id: t.id, title: t.title, kind: t.kind })) })),
    ais: Object.keys(PROVIDERS).filter((p) => now.tokens[p] || now.answers[p] || was.tokens[p] || was.answers[p] || here(p)).map((p) => ({
      provider: p, answers: now.answers[p] || 0, tokens: now.tokens[p] || 0, was: { answers: was.answers[p] || 0, tokens: was.tokens[p] || 0 }, ...limitsOf(p, from, to),
      projects: [...now.of[p] || []].sort((a, b) => !a[0] - !b[0] || b[1] - a[1]).slice(0, 3).map(([id, n]) => ({ id: id || null, name: name(id), share: share(n, now.tokens[p]) })),
    })),
    days: Array.from({ length: 7 }, (_, i) => { const at = dayAt(from, i), end = dayAt(from, i + 1); return { at, answers: now.days.filter((t) => t >= at && t < end).length }; }),
    queue: queued(from, to), builds: builds(from, to),
    has: !!q('SELECT 1 FROM chats WHERE message_count > 0 AND created_at < ? LIMIT 1').get(from) || !!q('SELECT 1 FROM usage WHERE ts < ? LIMIT 1').get(from) || !!q('SELECT 1 FROM room_messages WHERE created_at < ? LIMIT 1').get(from),
  };
}

// ---- In words ----
const say = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')} million tokens` : n >= 1e4 ? `${Math.round(n / 1000)} thousand tokens` : say(n, 'token'));
const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const when = (at, o) => new Intl.DateTimeFormat('en-US', o).format(at);
const cell = (s) => String(s).replace(/\s+/g, ' ').replaceAll('|', '\\|');
/** The review as a text that you can save: { name, text }. */
export function weekText(start) {
  const w = week(start), t = w.totals, last = w.end - DAY / 2, percent = (n) => `${Math.round(n * 100)}%`;
  const lines = [`# ${when(w.start, { month: 'long', day: 'numeric' })} to ${when(last, { month: 'long', day: 'numeric', year: 'numeric' })}`, '',
    `${and([say(t.chats, 'chat'), say(t.answers, 'answer'), say(t.files, 'file'), say(t.groups, 'group')])}, with ${tokens(t.tokens)}.`,
    `The week before: ${and([say(t.was.chats, 'chat'), say(t.was.answers, 'answer'), say(t.was.files, 'file'), say(t.was.groups, 'group')])}, with ${tokens(t.was.tokens)}.`];
  if (w.projects.length) lines.push('', '## Projects', '', '| Project | Chats and groups | Answers | Files | Share of the tokens |', '|---|---:|---:|---:|---:|', ...w.projects.map((p) => `| ${cell(p.name)} | ${p.chats + p.groups} | ${p.answers} | ${p.files} | ${percent(p.share)} |`));
  for (const p of w.projects.filter((x) => x.id && x.top.length)) lines.push('', `**${cell(p.name)}**`, '', ...p.top.map((c) => `- ${titleFrom(c.title)}`));
  const used = w.ais.filter((a) => a.answers || a.tokens || a.highest);
  if (used.length) lines.push('', '## AIs', '', ...used.map((a) => `- **${PROVIDERS[a.provider].name}**: ${say(a.answers, 'answer')}, ${tokens(a.tokens)}.${a.highest ? ` Highest limit: ${a.highest.label}, ${a.highest.used}% used.` : ''}${a.full ? ` A limit was used up ${a.full === 1 ? 'once' : `${a.full} times`}.` : ''}${a.projects.some((p) => p.id) ? ` Most of it went to ${and(a.projects.map((p) => `${p.id ? p.name : 'everything else'} (${percent(p.share)})`))}.` : ''}`));
  lines.push('', '## Days', '', ...w.days.map((d) => `- ${when(d.at, { weekday: 'long' })}: ${say(d.answers, 'answer')}`));
  const more = [w.queue && `Queue: ${w.queue.done} done, ${w.queue.failed} failed.`, w.builds?.failed && `${say(w.builds.failed, 'build')} failed on GitHub.`].filter(Boolean);
  if (more.length) lines.push('', ...more);
  const d = new Date(w.start);
  return { name: `Week of ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.md`, text: `${lines.join('\n')}\n` };
}
/** One sentence for the weekly notice. In the first two days of a week, it's about the one before. names: whether it may name a project. */
export function weekLine(now = Date.now(), names = true) {
  const this_ = monday(now), w = week(now - this_ < 2 * DAY ? dayAt(this_, -7) : this_), t = w.totals, top = w.projects.find((p) => p.id && (p.tokens || p.answers));
  if (!t.answers) return 'No answers this week.';
  return `${and([say(t.answers, 'answer'), t.files && say(t.files, 'file'), t.groups && say(t.groups, 'group')].filter(Boolean))}${names && top ? `, most of it for “${top.name}”` : ''}.`;
}
weekSummed(weekLine);
