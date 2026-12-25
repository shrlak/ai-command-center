// Grok Build sessions (SuperGrok): ~/.grok/sessions/<folder>/<id>/. updates.jsonl holds every step of the chat, summary.json its name, folder and model.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.mjs';
import { kvGet, kvSet, q } from '../db.mjs';
import { repoName } from '../places.mjs';
import { repoNow } from '../repos.mjs';
import { addMessages, addUsage, attached, images, summarize, upsertChat } from '../store.mjs';
import { breathe, named, readNew, remember, same, saved, walk } from './jsonl.mjs';

export const grokRoot = () => process.env.GROK_HOME || path.join(HOME, '.grok');
export const grokSessions = () => path.join(grokRoot(), 'sessions');
const SUMMARY = 'summary.json', STEPS = 'updates.jsonl';

// ---- What this app asked by itself ----
/** Questions in a group make a session of their own. It's deleted right afterwards and never belongs in the list. */
export const ownSessions = () => kvGet('grok-own') || [];
export const own = (id) => kvSet('grok-own', [...ownSessions(), id].slice(-500));
export const notOwn = (id) => kvSet('grok-own', ownSessions().filter((x) => x !== id));

// ---- One step ----
const time = (d) => d.params?._meta?.agentTimestampMs || (d.timestamp_us ? Math.floor(d.timestamp_us / 1000) : d.timestamp ? d.timestamp * 1000 : null);
/** Grok also writes notes to itself in your name. Its own window leaves those out too, and shows only the task of a planned run. */
function plain(text) {
  const t = text.trim(), planned = /^<system-reminder>[\s\S]*?scheduled task execution[\s\S]*?<\/system-reminder>([\s\S]*)$/.exec(t);
  if (planned) return planned[1].trim();
  if (/^(<system-reminder>|<monitor-event)/.test(t) || t === '---' || /^\d.* monitor events from .* \(use /.test(t.split('\n', 1)[0])) return '';
  // A command such as /loop comes with its whole instructions. What you typed was only the command.
  const command = /^# (\/\S+)[\s\S]*?(?:^## Input\n([\s\S]*))?$/m.exec(t);
  return command && t.startsWith('# /') ? [command[1], command[2]?.trim()].filter(Boolean).join(' ') : t;
}
function part(c = {}) {
  if (c.type === 'image') return { pictures: 1 };
  if (c.type === 'resource_link' || c.type === 'resource') { const name = c.name || path.basename(c.uri || c.resource?.uri || ''); return name ? { file: name } : {}; }
  if (c.type !== 'text') return {};
  const several = c._meta?.combinedDisplayTexts;
  return { text: Array.isArray(several) && several.length > 1 ? several.join('\n\n') : plain(c._meta?.displayText || c.text || '') };
}
function whole(m) {
  if (m.role !== 'user') return m.texts.join('').trim();
  const n = /\[Image #\d+\]/.test(m.texts.join()) ? 0 : m.pictures;
  return [...m.texts, attached(n && m.files.length ? [...m.files, images(n)] : m.files, n)].filter(Boolean).join('\n\n').trim();
}

function handle(id, state, lines) {
  let messages = [];
  const put = (m) => { const text = whole(m); if (text) messages.push({ mid: m.mid, role: m.role, text, ts: m.ts }); };
  const close = () => { if (state.open) put(state.open); state.open = null; };
  for (const [d, at] of lines) {
    const u = d.params?.update, ts = time(d);
    if (!u) continue;
    if (ts) state.created ??= ts;
    const kind = u.sessionUpdate, meta = u._meta || {};
    if (kind === 'user_message_chunk') {
      const p = part(u.content), aside = !!meta.interjection, key = `${meta.promptIndex}:${aside}`;
      const goesOn = state.open?.role === 'user' && state.open.key === key && !(aside && u.content?.type === 'text');
      if (!goesOn) {
        close();
        if (Number.isInteger(meta.promptIndex)) { state.at = meta.promptIndex; state.counted = true; } else if (!state.counted && !aside) state.at += 1;
      }
      state.turn = 'working'; state.updated = ts || state.updated;
      if (meta.hideFromScrollback) continue;
      state.open = goesOn ? state.open : { mid: `${state.at}@${at}`, role: 'user', key, ts, texts: [], files: [], pictures: 0 };
      if (p.text) state.open.texts.push(p.text);
      if (p.file) state.open.files.push(p.file);
      state.open.pictures += p.pictures || 0;
    } else if (kind === 'agent_message_chunk') {
      if (state.open?.role !== 'assistant') { close(); state.open = { mid: `${state.at}@${at}`, role: 'assistant', ts, texts: [] }; }
      if (u.content?.type === 'text') state.open.texts.push(u.content.text || '');
      state.updated = ts || state.updated;
    } else if (kind === 'tool_call') {
      close(); state.updated = ts || state.updated;
    } else if (kind === 'plan') {
      const steps = Array.isArray(u.entries) ? u.entries : [];
      state.plan = [steps.filter((s) => s.status === 'completed').length, steps.length];
    } else if (kind === 'turn_completed') {
      close(); state.turn = 'waiting'; state.updated = ts || state.updated;
      // What helpers used is part of it, so their own sessions aren't counted.
      const all = u.usage || {}, by = Object.entries(all.modelUsage || {});
      for (const [model, n] of by.length ? by : [[null, all]]) {
        if (!ts || !(n.inputTokens || n.outputTokens)) continue;
        addUsage({ id: `gk:${u.prompt_id || `${id}:${at}`}:${model || ''}`, provider: 'grok', source: 'grok', chatId: id, model, ts, input: Math.max(0, (n.inputTokens || 0) - (n.cachedReadTokens || 0)), cached: n.cachedReadTokens || 0, output: n.outputTokens || 0 });
      }
    } else if (kind === 'rewind_marker' && Number.isInteger(u.target_prompt_index)) {
      // You went back to an earlier message. What came after it is gone in Grok too.
      close();
      const to = u.target_prompt_index;
      messages = messages.filter((m) => parseInt(m.mid, 10) < to);
      q('DELETE FROM messages WHERE chat_id = ? AND CAST(mid AS INTEGER) >= ?').run(id, to);
      state.at = to - 1; state.turn = 'waiting';
    }
  }
  if (state.open) put(state.open); // it may still grow, and is written again then
  if (!messages.length) return;
  upsertChat({ id, provider: 'grok', source: 'grok', nativeId: id.slice(5) });
  addMessages(id, messages);
}

// ---- The list ----
function about(file) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } // being written right now
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined), when = (v) => Date.parse(v) || undefined;
  return {
    hidden: d.hidden ?? String(d.session_kind || '').startsWith('subagent'), title: text(d.generated_title) || text(d.session_summary), cwd: text(d.info?.cwd), branch: text(d.head_branch),
    repo: (Array.isArray(d.git_remotes) ? d.git_remotes : []).map((r) => repoName(r)).find(Boolean), model: text(d.current_model_id), level: text(d.reasoning_effort) || null, created: when(d.created_at), updated: when(d.last_active_at) || when(d.updated_at),
  };
}
/** Reads every chat, or only those with files in `only`. Returns how many changed. */
export async function syncGrok(only) {
  let changed = 0;
  const mine = new Set(ownSessions()), folders = only && [...new Set(only.map((f) => path.dirname(f)))];
  for (const [file, stat] of folders ? named(folders.map((d) => path.join(d, SUMMARY))) : walk(grokSessions(), 2, (n) => n === SUMMARY)) {
    const dir = path.dirname(file), sid = path.basename(dir), id = `grok:${sid}`, old = saved(file), renewed = !same(old, stat);
    if (mine.has(sid) || !/^[\w-]+$/.test(sid)) continue;
    await breathe();
    const now = renewed ? about(file) : old.state;
    if (!now) continue;
    if (now.hidden) { if (renewed) remember(file, stat, now); continue; }
    let s = null;
    const [steps] = named([path.join(dir, STEPS)]);
    const grew = !!steps && readNew(steps[0], steps[1], () => ({ at: -1 }), (state, lines) => { s = state; handle(id, state, lines); });
    if (!grew && !renewed) continue;
    s ||= saved(path.join(dir, STEPS))?.state || {};
    remember(file, stat, now);
    if (!s.created) continue; // nothing was said yet
    upsertChat({ id, provider: 'grok', source: 'grok', nativeId: sid, title: now.title, cwd: now.cwd, repo: repoNow(now.cwd, now.repo), branch: now.branch, model: now.model, level: now.level, turn: s.turn, createdAt: now.created || s.created, updatedAt: s.updated || now.updated, tasksDone: s.plan?.[0], tasksTotal: s.plan?.[1] });
    summarize(id);
    changed++;
  }
  return changed;
}

/** Where one chat is saved. */
export function grokFiles(sid) {
  try { return fs.readdirSync(grokSessions()).map((d) => path.join(grokSessions(), d, sid, SUMMARY)).filter((f) => fs.existsSync(f)); } catch { return []; }
}
/** Grok's windows write down which chat they have open. One that crashed is still in that list, but no longer running. */
export function grokWindow(sid) {
  try { return JSON.parse(fs.readFileSync(path.join(grokRoot(), 'active_sessions.json'), 'utf8')).find((w) => w.session_id === sid) || null; } catch { return null; }
}
