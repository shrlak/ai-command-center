// Codex sessions (ChatGPT plan): ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. Codex compresses older ones to .jsonl.zst.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.mjs';
import { q } from '../db.mjs';
import { recordLimits, codexWindows } from '../limit-store.mjs';
import { addMessages, addUsage, summarize, upsertChat } from '../store.mjs';
import { breathe, named, readNew, unpack, walk } from './jsonl.mjs';

const root = () => process.env.CODEX_HOME || path.join(HOME, '.codex');

function userText(p) {
  const parts = (p.content || []).filter((c) => c.type === 'input_text' && c.text);
  const kinds = p.internal_chat_message_metadata_passthrough?.content_item_kinds;
  // Newer versions say which parts the person typed. Older ones mix in tagged context blocks.
  const mine = kinds ? parts.filter((_, i) => String(kinds[i]).startsWith('user')) : parts.filter((c) => !/^\s*(<[a-z_]+>|# AGENTS\.md|<INSTRUCTIONS>)/i.test(c.text));
  return mine.map((c) => c.text).join('\n\n').trim();
}

function handle(state, lines) {
  const messages = [];
  for (const [d, at] of lines) {
    const p = d.payload || {};
    const ts = Date.parse(d.timestamp) || null;
    if (ts) { state.created ??= ts; state.updated = Math.max(state.updated || 0, ts); }
    if (d.type === 'session_meta') {
      if (state.sid) continue; // a fork repeats its parent's header
      state.sid = p.id; state.cwd = p.cwd; state.branch = p.git?.branch;
      state.sub = !!(p.source && typeof p.source === 'object' && (p.source.subagent || p.source.subAgent)) || p.thread_source === 'subagent';
    } else if (d.type === 'turn_context') {
      if (p.model) state.model = p.model;
    } else if (d.type === 'response_item') {
      if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
        const text = p.role === 'user' ? userText(p) : (p.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n\n').trim();
        if (text) messages.push({ mid: `@${at}`, role: p.role, text, ts });
      } else if (p.type === 'function_call' && p.name === 'update_plan') {
        try { const plan = JSON.parse(p.arguments).plan; state.plan = [plan.filter((s) => s.status === 'completed').length, plan.length]; } catch { /* unreadable plan */ }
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

/** Reads every session, or only the files in `only`. Returns how many chats changed. */
export async function syncCodex(only) {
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
    upsertChat({ id, provider: 'chatgpt', source: 'codex', nativeId: s.sid, title: nameOf(s.sid) || s.title, cwd: s.cwd, branch: s.branch, model: s.model, turn: s.turn, createdAt: s.created, updatedAt: s.updated, tasksDone: s.plan?.[0], tasksTotal: s.plan?.[1] });
    summarize(id);
    if (fresh) place(id, file);
    changed++;
  }
  return changed;
}
export const codexRoot = root;
