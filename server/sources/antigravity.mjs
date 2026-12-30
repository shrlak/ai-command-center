// Antigravity CLI (Google AI plan): a summary database plus one transcript per conversation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { HOME } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { repoNow } from '../repos.mjs';
import { addMessages, addUsage, summarize, titleFrom, upsertChat } from '../store.mjs';
import { agyStep } from '../steps.mjs';
import { noteAntigravityProjects } from './app-projects.mjs';

export const antigravityRoot = () => process.env.ACC_AGY_DIR || path.join(HOME, '.gemini', 'antigravity-cli');
const time = (s) => { const t = Date.parse(String(s || '').replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1')); return Number.isNaN(t) ? null : t; };

function folder(uris) {
  let first = uris;
  try { const a = JSON.parse(uris); first = Array.isArray(a) ? a[0] : a; } catch { first = String(uris || '').split(/[,\n]/)[0]; }
  if (!first) return undefined;
  try { return first.startsWith('file:') ? fileURLToPath(first) : first; } catch { return undefined; }
}

const transcriptFile = (id) => path.join(antigravityRoot(), 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
function transcript(id) {
  const out = [], used = [];
  let raw, model;
  try { raw = fs.readFileSync(transcriptFile(id), 'utf8'); } catch { return { out, used }; }
  raw.split('\n').forEach((line, i) => {
    let d;
    try { d = JSON.parse(line); } catch { return; }
    const role = d.type === 'USER_INPUT' ? 'user' : d.type === 'PLANNER_RESPONSE' ? 'assistant' : null;
    if (role === 'assistant' && d.model) model = d.model;
    if (role === 'assistant' && d.output_tokens && time(d.created_at)) used.push({ step: d.step_index ?? i, model: d.model, ts: time(d.created_at), input: d.input_tokens || 0, cached: d.cache_read_tokens || 0, output: d.output_tokens });
    const calls = (Array.isArray(d.tool_calls) ? d.tool_calls : []).map(agyStep), at = time(d.created_at), key = d.step_index ?? i;
    const tell = () => calls.forEach((c, k) => { if (c.says) out.push({ mid: `s${key}:${k}`, role: 'assistant', text: c.says, ts: at }); else if (c.step) out.push({ mid: `s${key}:${k}`, role: 'step', text: c.step, ts: at }); });
    if (!role || typeof d.content !== 'string') return tell();
    const req = d.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
    const text = (req ? req[1] : d.content.replace(/<([A-Z_]+)>[\s\S]*?<\/\1>/g, '')).trim();
    if (text) out.push({ mid: `s${key}`, role, text, ts: at });
    tell();
  });
  return { out, used, model };
}

export function syncAntigravity() {
  const file = path.join(antigravityRoot(), 'conversation_summaries.db');
  if (!fs.existsSync(file)) return 0;
  // Conversations started by this app's group chat belong to the room, not to the chat list.
  const own = new Set(kvGet('agy-own') || []), projects = noteAntigravityProjects(antigravityRoot());
  let src, rows, changed = 0;
  try {
    src = new DatabaseSync(file, { readOnly: true });
    const named = src.prepare("SELECT 1 FROM pragma_table_info('conversation_summaries') WHERE name = 'project_id'").get(); // older versions don't have it
    rows = src.prepare(`SELECT conversation_id id, title, preview, last_modified_time m, last_user_input_time u, workspace_uris w, not_fully_idle busy, ${named ? 'project_id' : 'NULL'} p FROM conversation_summaries WHERE parent_conversation_id = ''`).all();
  } finally { src?.close(); }
  tx(() => {
    for (const r of rows) {
      if (own.has(r.id) || !/^[\w-]+$/.test(r.id)) continue;
      const updated = time(r.m) || 0;
      const id = `antigravity:${r.id}`, projectKey = projects.has(`gemini:${r.p}`) ? `gemini:${r.p}` : null;
      // The transcript can grow before the summary's time changes, so both decide whether there's something new.
      let size = 0;
      try { size = fs.statSync(transcriptFile(r.id)).size; } catch { /* no transcript yet */ }
      const mark = JSON.stringify([r.m, r.title, r.busy, size, projectKey]);
      if (q('SELECT state FROM files WHERE path = ?').get(id)?.state === mark) continue;
      q(`INSERT INTO files (path, offset, size, mtime, state) VALUES (?, 0, ?, 0, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, state = excluded.state`).run(id, size, mark);
      const { out: messages, used, model } = transcript(r.id);
      if (!messages.some((m) => m.role !== 'step') && r.preview) messages.push({ mid: 'preview', role: 'user', text: r.preview, ts: time(r.u) });
      if (!messages.length) continue;
      upsertChat({ id, provider: 'gemini', source: 'antigravity', nativeId: r.id, title: r.title ? titleFrom(r.title) : undefined, cwd: folder(r.w), repo: repoNow(folder(r.w)), projectKey, model, turn: r.busy ? 'working' : 'waiting', updatedAt: updated, createdAt: messages[0].ts || updated });
      addMessages(id, messages);
      for (const u of used) addUsage({ id: `agy:${r.id}:${u.step}`, provider: 'gemini', source: 'antigravity', chatId: id, ...u });
      summarize(id);
      changed++;
    }
    // Deleted in Antigravity, from its list and its store: then it's gone here too. The tokens it used stay counted.
    // A folder with leftovers stays behind on the disk, so that one says nothing.
    // A chat that came back from a backup was never in this list, so it isn't missing from it either: only what was read here has a line in files.
    const there = new Set(rows.map((r) => `antigravity:${r.id}`));
    let kept = [];
    try { kept = fs.readdirSync(path.join(antigravityRoot(), 'conversations')); } catch { /* no store */ }
    for (const { id, sid } of q("SELECT id, native_id sid FROM chats WHERE source = 'antigravity' AND id IN (SELECT path FROM files)").all()) {
      if (there.has(id) || !/^[\w-]+$/.test(sid) || kept.some((n) => n.startsWith(sid))) continue;
      for (const t of ['messages', 'steps']) q(`DELETE FROM ${t} WHERE chat_id = ?`).run(id); q('DELETE FROM chats WHERE id = ?').run(id); q('DELETE FROM files WHERE path = ?').run(id);
      changed++;
    }
  });
  return changed;
}

export function rememberOwn(id) {
  if (!id) return;
  const own = kvGet('agy-own') || [];
  if (!own.includes(id)) kvSet('agy-own', [...own, id].slice(-5000));
}
