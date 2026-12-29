// Codex sessions (ChatGPT plan): ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. Codex compresses older ones to .jsonl.zst.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { recordLimits, codexWindows } from '../limit-store.mjs';
import { repoName } from '../places.mjs';
import { repoHint, repoNow } from '../repos.mjs';
import { addMessages, addUsage, attached, readAgain, summarize, upsertChat } from '../store.mjs';
import { codexPicked, codexStep } from '../steps.mjs';
import { breathe, firstLine, named, readNew, unpack, walk } from './jsonl.mjs';

const root = () => process.env.CODEX_HOME || path.join(HOME, '.codex');

// Codex puts frames around what you write: pictures, files you attached or had open, goals, and the times you asked it to come back to a chat.
const PICTURE = /^\s*<\/?(image|audio)\b[^>]*>\s*$/, REQUEST = /^## My request(?: for Codex)?:?[ \t]*$/m, GOAL = /user-provided data\.[\s\S]*<objective>/;
const plain = (t) => t.replace(/&(lt|gt|quot|apos|amp);/g, (_, n) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[n]);
const within = (t, tag) => plain(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(t)?.[1].trim() || '');

/** What you wrote, without those frames, and the names of what you attached. */
function userText(p, state) {
  const all = p.content || [], texts = all.filter((c) => c.type === 'input_text'), said = [], files = new Set();
  // Newer versions say which parts are yours. Older ones mix in tagged blocks.
  const kinds = p.internal_chat_message_metadata_passthrough?.content_item_kinds, of = kinds && [all, texts].find((l) => l.length === kinds.length);
  for (const c of texts) {
    const kind = of && String(kinds[of.indexOf(c)]);
    let text = c.text || '';
    if (PICTURE.test(text) || (kind && (!kind.startsWith('user') || /(error|omitted)$/.test(kind)))) continue;
    if (/^\s*<heartbeat>/.test(text)) text = within(text, 'instructions');
    else if (GOAL.test(text)) { text = within(text, 'objective'); if (text === state.goal) continue; state.goal = text; } // Codex repeats it at every step
    else if (!kind && /^\s*(<[a-z_]+>|# AGENTS\.md|<INSTRUCTIONS>)/i.test(text)) continue;
    const at = /^\s*# /.test(text) && REQUEST.exec(text);
    if (at) {
      const list = text.slice(0, at.index).split(/^# /m).find((s) => s.startsWith('Files mentioned by the user')) || '';
      for (const [, name] of list.matchAll(/^## (.+?): (?=[/~]|[A-Z]:\\)/gm)) files.add(name);
      text = text.slice(at.index + at[0].length);
    }
    said.push(text.trim());
  }
  return [...said, attached([...files], all.filter((c) => c.type === 'input_image').length)].filter(Boolean).join('\n\n');
}

function handle(state, lines) {
  const messages = [];
  for (const [d, at] of lines) {
    const p = d.payload || {};
    const ts = Date.parse(d.timestamp) || null;
    if (ts) { state.created ??= ts; state.updated = Math.max(state.updated || 0, ts); }
    if (d.type === 'session_meta') {
      if (state.sid) continue; // a fork repeats its parent's header
      state.sid = p.id; state.cwd = p.cwd; state.branch = p.git?.branch; state.repo = repoName(p.git?.repository_url);
      state.sub = !!(p.source && typeof p.source === 'object' && (p.source.subagent || p.source.subAgent)) || p.thread_source === 'subagent';
    } else if (d.type === 'turn_context') {
      if (p.model) { state.model = p.model; state.level = typeof p.effort === 'string' ? p.effort : null; }
    } else if (d.type === 'response_item') {
      if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
        const text = p.role === 'user' ? userText(p, state) : (p.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n\n').trim();
        if (text) messages.push({ mid: `@${at}`, role: p.role, text, ts });
      } else if (p.type === 'function_call' && p.name === 'update_plan') {
        try { const plan = JSON.parse(p.arguments).plan; state.plan = [plan.filter((s) => s.status === 'completed').length, plan.length]; } catch { /* unreadable plan */ }
      } else if (p.type === 'function_call_output') {
        if (p.call_id && p.call_id === state.asked) { state.asked = null; const text = codexPicked(p.output); if (text) messages.push({ mid: `@${at}`, role: 'user', text, ts }); }
      } else {
        const { step, says } = codexStep(p);
        if (says) { state.asked = p.call_id; messages.push({ mid: `@${at}`, role: 'assistant', text: says, ts }); }
        if (step) messages.push({ mid: `@${at}`, role: 'step', text: step, ts });
      }
    } else if (d.type === 'event_msg') {
      if (p.type === 'task_started' || p.type === 'turn_started') state.turn = 'working';
      else if (p.type === 'task_complete' || p.type === 'turn_complete' || p.type === 'turn_aborted') state.turn = 'waiting';
      else if (p.type === 'thread_name_updated' && p.thread_name) state.title = p.thread_name;
      else if (p.type === 'token_count') {
        const u = p.info?.last_token_usage;
        if (u && ts && !state.sub) addUsage({ id: `cx:${state.sid}:${at}`, provider: 'chatgpt', source: 'codex', chatId: `codex:${state.sid}`, model: state.model, ts, input: (u.input_tokens || 0) - (u.cached_input_tokens || 0), cached: u.cached_input_tokens || 0, output: u.output_tokens || 0 });
        if (p.rate_limits && ts) { const w = codexWindows([p.rate_limits]); if (w.length) state.limits = { ts, w }; }
      }
    }
  }
  if (messages.length && state.sid && !state.sub) {
    const id = `codex:${state.sid}`;
    upsertChat({ id, provider: 'chatgpt', source: 'codex', nativeId: state.sid });
    addMessages(id, messages);
  }
}

export const isSession = (name) => /\.jsonl(\.zst)?$/.test(name);
const packed = (file) => file.endsWith('.zst');
const ARCHIVE = 'archived_sessions';

/** The names of your chats, as Codex shows them. A later line replaces an earlier one. */
function readNames() {
  const file = path.join(root(), 'session_index.jsonl');
  let changed = 0;
  for (const [f, stat] of named([file])) {
    readNew(f, stat, () => ({}), (_, lines) => {
      for (const [d] of lines) if (d.id && typeof d.thread_name === 'string' && d.thread_name.trim()) {
        const name = d.thread_name.trim();
        q('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`codex-name:${d.id}`, name);
        changed += q('UPDATE chats SET title = ? WHERE id = ? AND title IS NOT ?').run(name, `codex:${d.id}`, name).changes;
      }
    });
  }
  return changed;
}
const nameOf = (sid) => q('SELECT value FROM kv WHERE key = ?').get(`codex-name:${sid}`)?.value;

/** A chat you archive in Codex counts as done here. Bringing it back there brings it back here. */
function place(id, file) {
  const tail = `/${path.basename(file).replace(/\.zst$/, '')}`, shelf = path.join(root(), ARCHIVE);
  const before = q("SELECT path FROM files WHERE path <> ? AND (substr(path, -length(?)) = ? OR substr(path, -length(?) - 4) = ? || '.zst')").all(file, tail, tail, tail, tail).map((r) => r.path);
  const was = before.some((f) => path.dirname(f) === shelf), is = path.dirname(file) === shelf;
  if (is && !was) q('UPDATE chats SET done_at = ? WHERE id = ?').run(Date.now(), id);
  if (was && !is) q('UPDATE chats SET done_at = NULL WHERE id = ?').run(id);
  for (const f of before) q('DELETE FROM files WHERE path = ?').run(f); // it moved, and may move back
}

const READER = 2;
/** After an update that reads sessions better, every session that's still there is read once more. */
function startOver() {
  if (kvGet('reader:codex') === READER) return;
  tx(() => {
    const dir = `${root()}/`;
    for (const { path: file, state } of q('SELECT path, state FROM files WHERE substr(path, 1, ?) = ?').all(dir.length, dir)) {
      if (!isSession(file) || !fs.existsSync(file)) continue;
      readAgain(`codex:${JSON.parse(state || '{}').sid}`);
      q('UPDATE files SET offset = 0, size = -1, state = NULL WHERE path = ?').run(file); // the row stays, so an archived chat isn't taken for one you just archived
    }
    kvSet('reader:codex', READER);
  });
}

/** Reads every session, or only the files in `only`. Returns how many chats changed. */
export async function syncCodex(only) {
  startOver();
  let changed = readNames();
  const files = only ? named(only) : [...walk(path.join(root(), 'sessions'), 3, isSession), ...walk(path.join(root(), ARCHIVE), 0, isSession)];
  for (const [file, stat] of files) {
    await breathe();
    let s, unpacked = null;
    const fresh = !q('SELECT 1 FROM files WHERE path = ?').get(file);
    if (packed(file)) {
      if (fs.existsSync(file.slice(0, -4))) continue; // Codex is just packing or unpacking it
      unpacked = await unpack(file, stat);
      if (!unpacked) continue;
    }
    if (!readNew(file, stat, () => ({}), (state, lines) => { s = state; handle(state, lines); }, unpacked) || !s?.sid) continue;
    if (s.limits) { recordLimits('chatgpt', s.limits.w, 'a Codex session', s.limits.ts); }
    if (s.sub) continue;
    const id = `codex:${s.sid}`;
    upsertChat({ id, provider: 'chatgpt', source: 'codex', nativeId: s.sid, title: nameOf(s.sid) || s.title, cwd: s.cwd, repo: repoNow(s.cwd, s.repo), branch: s.branch, model: s.model, level: s.level, turn: s.turn, createdAt: s.created, updatedAt: s.updated, tasksDone: s.plan?.[0], tasksTotal: s.plan?.[1] });
    summarize(id);
    if (fresh) place(id, file);
    changed++;
  }
  return changed;
}
/** What older versions of this app didn't read: a session's first line names the repository its folder was in. Only for chats that still have none. */
export async function oldRepos() {
  let n = 0;
  const dir = `${root()}/`, chat = q("SELECT cwd FROM chats WHERE id = ? AND repo IS NULL");
  for (const { path: file, state } of q('SELECT path, state FROM files WHERE substr(path, 1, ?) = ?').all(dir.length, dir)) {
    const id = `codex:${JSON.parse(state || '{}').sid}`, c = chat.get(id);
    if (!c) continue;
    const repo = repoName((await firstLine(file))?.payload?.git?.repository_url);
    if (!repo) continue;
    repoNow(c.cwd, repo);
    repoHint(id, repo); n++;
  }
  return n;
}
export const codexRoot = root;
