// Runs one turn of Claude, ChatGPT, Gemini, Grok or Muse through its own command-line tool, on the user's plan.
// access: 'none' (just talk), 'read' (may read the project folder), 'write' (may also edit files in it), 'run' (and run commands there),
// 'all' (anything on this computer, and nobody asks first).
// resume: goes on with one of the tool's own chats and saves it there. Without it, nothing is saved.
// model, level: which model, and how much it thinks. Left out, the tool decides. See web/js/pick.js.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CliError, lastLine, parseLine, providerBin, run } from './cli.mjs';
import { DATA_DIR, MEMBERS, SCRATCH_DIR } from './config.mjs';
import { askDuet } from './duet.mjs';
import { claudeWindows, museWindows, recordLimits } from './limit-store.mjs';
import { rememberOwn } from './sources/antigravity.mjs';
import { notOwn, own as ownGrok, ownSessions } from './sources/grok.mjs';

const TURN_LIMIT = 15 * 60_000;
export const MODEL_NAME = /^[\w][\w.:\-[\]() ]{0,80}$/;
/** The tools' own words when they don't take the model you picked. 'old': a newer version of the tool would. */
export function refusedModel(text) {
  if (/does not support this model; version|model requires a newer version/i.test(text)) return 'old';
  return /issue with the selected model|Claude \w+ is not available with the Claude|model is not supported when using Codex|model [`'"][^`'"]+[`'"] does not exist|invalid model selection|requested model is not available|unknown model id/i.test(text) ? 'no' : null;
}

const LONG_TURN = 2 * 60 * 60_000; // work in a chat of your own can take a while, and you can stop it
/** A reply in a group is short, unless the AI does the whole work in it. */
const limitOf = (access) => (access === 'all' ? LONG_TURN : TURN_LIMIT);
const clip = (s, n = 60) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };

const FILE_NAMES = { Read: 'Reading', Grep: 'Searching', Glob: 'Looking for', Edit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing' };
/** What Antigravity, Grok or Muse is doing, from the name of its tool. */
const STEPS = [[/todo|plan/, 'Making a plan'], [/web|url|browser/, 'Looking on the web'], [/^(read|view|list|glob)/, 'Reading files'], [/write|edit|replace/, 'Editing files'], [/search|grep|find/, 'Searching files'], [/command|bash|monitor/, 'Running a command']];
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

/**
 * Grok's own list of tools is no lock: a single name it doesn't know opens all of them again. So what isn't allowed is refused by rule as well.
 * Its closed box, this folder only, is chosen when a chat starts and stays that way, and chats of your own have none. In those, files outside the folder
 * are refused by rule, and commands don't run at all.
 */
export function grokLimits(access, cwd, resume) {
  if (access === 'all') return ['--always-approve'];
  const never = (names) => names.flatMap((n) => ['--deny', n]);
  if (access === 'run' && !resume) return ['--always-approve', '--sandbox', 'workspace', '--disallowed-tools', 'search_tool,use_tool', ...never(['MCPTool'])];
  const edits = access === 'write' || access === 'run';
  const how = !edits ? ['--always-approve'] : resume ? ['--permission-mode', 'dontAsk', '--allow', `Edit(${cwd}/**)`, '--allow', `Write(${cwd}/**)`] : ['--always-approve', '--sandbox', 'workspace'];
  return [...how, '--tools', access === 'none' ? 'todo_write' : `read_file,grep,list_dir${edits ? ',search_replace,write' : ''}`, '--disallowed-tools', 'search_tool,use_tool,Agent',
    ...never(['MCPTool', 'Bash', ...(edits ? [] : ['Edit', 'Write']), ...(access === 'none' ? ['Read', 'Grep', 'WebFetch'] : [])])];
}
/** Extras that Grok asks a model for on its own around every turn: a recap, a title, suggestions for the next question. They'd come out of the plan as well. */
const NO_EXTRAS = { GROK_SESSION_RECAP: '0', GROK_TURN_SUMMARY: '0', GROK_TITLE_REFRESH: '0', GROK_PROMPT_SUGGESTIONS: '0', GROK_DISABLE_AUTOUPDATER: '1' };
/** What it does, and with what: “Reading notes.md”. */
function grokStep({ toolName, title, rawInput }) {
  const i = rawInput && typeof rawInput === 'object' ? rawInput : {}, words = stepWords(toolName || title), file = base(i.target_file || i.file_path || i.path);
  if (words === 'Running a command' && i.command) return `Running ${clip(i.command)}`;
  if (words === 'Searching files' && i.pattern) return `Searching ${clip(i.pattern, 40)}`;
  return file && /^(Reading|Editing) files$/.test(words) ? `${words.split(' ')[0]} ${file}` : words;
}
const ASKED = path.join(DATA_DIR, 'asked');
const asking = new Set(); // sessions of questions that are being answered right now
/** Grok and Muse take a question from a file, not from what a program hands them. Only you can read this one, and it's gone after the turn. */
async function inFile(prompt, work) {
  const file = path.join(ASKED, `${randomUUID()}.txt`);
  fs.mkdirSync(ASKED, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, prompt, { mode: 0o600 });
  try { return await work(file); } finally { fs.rmSync(file, { force: true }); }
}
/** Grok saves everything. What this app asks for itself doesn't belong among your chats, so it's deleted afterwards, also what a crash left behind. */
async function tidy(bin) {
  for (const id of ownSessions().filter((x) => !asking.has(x))) {
    const r = await run(bin, ['sessions', 'delete', id], { cwd: SCRATCH_DIR, timeout: 10_000 }).catch(() => null);
    if (r && (r.code === 0 || /not found|no session/i.test(`${r.stdout}${r.stderr}`))) notOwn(id);
  }
}

async function grok(bin, { prompt, cwd, access, model, level, resume, signal, onRead, onText, onActivity }) {
  const chat = resume || randomUUID();
  const args = (file) => ['--prompt-file', file, '--output-format', 'streaming-json', '--no-auto-update', '--cwd', cwd, ...grokLimits(access, cwd, resume), ...(resume ? ['-r', resume] : ['-s', chat]), ...(model ? ['-m', model] : []), ...(level ? ['--effort', level] : [])];
  let text = '', part = -1, next = true, end, failed, refused = false;
  const onLine = (line) => {
    const d = parseLine(line);
    if (d?.type === 'error') { failed = d.message; return; }
    if (/^(text|thought|tool_call)$/.test(d?.type)) onRead();
    if (d?.type === 'text') {
      if (next && !String(d.data).trim()) return;
      if (next) { next = false; text = ''; part++; }
      text += d.data;
      onText(text, part);
    } else if (d?.type === 'tool_call') { next = true; onActivity(grokStep(d)); }
    else if (d?.type === 'tool_call_update') { if (d.status === 'failed') refused = true; }
    else if (d?.type === 'usage') next = true;
    else if (d?.type === 'end') end = d;
  };
  if (!resume) { asking.add(chat); ownGrok(chat); }
  let r;
  try {
    r = await inFile(prompt, async (file) => {
      const go = () => run(bin, args(file), { cwd, env: NO_EXTRAS, timeout: resume ? LONG_TURN : limitOf(access), signal, onLine }), first = await go();
      // Two Groks that close their boxes at the same moment can get in each other's way. The one that gave up hasn't done anything yet.
      if (end || failed || !/refusing to start/i.test(first.stderr)) return first;
      await new Promise((done) => setTimeout(done, 400));
      return go();
    });
  } finally { if (!resume) { asking.delete(chat); await tidy(bin); } }
  if (!end) throw new Error(grokError(failed || lastLine(r.stderr) || `Grok Build stopped without an answer (code ${r.code})`));
  const cut = { cancelled: refused ? 'Grok stopped here, because the next step isn’t allowed in this chat.' : 'Grok stopped here.', max_tokens: 'The answer got too long, so it ends here.', max_turn_requests: 'Grok stopped here after many steps.' }[end.stopReason];
  if (end.stopReason === 'cancelled' && signal?.aborted) throw new CliError('Stopped', { code: 'stopped' });
  if (!text.trim()) throw new Error(cut || (end.stopReason === 'refusal' ? 'Grok didn’t want to answer this.' : 'Grok ended without an answer.'));
  const u = end.usage || {};
  return { text: text.trim(), note: cut, cut: !!cut, usage: { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 } };
}
/** Grok packs in what its service says: “Internal error: { "message": "API error (status 402 Payment Required): …", "http_status": 402 }”. Its first line says what's wrong, what follows are ways out for its own window. */
export function grokError(said) {
  const inner = /"message":\s*("(?:[^"\\]|\\.)*")/.exec(said)?.[1], [, status, s] = /^(?:error: )?(?:API error \(status (\d+)[^)]*\): )?(?:[a-z]+(?:[-:][a-z]+)+: )?(.*)/i.exec(inner ? JSON.parse(inner) : said);
  if (/^Not signed in/i.test(s)) return 'Grok Build isn’t signed in. Settings shows how.';
  return `${status === '402' && !/credit|limit/i.test(s) ? 'You’re out of credits. ' : ''}${s}`.slice(0, 400);
}

/**
 * What's switched off here doesn't exist for Muse: it can't change files unless it may, and it runs commands and uses the web only if you allow everything.
 * Muse can read files all over this computer, so it gets no way to send something away.
 */
export const museLimits = (access) => (access === 'all' ? ['--yolo'] : ['--approval-mode', 'never', '--approval-judge', 'off', '--disable-web-tools', '--disable-shell', ...(access === 'write' ? [] : ['--disable-write'])]);
/** Nothing is saved, Meta doesn't train on it and gets no notes about it, and no helper asks a model for more on its own. */
const MUSE = ['--no-session-log', '--contributor-mode', 'off'], MUSE_TURN = [...MUSE, '-c', 'telemetry.enabled=false', '--disable-reminders', '--disable-request-user-input', '--no-foreign-personal-context'];
/** What Meta says about your Muse plan, without asking a model: { out } if nobody is signed in, { none } without a plan, or { error } if it doesn't say. */
export async function musePlan(bin) {
  const r = await run(bin, ['usage', '--json'], { cwd: SCRATCH_DIR, timeout: 30_000 }), said = lastLine(r.stderr) || lastLine(r.stdout);
  if (r.code !== 0) return NO_PLAN.test(said) ? { none: true } : NO_MUSE.test(said) ? { out: true } : { error: museError(said || 'Muse Code couldn’t report your limits.') };
  let d; try { d = JSON.parse(r.stdout); } catch { /* then it didn't say */ }
  const windows = museWindows(d);
  if (windows.length) recordLimits('muse', windows, 'Muse Code', Date.now(), { replace: true });
  return windows.length ? { tier: d.tier ?? d.allowance?.tier } : { tier: d?.tier, error: 'Muse says how much is left once it has answered something.' };
}
const NO_MUSE = /not logged in|muse login|missing meta credentials|log ?in again|login is no longer valid|API key .*was rejected|authentication failed|(?:API error|status) 401\b|unauthorized/i, NO_PLAN = /no active subscription|subscribe at |payment method|(?:API error|status) 402\b/i;

async function muse(bin, { prompt, cwd, access, model, level, signal, onRead, onText, onActivity }) {
  const args = (file) => ['exec', '--json', '--prompt-file', file, ...MUSE_TURN, ...museLimits(access), ...(model ? ['--model', model] : []), ...(level ? ['--reasoning-effort', level] : [])];
  let text = '', part = -1, next = true, end, models = [], late = null;
  const stop = new AbortController(), back = () => { clearTimeout(late); late = null; };
  const onLine = (line) => {
    const d = parseLine(line), p = d?.payload, e = p?.event, what = String(e?.task_kind || '');
    if (d?.payload_type === 'run.output.delta') {
      back(); onRead();
      if (next && !String(p.text).trim()) return;
      if (next) { next = false; text = ''; part++; }
      text += p.text;
      onText(text, part);
    } else if (/^model\./.test(what)) next = true; // what it writes from here on is a new message
    else if (/^tool\./.test(what)) { back(); onRead(); onActivity(stepWords(what.slice(5))); }
    // By itself it would keep trying for many minutes.
    else if (e?.details?.phase === 'retry_scheduled') { onActivity('Muse is busy, so it’s trying again'); late ??= setTimeout(() => stop.abort(), OFFLINE_LIMIT); }
    else if (d?.payload_type === 'run.usage') { models = p.models || []; const w = museWindows(p); if (w.length) recordLimits('muse', w, 'Muse Code'); }
    else if (/^run\.terminal\./.test(d?.payload_type)) end = p;
  };
  let r;
  try { r = await inFile(prompt, (file) => run(bin, args(file), { cwd, timeout: limitOf(access), signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, onLine })); }
  catch (e) { if (stop.signal.aborted && !signal?.aborted) throw new Error('Muse can’t be reached right now. Try again in a few minutes.'); throw e; }
  finally { back(); }
  if (end?.terminal !== 'completed') {
    const said = String(end?.reason || lastLine(r.stderr) || `Muse Code stopped without an answer (code ${r.code})`);
    throw new Error(museError(said));
  }
  const answer = String(end.text || text).trim(), sum = (k) => models.reduce((n, m) => n + (m[k] || 0), 0);
  if (!answer) throw new Error('Muse ended without an answer.');
  return { text: answer, usage: { input: Math.max(0, sum('input_tokens') - sum('cached_tokens')), cached: sum('cached_tokens'), output: sum('output_tokens') } };
}
export const NEEDS_PLAN = 'Muse Code needs a plan of its own from Meta, and there’s none on this account. Settings shows how.';
/** “API error 429: You have used all of your allowance. (rate_limit_error)” */
export function museError(said) {
  if (NO_PLAN.test(said)) return NEEDS_PLAN;
  if (NO_MUSE.test(said)) return 'Muse Code isn’t signed in. Settings shows how.';
  const [, status, s] = /^(?:error: |muse(?: \w+)?: )?(?:API error (\d+)(?: type=\w+)?: )?([\s\S]*?)(?: \(\w+_error\))?$/i.exec(said);
  return `${status === '429' && !/limit|allowance/i.test(s) ? 'Muse’s limit is used up for now. ' : ''}${s}`.slice(0, 400);
}
/** What a crash left behind. */
fs.rmSync(ASKED, { recursive: true, force: true });

const RUN = { claude, chatgpt, gemini, grok, muse, duet: (_, opts) => askDuet(opts) };

export async function askAgent(id, opts) {
  const bin = providerBin(id);
  if (!bin) throw new Error(`${MEMBERS[id].tool} isn’t installed on this computer. See Settings.`);
  if (opts.resume && !/^[\w-]+$/.test(opts.resume)) throw new Error('This chat has a number the app can’t use.');
  const { model = '', level = '' } = opts;
  if (model && !MODEL_NAME.test(model)) throw new Error('That model name has characters that aren’t allowed.');
  if (level && !/^[a-z]+$/.test(level)) throw new Error('That level doesn’t exist.');
  const access = opts.cwd ? opts.access || 'read' : 'none';
  return RUN[id](bin, { onRead() {}, onText() {}, onActivity() {}, onAsk: () => false, ...opts, model, level, access, cwd: opts.cwd || SCRATCH_DIR });
}
