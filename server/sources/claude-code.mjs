// Claude Code sessions: ~/.claude/projects/<folder>/<session>.jsonl. Claude Cowork writes the same kind of file, so it's read here too.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, OURS } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { repoHint, repoNow } from '../repos.mjs';
import { addMessages, addUsage, attached, readAgain, summarize, titleFrom, upsertChat } from '../store.mjs';
import { claudeSays, claudeStep, isHelper, picked } from '../steps.mjs';
import { join, noteIn } from '../twins.mjs';
import { breathe, lastLines, named, readNew, walk } from './jsonl.mjs';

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
/** What you wrote, and what you attached if your words don't say so. What a tool sends back isn't yours. */
function yoursOf(content) {
  const text = textOf(content), parts = Array.isArray(content) && !content.some((b) => b?.type === 'tool_result') && !/\[Image #\d+\]/.test(text) ? content : [];
  const files = parts.filter((b) => b?.type === 'document').map((b) => b.title || 'a file'), pictures = parts.filter((b) => b?.type === 'image').length;
  return [text, attached(files, pictures)].filter(Boolean).join('\n\n');
}
/** What a helper answered. It comes back as the result of the step that sent it, or later in a note of its own: [step, answer]. */
function helped(d, state) {
  const c = d.message.content, out = [];
  for (const b of Array.isArray(c) ? c : []) if (b?.type === 'tool_result' && state.helpers?.[b.tool_use_id]) {
    const text = (typeof b.content === 'string' ? b.content : (b.content || []).filter((x) => x?.type === 'text').map((x) => x.text).join('\n\n')).replace(/\n*agentId: \S+ \([\s\S]*$/, '').replace(/<usage>[\s\S]*?<\/usage>/g, '').trim();
    if (/^Async agent launched/.test(text)) continue; // its answer follows
    delete state.helpers[b.tool_use_id];
    if (text) out.push([b.tool_use_id, text]);
  }
  for (const [note] of (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text || '').join('\n') : '').matchAll(/<task-notification>[\s\S]*?<\/task-notification>/g)) {
    const id = /<tool-use-id>(.*?)<\/tool-use-id>/.exec(note)?.[1], text = /<result>([\s\S]*)<\/result>/.exec(note)?.[1].trim();
    if (id && text) { delete state.helpers?.[id]; out.push([id, text]); }
  }
  return out;
}
const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
/** The repository of a pull request that this chat worked on. */
const linked = (d) => (d.type === 'pr-link' && /^[\w.-]+\/[\w.-]+$/.test(d.prRepository || '') ? d.prRepository : null);

/** What you write while Claude is at work goes in at its next step, and is saved in another way than your other messages. */
function asLine(d) {
  const a = d.type === 'attachment' && d.attachment?.type === 'queued_command' ? d.attachment : null;
  if (!a || a.isMeta || (a.commandMode || 'prompt') !== 'prompt' || (a.origin?.kind || 'human') !== 'human') return d;
  return { ...d, type: 'user', message: { role: 'user', content: a.prompt } };
}

function handle(chat, state, lines) {
  const { id, source } = chat, messages = [], say = (m) => { messages.push(m); state.last = m.mid; }, did = (m) => messages.push({ ...m, role: 'step', behind: state.last });
  for (const [line, at] of lines) {
    const d = asLine(line);
    if (d.type === 'custom-title' && d.customTitle) { state.title = d.customTitle; state.named = true; continue; }
    if (d.type === 'ai-title' && d.aiTitle && !state.named) { state.title = d.aiTitle; continue; }
    if (d.type === 'summary' && d.summary && !state.title) { state.title = titleFrom(d.summary); continue; }
    if (linked(d)) { state.pr = linked(d); continue; }
    if ((d.type !== 'user' && d.type !== 'assistant') || d.isSidechain || !d.message) continue;
    // This app's own questions to Claude aren't chats of yours.
    if (d.cwd && inside(d.cwd, OURS)) state.own = true;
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
      for (const [step, detail] of helped(d, state)) did({ mid: `s:${step}`, detail });
      if (d.isMeta || d.isCompactSummary) continue;
      // What you picked when Claude asked you.
      const choice = picked(d.toolUseResult?.answers);
      if (choice) { say({ mid, role: 'user', text: choice, ts }); continue; }
      const text = yoursOf(d.message.content);
      if (/^\[Request interrupted by user/.test(text)) { state.turn = 'waiting'; continue; }
      if (text) say({ mid, role: 'user', text, ts });
      continue;
    }
    const m = d.message;
    // Claude Code writes this line itself when a chat goes on after a stopped turn.
    if (m.model === '<synthetic>' && textOf(m.content) === 'No response requested.') continue;
    if (m.model && m.model !== '<synthetic>') { state.model = m.model; state.level = typeof d.effort === 'string' ? d.effort : null; }
    const text = textOf(m.content);
    if (text) say({ mid, role: 'assistant', text, ts });
    state.turn = m.stop_reason && m.stop_reason !== 'tool_use' && m.stop_reason !== 'pause_turn' ? 'waiting' : 'working';
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type !== 'tool_use') continue;
      const says = claudeSays(b.name, b.input), step = !says && claudeStep(b.name, b.input);
      if (says) say({ mid: `s:${b.id}`, role: 'assistant', text: says, ts });
      if (step) did({ mid: `s:${b.id}`, text: step, ts });
      if (step && isHelper(b.name)) (state.helpers ??= {})[b.id] = 1;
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
/** Reads a session file from the first line to the last, once. asIs(line): the line as it counts for this chat, or null. */
export async function readWhole(file, chat, asIs) {
  const state = {}, list = [];
  const save = () => tx(() => handle(chat, state, list.splice(0)));
  let rest = Buffer.alloc(0), at = 0;
  for await (const b of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
    const data = rest.length ? Buffer.concat([rest, b]) : b;
    let start = 0, i;
    while ((i = data.indexOf(10, start)) >= 0) {
      let d = null;
      try { d = asIs(JSON.parse(data.toString('utf8', start, i))); } catch { /* skip a damaged line */ }
      if (d) list.push([d, at + start]);
      start = i + 1;
    }
    at += start; rest = Buffer.from(data.subarray(start));
    if (list.length > 200) save();
    await breathe();
  }
  save();
  return state;
}
/** Saves what a session says about its chat. `more` overrules the session. */
export function saveSession(chat, s, more = {}) {
  const tasks = s.tasks ? Object.values(s.tasks).filter((x) => x !== 'deleted') : null;
  const [done, total] = tasks ? [tasks.filter((x) => x === 'completed').length, tasks.length] : s.todos || [null, null];
  upsertChat({ id: chat.id, provider: 'claude', source: chat.source, nativeId: chat.nativeId, title: s.title, cwd: s.cwd, repo: repoNow('cwd' in more ? more.cwd : s.cwd), branch: s.branch, model: s.model, level: s.level, turn: s.turn, createdAt: s.created, updatedAt: s.updated, tasksDone: done, tasksTotal: total, ...more });
  if (s.pr) repoHint(chat.id, s.pr);
  summarize(chat.id);
  if (s.notes) join(`claude-live:${s.notes}`, chat.id);
}

const READER = 4;
/** After an update that reads sessions better, every session that's still there is read once more. */
function startOver() {
  if (kvGet('reader:claude-code') === READER) return;
  tx(() => {
    const dir = `${root()}/`;
    for (const { path: file } of q('SELECT path FROM files WHERE substr(path, 1, ?) = ?').all(dir.length, dir)) {
      if (!fs.existsSync(file)) continue; // Claude Code tidies up after a month. This app keeps the chat.
      readAgain(`claude-code:${path.basename(file, '.jsonl')}`);
      q('DELETE FROM files WHERE path = ?').run(file);
    }
    kvSet('reader:claude-code', READER);
  });
}

const session = (n) => n.endsWith('.jsonl') && !n.startsWith('agent-'); // agent-… holds what a helper did for the chat
/** What this app does with Claude Code in its own folders isn't a chat of yours. */
const OWN = [OURS, fs.realpathSync(OURS)].map((d) => d.replace(/[^a-z\d]/gi, '-')), own = (file) => OWN.some((d) => path.basename(path.dirname(file)).startsWith(d));
/** Reads every session, or only the files in `only`. Returns how many chats changed. */
export async function syncClaudeCode(only) {
  startOver();
  let changed = 0;
  for (const [file, stat] of only ? named(only.filter((f) => session(path.basename(f)))) : walk(root(), 1, session)) {
    if (own(file)) continue;
    await breathe();
    const nativeId = path.basename(file, '.jsonl'), chat = { id: `claude-code:${nativeId}`, source: 'claude-code', nativeId };
    const s = readSession(file, stat, chat);
    if (!s) continue;
    saveSession(chat, s);
    changed++;
  }
  return changed;
}
/** What older versions of this app didn't read: the last lines of a session name a pull request if there was one. Only for chats that still have no repository. */
export async function oldLinks() {
  let n = 0;
  const dir = `${root()}/`, none = q('SELECT 1 FROM chats WHERE id = ? AND repo IS NULL');
  for (const { path: file } of q('SELECT path FROM files WHERE substr(path, 1, ?) = ?').all(dir.length, dir)) {
    const id = `claude-code:${path.basename(file, '.jsonl')}`;
    if (none.get(id)) { const repo = (await lastLines(file)).map(linked).findLast(Boolean); if (repo && repoHint(id, repo)) n++; }
  }
  return n;
}
export const claudeCodeRoot = root;
