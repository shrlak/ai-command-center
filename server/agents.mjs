// Runs one turn of Claude, ChatGPT or Gemini through its own command-line tool, on the user's plan.
// access: 'none' (just talk), 'read' (may read the project folder), 'write' (may also edit files in it), 'run' (and run commands there),
// 'all' (anything on this computer, and nobody asks first).
// resume: goes on with one of the tool's own chats and saves it there. Without it, nothing is saved.
// model, level: which model, and how much it thinks. Left out, the tool decides. See web/js/pick.js.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PROVIDERS, SCRATCH_DIR } from './config.mjs';
import { lastLine, parseLine, providerBin, run } from './cli.mjs';
import { claudeWindows, recordLimits } from './limit-store.mjs';
import { rememberOwn } from './sources/antigravity.mjs';

const TURN_LIMIT = 15 * 60_000;
export const MODEL_NAME = /^[\w][\w.:\-[\]() ]{0,80}$/;
/** The tools' own words when they don't take the model you picked. 'old': a newer version of the tool would. */
export function refusedModel(text) {
  if (/does not support this model; version|model requires a newer version/i.test(text)) return 'old';
  return /issue with the selected model|Claude \w+ is not available with the Claude|model is not supported when using Codex|model [`'"][^`'"]+[`'"] does not exist|invalid model selection|requested model is not available/i.test(text) ? 'no' : null;
}

const LONG_TURN = 2 * 60 * 60_000; // work in a chat of your own can take a while, and you can stop it
/** A reply in a group is short, unless the AI does the whole work in it. */
const limitOf = (access) => (access === 'all' ? LONG_TURN : TURN_LIMIT);
const clip = (s, n = 60) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };

const FILE_NAMES = { Read: 'Reading', Grep: 'Searching', Glob: 'Looking for', Edit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing' };
/** What Antigravity is doing, from the name of its tool. */
const STEPS = [[/web|url|browser/, 'Looking on the web'], [/^(read|view|list|glob)/, 'Reading files'], [/search|grep|find/, 'Searching files'], [/write|edit|replace/, 'Editing files'], [/command/, 'Running a command']];
export const stepWords = (tool) => STEPS.find(([name]) => name.test(tool || ''))?.[1] || 'Working';
const base = (p) => String(p || '').split(/[\\/]/).pop();

/** What Claude is about to do, for the card that asks you. */
function question({ tool_name: tool, display_name: name, input = {}, description }) {
  if (tool === 'Bash') return { verb: 'run', what: String(input.command || ''), why: String(description || input.description || '') };
  const file = input.file_path || input.notebook_path || input.path;
  if (file) return { verb: /^(Edit|Write|NotebookEdit)$/.test(tool) ? 'change' : 'read', what: String(file), why: '' };
  return { verb: 'use', what: String(name || tool), why: String(description || '') };
}

async function claude(bin, { prompt, cwd, access, model, level, resume, signal, onRead, onText, onActivity, onAsk }) {
  const tools = { none: '', read: 'Read,Glob,Grep', write: 'Read,Glob,Grep,Edit,Write', run: 'Read,Glob,Grep,Edit,Write,Bash', all: 'Read,Glob,Grep,Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch' }[access];
  const mode = { write: 'acceptEdits', run: 'acceptEdits', all: 'bypassPermissions' }[access];
  const args = (safe) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--tools', tools,
    // A chat of your own keeps the project's instructions, and asks you before it does something it isn't allowed to.
    ...(resume ? ['--resume', resume, '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio'] : ['--no-session-persistence', ...(safe ? ['--safe-mode'] : [])]),
    ...(mode ? ['--permission-mode', mode] : []), ...(model ? ['--model', model] : []), ...(level ? ['--effort', level] : [])];
  let text, part = -1, fresh = true, result, pipe, note;
  const answer = async (id, request) => {
    const yes = await onAsk(question(request));
    pipe?.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response: yes ? { behavior: 'allow', updatedInput: request.input } : { behavior: 'deny', message: 'The user didn’t allow this.' } } })}\n`);
  };
  const onLine = (line) => {
    const d = parseLine(line);
    if (!d || d.parent_tool_use_id) return;
    if (d.type === 'stream_event') {
      const e = d.event;
      if (e.type === 'message_start') { onRead(); text = ''; if (!resume) onText('', 0); }
      else if (e.type === 'content_block_start' && e.content_block?.type === 'text') { fresh = true; if (resume) text = ''; }
      else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { text += e.delta.text; if (fresh && text.trim()) { part++; fresh = false; } onText(text, Math.max(0, part)); }
    } else if (d.type === 'assistant') {
      for (const b of d.message?.content || []) if (b.type === 'tool_use') onActivity(b.name === 'Bash' ? `Running ${clip(b.input?.command)}` : /^Web/.test(b.name) ? 'Looking on the web' : `${FILE_NAMES[b.name] || b.name} ${base(b.input?.file_path || b.input?.notebook_path) || b.input?.pattern || ''}`.trim());
    } else if (d.type === 'control_request' && d.request?.subtype === 'can_use_tool') answer(d.request_id, d.request);
    else if (d.type === 'rate_limit_event') {
      const i = d.rate_limit_info || {};
      const w = claudeWindows(i.unifiedWindows || (i.rateLimitType && i.utilization != null ? { [i.rateLimitType]: i } : {}));
      recordLimits('claude', w, 'Claude Code');
    } else if (d.type === 'system' && d.fallback_model) note = clip(d.content, 200); // “Switched to Opus 9.5 because Opus 9.6 is not available”
    else if (d.type === 'result') { result = d; pipe?.end(); }
  };
  const opts = { cwd, signal, onLine, ...(resume ? { timeout: LONG_TURN, input: `${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`, talk: (p) => { pipe = p; } } : { timeout: limitOf(access), input: prompt }) };
  let r = await run(bin, args(true), opts);
  if (!result && !resume && /unknown option.*safe-mode/i.test(r.stderr)) r = await run(bin, args(false), opts);
  if (!result) throw new Error(lastLine(r.stderr) || `Claude Code stopped without an answer (code ${r.code})`);
  if (result.is_error) throw new Error(String(result.result || result.errors?.[0] || lastLine(r.stderr) || 'Claude Code reported an error').slice(0, 400));
  const u = result.usage || {};
  return { text: result.result || text || '', note, usage: { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 } };
}

/** How long Codex may look for a connection before the turn ends with a clear message. By itself it would wait forever. */
const OFFLINE_LIMIT = Number(process.env.ACC_OFFLINE_LIMIT) || 60_000;

/** The command itself, without the shell that Codex wraps around it. */
const inner = (c) => String(Array.isArray(c) ? c.at(-1) : c || '').replace(/^\S*\/?(?:bash|zsh|sh)\s+-l?c\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2');

async function chatgpt(bin, { prompt, cwd, access, model, level, resume, signal, onRead, onText, onActivity }) {
  // Codex runs commands in a closed box of its own: this folder only, and no internet unless you allow commands. If you allow everything, there's no box.
  const sandbox = access === 'all' ? 'danger-full-access' : access === 'write' || access === 'run' ? 'workspace-write' : 'read-only';
  // The person's own Codex settings can send it to another model or a server of their own. Here it has to be ChatGPT, on the plan.
  const args = (own) => ['exec', '--json', ...(resume ? [] : ['--ephemeral']), '--skip-git-repo-check', ...(own ? ['--ignore-user-config'] : []), '-s', sandbox, ...(access === 'run' ? ['-c', 'sandbox_workspace_write.network_access=true'] : []), ...(model ? ['-m', model] : []), ...(level ? ['-c', `model_reasoning_effort="${level}"`] : []),
    // Nobody can answer Codex's questions here, so it stays inside its box instead of asking to leave it.
    ...(resume ? ['-c', 'approval_policy=never', 'resume', resume] : []), '-'];
  let text = '', part = -1, usage, failed, offline = null;
  const stop = new AbortController();
  const onLine = (line) => {
    const d = parseLine(line);
    const item = d?.item;
    if (d?.type === 'error' && /reconnecting|waiting for network/i.test(d.message || '')) { onActivity('Looking for a connection'); offline ??= setTimeout(() => stop.abort(), OFFLINE_LIMIT); failed = d.message; return; }
    if (item?.type === 'error') return; // notes about settings and transport
    if (d && d.type !== 'error') { clearTimeout(offline); offline = null; }
    if (item || d?.type === 'turn.started') onRead();
    if (d?.type === 'item.completed' && item?.type === 'agent_message') { text = item.text || ''; if (text.trim()) onText(text, ++part); }
    else if (d?.type === 'item.started' && item?.type === 'command_execution') onActivity(sandbox === 'read-only' || !item.command ? 'Reading files' : `Running ${clip(inner(item.command))}`);
    else if (d?.type === 'item.completed' && item?.type === 'file_change') onActivity(`Editing ${(item.changes || []).map((c) => base(c.path)).join(', ')}`);
    else if (d?.type === 'item.started' && item?.type === 'web_search') onActivity('Searching the web');
    else if (d?.type === 'turn.completed') usage = d.usage;
    else if (d?.type === 'turn.failed') failed = d.error?.message;
    else if (d?.type === 'error') failed = d.message;
  };
  const opts = { cwd, input: prompt, timeout: resume ? LONG_TURN : limitOf(access), signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, onLine };
  let r;
  try {
    for (let own = true, back = false; ;) {
      r = await run(bin, args(own), opts);
      if (usage) break;
      if (own && /unexpected argument.*ignore-user-config/is.test(r.stderr)) own = false;
      else if (resume && !back && /is archived/i.test(r.stderr)) { back = true; await run(bin, ['unarchive', resume], { signal, timeout: 30_000 }); }
      else break;
    }
  } catch (e) {
    if (stop.signal.aborted && !signal?.aborted) throw new Error('ChatGPT can’t be reached right now. Check your internet connection, then try again.');
    throw e;
  } finally { clearTimeout(offline); }
  if (!usage || !text) throw new Error((failed || lastLine(r.stderr) || `Codex stopped without an answer (code ${r.code})`).slice(0, 400));
  return { text, usage: { input: (usage.input_tokens || 0) - (usage.cached_input_tokens || 0), cached: usage.cached_input_tokens || 0, output: usage.output_tokens || 0 } };
}

/** Session-only settings. In default mode anything that needs approval is refused, because nobody is there to approve it. If you allow everything, only your own Antigravity rules are left. */
function agySettings(access) {
  const file = path.join(DATA_DIR, `agy-${access}.json`);
  const edits = ['write', 'run', 'all'].includes(access);
  const permissions = access === 'all' ? {} : access === 'run' ? { allow: ['command(*)'] } : { deny: edits ? ['command(*)'] : ['command(*)', 'write_file(*)'] };
  fs.writeFileSync(file, JSON.stringify({ agentMode: edits ? 'accept-edits' : '', permissions }));
  return file;
}

async function gemini(bin, { prompt, cwd, access, model, resume, signal, onRead, onText, onActivity }) {
  const args = [...(resume ? ['--conversation', resume] : []), '--input-format', 'stream-json', '--output-format', 'stream-json', '--settings', agySettings(access), '--disable-slash-commands', ...(['write', 'run', 'all'].includes(access) ? ['--mode', 'accept-edits'] : []), ...(access === 'run' ? ['--sandbox'] : []), ...(access === 'all' ? ['--dangerously-skip-permissions'] : []), ...(model ? ['--model', model] : [])];
  // A chat this app starts for itself stays out of the chat list. One of yours that goes on here has to stay in it.
  const own = (id) => { if (!resume) rememberOwn(id); };
  let text = '', step, part = -1, fresh = true, result;
  const used = { input: 0, cached: 0, output: 0 };
  const r = await run(bin, args, {
    cwd, timeout: resume ? LONG_TURN : limitOf(access), signal,
    input: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`,
    onLine: (line) => {
      const d = parseLine(line);
      const s = d?.step_update;
      if (d?.conversation_id) own(d.conversation_id);
      if (s) onRead();
      // Added up step by step: the total at the end counts the whole conversation again when it is continued.
      if (s?.usage && s.state === 'DONE') { used.input += s.usage.input_tokens || 0; used.cached += s.usage.cache_read_tokens || 0; used.output += s.usage.output_tokens || 0; }
      if (s?.step_type === 'agent_response' && s.text_delta) {
        if (s.step_index !== step) { step = s.step_index; text = ''; fresh = true; }
        text += s.text_delta;
        if (fresh && text.trim()) { part++; fresh = false; }
        onText(text, Math.max(0, part));
      } else if (s?.step_type === 'tool' && s.state === 'ACTIVE') onActivity(stepWords(s.tool_name));
      else if (d?.event === 'result') { result = d.result; own(result?.conversation_id); }
    },
  });
  if (!result) throw new Error(lastLine(r.stderr) || lastLine(r.stdout) || `Antigravity stopped without an answer (code ${r.code})`);
  if (result.status !== 'SUCCESS') throw new Error(String(result.error || `Antigravity ended with status ${result.status}`).slice(0, 400));
  const u = result.usage || {};
  return { text: (result.response || text).trim(), usage: used.input || used.output ? used : { input: u.input_tokens || 0, cached: u.cache_read_tokens || 0, output: u.output_tokens || 0 } };
}

const RUN = { claude, chatgpt, gemini };

export async function askAgent(id, opts) {
  const bin = providerBin(id);
  if (!bin) throw new Error(`${PROVIDERS[id].tool} isn’t installed on this computer. See Settings.`);
  if (opts.resume && !/^[\w-]+$/.test(opts.resume)) throw new Error('This chat has a number the app can’t use.');
  const { model = '', level = '' } = opts;
  if (model && !MODEL_NAME.test(model)) throw new Error('That model name has characters that aren’t allowed.');
  if (level && !/^[a-z]+$/.test(level)) throw new Error('That level doesn’t exist.');
  const access = opts.cwd ? opts.access || 'read' : 'none';
  return RUN[id](bin, { onRead() {}, onText() {}, onActivity() {}, onAsk: () => false, ...opts, model, level, access, cwd: opts.cwd || SCRATCH_DIR });
}
