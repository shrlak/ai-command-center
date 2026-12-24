// Claude Code sessions: ~/.claude/projects/<folder>/<session>.jsonl. Claude Cowork writes the same kind of file, so it's read here too.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, SCRATCH_DIR } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { addMessages, addUsage, summarize, titleFrom, upsertChat } from '../store.mjs';
import { join, noteIn } from '../twins.mjs';
import { breathe, named, readNew, walk } from './jsonl.mjs';

const root = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'), 'projects');

// What Claude Code itself puts into your messages. Of the first kind nothing is yours; the second only wraps your words.
const NOISE = 'system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-stdout|bash-stderr|task-notification|wake|system-note|session-context|ide_opened_file|ide_selection';
const WRAP = 'scheduled-task|pasted_content|relay|bash-input';
const noise = new RegExp(`<(${NOISE})(?: [^>]*)?>[\\s\\S]*?</\\1>`, 'g'), wrap = new RegExp(`</?(?:${WRAP})(?: [^>]*)?>`, 'g');
const strip = (t) => t.replace(noise, '').replace(wrap, '').trim();

function textOf(content) {
  if (typeof content === 'string') return strip(content);
  if (!Array.isArray(content)) return '';
  return strip(content.filter((b) => b?.type === 'text' && b.text).map((b) => b.text).join('\n\n'));
}
const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);

function handle(chat, state, lines) {
  const { id, source } = chat, messages = [];
  for (const [d, at] of lines) {
    if (d.type === 'custom-title' && d.customTitle) { state.title = d.customTitle; state.named = true; continue; }
    if (d.type === 'ai-title' && d.aiTitle && !state.named) { state.title = d.aiTitle; continue; }
    if (d.type === 'summary' && d.summary && !state.title) { state.title = titleFrom(d.summary); continue; }
    if ((d.type !== 'user' && d.type !== 'assistant') || d.isSidechain || !d.message) continue;
    // This app's own questions to Claude aren't chats of yours.
    if (d.cwd && inside(d.cwd, SCRATCH_DIR)) state.own = true;
    if (state.own) continue;
    const ts = Date.parse(d.timestamp) || null;
    if (ts) { state.created ??= ts; state.updated = Math.max(state.updated || 0, ts); }
    // Claude can move to another folder during a chat. The chat still belongs to the one it started in, which names the folder of its file.
    if (d.cwd && !state.home) { state.cwd = d.cwd; state.home = d.cwd.replace(/[^a-z\d]/gi, '-') === chat.folder; }
    if (d.gitBranch) state.branch = d.gitBranch;
    const mid = d.uuid || `@${at}`;
    noteIn(d.message.content, state);
    if (d.type === 'user') {
      state.turn = 'working';
      if (d.isMeta || d.isCompactSummary) continue;
      const text = textOf(d.message.content);
      if (/^\[Request interrupted by user/.test(text)) { state.turn = 'waiting'; continue; }
      if (text) messages.push({ mid, role: 'user', text, ts });
      continue;
    }
    const m = d.message;
    // Claude Code writes this line itself when a chat goes on after a stopped turn.
    if (m.model === '<synthetic>' && textOf(m.content) === 'No response requested.') continue;
    if (m.model && m.model !== '<synthetic>') state.model = m.model;
    const text = textOf(m.content);
    if (text) messages.push({ mid, role: 'assistant', text, ts });
    state.turn = m.stop_reason && m.stop_reason !== 'tool_use' && m.stop_reason !== 'pause_turn' ? 'waiting' : 'working';
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type !== 'tool_use') continue;
      if (b.name === 'AskUserQuestion' || b.name === 'ExitPlanMode') state.turn = 'waiting';
      if (b.name === 'TodoWrite' && Array.isArray(b.input?.todos)) state.todos = [b.input.todos.filter((t) => t.status === 'completed').length, b.input.todos.length];
      if (b.name === 'TaskCreate') { state.tasks ??= {}; state.tasks[Object.keys(state.tasks).length + 1] = 'pending'; }
      if (b.name === 'TaskUpdate' && b.input?.taskId && b.input.status) { state.tasks ??= {}; state.tasks[b.input.taskId] = b.input.status; }
    }
    // One reply spans several lines that repeat the same usage, so it is keyed by the reply.
    if (m.usage && m.id && ts) addUsage({ id: `cc:${m.id}`, provider: 'claude', source, chatId: id, model: m.model, ts, input: (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0), cached: m.usage.cache_read_input_tokens || 0, output: m.usage.output_tokens || 0 });
  }
  if (messages.length) { upsertChat({ id, provider: 'claude', source, nativeId: chat.nativeId }); addMessages(id, messages); }
}

/** Reads what's new in one session file. Returns what's known about the session, or null if nothing changed or it's none of yours. */
export function readSession(file, stat, chat) {
  let last;
  if (!readNew(file, stat, () => ({}), (state, lines) => { last = state; handle({ ...chat, folder: path.basename(path.dirname(file)) }, state, lines); })) return null;
  return last && !last.own ? last : null;
}
/** Saves what a session says about its chat. `more` overrules the session. */
export function saveSession(chat, s, more = {}) {
  const tasks = s.tasks ? Object.values(s.tasks).filter((x) => x !== 'deleted') : null;
  const [done, total] = tasks ? [tasks.filter((x) => x === 'completed').length, tasks.length] : s.todos || [null, null];
  upsertChat({ id: chat.id, provider: 'claude', source: chat.source, nativeId: chat.nativeId, title: s.title, cwd: s.cwd, branch: s.branch, model: s.model, turn: s.turn, createdAt: s.created, updatedAt: s.updated, tasksDone: done, tasksTotal: total, ...more });
  summarize(chat.id);
  if (s.notes) join(`claude-live:${s.notes}`, chat.id);
}

const READER = 2;
/** After an update that reads sessions better, every session that's still there is read once more. */
function startOver() {
  if (kvGet('reader:claude-code') === READER) return;
  tx(() => {
    const dir = `${root()}/`;
    for (const { path: file } of q('SELECT path FROM files WHERE substr(path, 1, ?) = ?').all(dir.length, dir)) {
      if (!fs.existsSync(file)) continue; // Claude Code tidies up after a month. This app keeps the chat.
      q('DELETE FROM messages WHERE chat_id = ?').run(`claude-code:${path.basename(file, '.jsonl')}`);
      q('DELETE FROM files WHERE path = ?').run(file);
    }
    kvSet('reader:claude-code', READER);
  });
}

const session = (n) => n.endsWith('.jsonl') && !n.startsWith('agent-'); // agent-… holds what a helper did for the chat
/** Reads every session, or only the files in `only`. Returns how many chats changed. */
export async function syncClaudeCode(only) {
  startOver();
  let changed = 0;
  for (const [file, stat] of only ? named(only.filter((f) => session(path.basename(f)))) : walk(root(), 1, session)) {
    await breathe();
    const nativeId = path.basename(file, '.jsonl'), chat = { id: `claude-code:${nativeId}`, source: 'claude-code', nativeId };
    const s = readSession(file, stat, chat);
    if (!s) continue;
    saveSession(chat, s);
    changed++;
  }
  return changed;
}
export const claudeCodeRoot = root;
