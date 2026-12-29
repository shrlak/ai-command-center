// The stand-ins going on with a saved chat: they write into the sample session files the way the real tools do.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { BY_ITSELF, CHATGPT, GEMINI, GROK, claudeName } from './models.mjs';
import { NAME, answer, broken, edit, outOf, print, put, readAll, record, refused, signedOut, versionOf, wait, works } from './script.mjs';

const speak = async (text, onPiece) => { await wait(900); for (const piece of text.match(/\s*\S+/g) || []) { onPiece(piece); await wait(26); } };
const iso = () => new Date().toISOString();
/** What an option was set to, or nothing. */
const given = (args, name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
// A line that's being written right now isn't there yet.
const linesOf = (file) => fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l));
const add = (file, ...list) => fs.appendFileSync(file, list.map((o) => `${JSON.stringify(o)}\n`).join(''));
function find(dir, match) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const p = path.join(dir, e.name), hit = e.isDirectory() ? find(p, match) : match(e.name) && p;
    if (hit) return hit;
  }
  return null;
}

/** What the sample AIs do when a coding chat goes on: say something, change a file, run a command, say what came of it. */
const WORK = {
  'claude csv-tools': { first: 'I’ll return an empty table, so the code that calls the importer doesn’t need a special case.', file: 'importer.py', run: 'python -m pytest', why: 'Run all 14 tests',
    text: "import csv\n\n\ndef read(path):\n    with open(path, newline='') as f:\n        return list(csv.DictReader(f))  # empty for a file with only a header row\n",
    ran: 'Done. A file with only a header row now gives an empty table, and all 14 tests pass.', not: 'Done. A file with only a header row now gives an empty table. I haven’t run the tests. You can do that with `python -m pytest`.', read: 'I can only read in this chat, so nothing has changed yet. The fix is one line in `importer.py`: return an empty list when there are no rows.' },
  'claude robotics-site': { first: 'I’ll commit it with the test.', file: 'menu.test.js', run: 'git commit -am "Keep the menu open on the tap that opens it"', why: 'Save the change', text: '// The tap that opens the menu must not close it.\n',
    ran: 'Committed. Nothing is pushed yet.', not: 'The files are ready, but I can’t commit in this chat. Allow commands below the message box, or commit it yourself.', read: 'I can only read in this chat, so I haven’t committed anything.' },
  'chatgpt sensor-logger': { first: 'I’ll keep them in a folder on the card and send them once the Wi-Fi is back.', file: 'src/upload.c', run: 'make test', why: '', text: '// Failed uploads wait in /pending on the SD card.\n',
    ran: 'Done. Failed uploads now wait in `/pending` on the SD card, and the oldest one goes out first. The tests pass.\n\nShould I add this to pull request 14?', not: '', read: 'I can only read in this chat, so nothing has changed yet. I’d add a `/pending` folder on the card and send the oldest file first.' },
  'gemini robotics-site': { first: 'Thanks, that’s all I need.', file: 'photos.html', run: '', why: '', text: '<!doctype html><title>Photos</title>\n', ran: '', not: 'All 6 captions are in. Each photo also has a short description for screen readers.', read: 'I can only read in this chat. The captions go into `photos.html`, one under each photo.' },
  'grok csv-tools': { first: 'I’ll measure it, so we know instead of guessing.', file: 'bench.py', run: 'python bench.py', why: '', text: 'import time\nfrom importer import read\n\nstart = time.perf_counter()\nread("big.csv")\nprint(f"{time.perf_counter() - start:.1f} s")\n',
    ran: 'With 5 million rows it takes 19 seconds and stays under 90 MB of memory. So it grows with the file, but the memory doesn’t.', not: 'The measurement is in `bench.py`. I can’t run it in this chat. You can, with `python bench.py`.', read: 'I can only read in this chat, so I haven’t measured anything. From the code, the time grows with the number of rows and the memory stays the same.' },
};
function plan(id, access) {
  const w = WORK[`${id} ${path.basename(process.cwd())}`];
  if (!w) return [{ say: `This is the sample version, so I’m not connected to ${NAME[id]}. Once you start the app normally and sign in, my real answer appears here.` }];
  if (access === 'read') return [{ say: w.read }];
  // Codex runs commands in its own closed box, so it can always test its changes.
  const run = w.run && (access === 'run' || id === 'chatgpt');
  return [{ say: w.first }, { file: w.file, text: w.text }, ...(run ? [{ run: w.run, why: w.why }, { say: w.ran, no: w.not }] : [{ say: w.not }])];
}
const save = (s) => { fs.mkdirSync(path.dirname(s.file) || '.', { recursive: true }); fs.writeFileSync(s.file, s.text); };

export async function claude(args) {
  const sid = args[args.indexOf('--resume') + 1], file = find(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'), (n) => n === `${sid}.jsonl`);
  const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const hear = async () => { const { value, done } = await input.next(); return done ? null : JSON.parse(value); };
  const prompt = (await hear()).message.content;
  await record('claude', args, prompt);
  if (!file) { const m = `No conversation found with session ID: ${sid}`; process.stderr.write(`${m}\n`); print({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [m] }); process.exit(1); }
  // It keeps the model of the chat, but not how much it thought.
  const model = given(args, '--model') ? claudeName(given(args, '--model')) : linesOf(file).findLast((l) => l.type === 'assistant' && l.message.model !== '<synthetic>')?.message.model || claudeName('opus'), effort = given(args, '--effort') || BY_ITSELF[model];
  const line = (type, message, more) => add(file, { sessionId: sid, cwd: process.cwd(), gitBranch: 'main', timestamp: iso(), uuid: randomUUID(), type, message, ...(type === 'assistant' && { effort }), ...more });
  const usage = { input_tokens: 9000, cache_read_input_tokens: 90000, cache_creation_input_tokens: 0, output_tokens: 600 };
  line('user', { role: 'user', content: prompt });
  print({ type: 'system', subtype: 'init', session_id: sid });
  if (refused('claude', args)) { print({ type: 'result', subtype: 'success', is_error: true, result: refused('claude', args) }); process.exit(1); }
  if (broken('claude')) {
    await wait(700);
    const text = outOf('claude');
    line('assistant', { id: randomUUID(), role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text }] }, { isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached' });
    print({ type: 'result', is_error: true, result: text }); process.exit(1);
  }
  const tools = args[args.indexOf('--tools') + 1], steps = plan('claude', /Bash/.test(tools) ? 'run' : /Edit/.test(tools) ? 'write' : 'read');
  const mid = randomUUID(), event = (e) => print({ type: 'stream_event', event: e });
  let yes = true, said = '';
  const use = async (name, given) => { const block = { type: 'tool_use', id: randomUUID(), name, input: given }; line('assistant', { id: mid, role: 'assistant', model, stop_reason: 'tool_use', content: [block], usage }); print({ type: 'assistant', message: { content: [block] } }); await wait(1400); return block.id; };
  const result = (id, content, more) => line('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, more);
  for (const [i, s] of steps.entries()) {
    if (s.say !== undefined) {
      said = yes ? s.say : s.no;
      event({ type: 'message_start' }); event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      await speak(said, (t) => event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }));
      line('assistant', { id: mid, role: 'assistant', model, stop_reason: i === steps.length - 1 ? 'end_turn' : 'tool_use', content: [{ type: 'text', text: said }], usage });
    } else if (s.file) { const filePath = path.resolve(s.file), was = fs.existsSync(s.file) ? fs.readFileSync(s.file, 'utf8') : '', id = await use('Edit', { file_path: filePath, old_string: was, new_string: s.text }); save(s); result(id, 'ok', { toolUseResult: { filePath, oldString: was, newString: s.text, originalFile: was || null, structuredPatch: [] } }); }
    else {
      const given = { command: s.run, description: s.why }, id = await use('Bash', given);
      let a = null;
      if (!args.includes('bypassPermissions')) {
        print({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: given, description: s.why, tool_use_id: id } });
        a = await hear();
        if (!a) process.exit(1);
        yes = a.response.response.behavior === 'allow';
      }
      if (yes) await wait(1500);
      result(id, yes ? '14 passed' : a.response.response.message);
    }
  }
  print({ type: 'result', subtype: 'success', is_error: false, result: said, session_id: sid, usage });
  await hear(); // the real tool also waits until its input ends
  process.exit(0);
}

export const codexFile = (id, dir = 'sessions') => find(path.join(process.env.CODEX_HOME, dir), (n) => n.endsWith(`${id}.jsonl`));
export function unarchive(id) {
  const from = codexFile(id, 'archived_sessions');
  if (!from) { process.stderr.write('Error: failed to unarchive session\n'); process.exit(1); }
  const to = path.join(process.env.CODEX_HOME, 'sessions', '2026', '01', '01', path.basename(from));
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to);
  print(`Unarchived session ${id}.`);
}
export async function codex(args) {
  const sid = args[args.indexOf('resume') + 1], prompt = await readAll();
  await record('chatgpt', args, prompt);
  if (codexFile(sid, 'archived_sessions')) { process.stderr.write(`Error: thread/resume: thread/resume failed: session ${sid} is archived. Run \`codex unarchive ${sid}\` to unarchive it first. (code -32600)\n`); process.exit(1); }
  const file = codexFile(sid);
  if (!file) { process.stderr.write(`Error: thread/resume: thread/resume failed: no rollout found for thread id ${sid} (code -32600)\n`); process.exit(1); }
  const line = (type, payload) => add(file, { timestamp: iso(), type, payload });
  // It keeps the model and the level of the chat. A level alone brings back the usual model.
  const was = linesOf(file).findLast((l) => l.type === 'turn_context')?.payload || {}, level = args.map((a) => a.match(/^model_reasoning_effort="(\w+)"$/)?.[1]).find(Boolean), usual = CHATGPT[0].id;
  const model = given(args, '-m') || (level ? usual : was.model || usual), effort = level || (given(args, '-m') ? undefined : was.effort);
  print({ type: 'thread.started', thread_id: sid }); print({ type: 'turn.started' });
  line('turn_context', { cwd: process.cwd(), model, effort });
  if (!CHATGPT.some((m) => m.id === model) || refused('chatgpt', args)) { print({ type: 'turn.failed', error: { message: refused('chatgpt', args) || `{"detail":"The '${model}' model is not supported when using Codex with a ChatGPT account."}` } }); process.exit(1); }
  line('event_msg', { type: 'task_started' }); line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] });
  if (broken('chatgpt')) { await wait(700); const message = outOf('chatgpt'); line('event_msg', { type: 'task_complete', last_agent_message: null, error: { message, codex_error_info: 'usage_limit_exceeded' } }); print({ type: 'turn.failed', error: { message } }); process.exit(1); }
  const access = args.includes('read-only') ? 'read' : args.includes('danger-full-access') || args.includes('sandbox_workspace_write.network_access=true') ? 'run' : 'write';
  for (const s of plan('chatgpt', access)) {
    if (s.say !== undefined) {
      await wait(1200 + s.say.length * 8);
      line('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: s.say }] });
      line('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 9000, cached_input_tokens: 8000, output_tokens: 300 } } });
      print({ type: 'item.completed', item: { type: 'agent_message', text: s.say } });
    } else if (s.file) { await wait(900); save(s); print({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: path.resolve(s.file), kind: 'update' }] } }); await wait(1200); }
    else { print({ type: 'item.started', item: { type: 'command_execution', command: `/bin/zsh -lc '${s.run}'` } }); await wait(1600); }
  }
  line('event_msg', { type: 'task_complete' });
  // The real tool reports the whole chat here, not this turn.
  print({ type: 'turn.completed', usage: { input_tokens: 990000, cached_input_tokens: 800000, output_tokens: 90000 } });
}

export async function agy(args, prompt) {
  const id = args[args.indexOf('--conversation') + 1], file = path.join(process.env.ACC_AGY_DIR, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  await record('gemini', args, prompt);
  const say = (status, more) => print({ event: 'result', result: { conversation_id: id, status, ...more } });
  if (!fs.existsSync(file)) { say('ERROR', { error: `conversation ${id} not found` }); process.exit(1); }
  const db = new DatabaseSync(path.join(process.env.ACC_AGY_DIR, 'conversation_summaries.db'));
  db.exec('PRAGMA busy_timeout = 2000');
  const mark = (busy) => db.prepare('UPDATE conversation_summaries SET last_modified_time = ?, not_fully_idle = ? WHERE conversation_id = ?').run(iso(), busy, id);
  // Tool steps take a number without a line here, so count on from the last number, not from the lines.
  let step = (JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).step_index ?? -1) + 1;
  const model = given(args, '--model') || GEMINI.split('\t')[0];
  const write = (type, content) => add(file, { step_index: step++, type, content, created_at: iso(), ...(type === 'PLANNER_RESPONSE' && { model }) });
  const update = (more) => print({ event: 'step_update', step_update: { conversation_id: id, step_index: step, ...more } });
  print({ event: 'init', conversation_id: id, init: { cwd: process.cwd() } });
  if (refused('gemini', args)) { say('ERROR', { error: refused('gemini', args) }); process.exit(1); }
  update({ state: 'DONE', step_type: 'user_input' }); write('USER_INPUT', `<USER_REQUEST>${prompt}</USER_REQUEST>`); mark(1);
  if (broken('gemini')) { await wait(700); mark(0); say('ERROR', { error: outOf('gemini') }); process.exit(1); }
  const usage = { input_tokens: 700, cache_read_tokens: 5000, output_tokens: 90 };
  let said = '';
  for (const s of plan('gemini', args.includes('--sandbox') || args.includes('--dangerously-skip-permissions') ? 'run' : args.includes('accept-edits') ? 'write' : 'read')) {
    if (s.say !== undefined) { said = s.say; await speak(said, (t) => update({ state: 'ACTIVE', step_type: 'agent_response', text_delta: t })); update({ state: 'DONE', step_type: 'agent_response', text_delta: '\n', usage }); write('PLANNER_RESPONSE', `${said}\n`); }
    else { update({ state: 'ACTIVE', step_type: 'tool', tool_name: s.file ? 'edit_file' : 'run_command' }); await wait(1500); if (s.file) save(s); update({ state: 'DONE', step_type: 'tool', tool_name: 'edit_file' }); step++; }
  }
  mark(0); db.close();
  say('SUCCESS', { response: `${said}\n`, usage: { input_tokens: 9900, cache_read_tokens: 50000, output_tokens: 900 } });
}

// ---- Grok Build ----
const grokChats = () => path.join(process.env.GROK_HOME, 'sessions');
const grokChat = (id) => (fs.existsSync(grokChats()) ? fs.readdirSync(grokChats()) : []).map((d) => path.join(grokChats(), d, id)).find((d) => fs.existsSync(path.join(d, 'summary.json')));
/** One line of its file, the way Grok writes it. */
const grokLine = (sid, update, more = {}, at = Date.now()) => ({ timestamp: Math.floor(at / 1000), method: /^(turn_completed|rewind_marker|retry_state)$/.test(update.sessionUpdate) ? '_x.ai/session/update' : 'session/update', params: { sessionId: sid, update, _meta: { agentTimestampMs: at, ...more } } });
export const grokUser = (sid, text, promptIndex, modelId, at) => grokLine(sid, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text }, _meta: { modelId, promptIndex } }, {}, at);
export const grokText = (sid, text, at) => grokLine(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, {}, at);
export const grokEnd = (sid, model, n = {}, at = Date.now(), more = { stop_reason: 'end_turn' }) => { const usage = { inputTokens: 9000, cachedReadTokens: 7000, outputTokens: 600, reasoningTokens: 200, ...n }; return grokLine(sid, { sessionUpdate: 'turn_completed', prompt_id: randomUUID(), ...more, usage: { ...usage, modelUsage: { [model]: usage } } }, {}, at); };
export const grokSummary = (sid, cwd, title, model, start, end = Date.now(), more = {}) => ({ info: { id: sid, cwd }, session_summary: title, generated_title: title, created_at: new Date(start).toISOString(), updated_at: new Date(end).toISOString(), last_active_at: new Date(end).toISOString(), num_messages: 2, current_model_id: model, ...more });
// From version 2 on it keeps a chat somewhere else, and only its service tells what's in there. The stand-in's own two files stand for its database.
const newGrok = () => versionOf('grok', '1.0.116').startsWith('2.');
const hostChats = () => path.join(process.env.GROK_HOME, 'agent-host', 'sessions'), hostChat = (id) => path.join(hostChats(), id), STORE = 'store.jsonl', ABOUT = 'store.json';
const parse = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), here = (id) => fs.existsSync(path.join(hostChat(id), ABOUT));
const eventId = (l, n) => `${l.params.sessionId}-h${createHash('sha1').update(`${n}${JSON.stringify(l.params.update)}`).digest('hex').slice(0, 16)}`;
/** What it answers to other apps. */
export const grokService = {
  '_x.ai/session/list': ({ limit = 50 }) => ({ result: { sessions: (fs.existsSync(hostChats()) ? fs.readdirSync(hostChats()) : []).filter(here).map((id) => ({ id, ...parse(path.join(hostChat(id), ABOUT)) })).filter((c) => !c.hidden).sort((x, y) => y.updated - x.updated).slice(0, limit)
    .map((c) => ({ sessionId: c.id, title: c.title || '(untitled)', cwd: c.cwd, modelId: c.model, sessionKind: 'headless', source: c.source || 'agent-host', createdAt: new Date(c.created).toISOString(), lastActiveAt: new Date(c.updated).toISOString() })) } }),
  '_x.ai/session/updates': ({ sessionId, cwd, offset = 0, limit = Infinity }) => {
    if (!cwd) return null;
    // What's being written right now isn't played back yet. The steps of a turn that you took back aren't, either.
    const all = (here(sessionId) ? linesOf(path.join(hostChat(sessionId), STORE)) : []).filter((l) => l.params.update.sessionUpdate !== 'turn_completed').map((l, n) => ({ ...l, params: { ...l.params, _meta: { ...l.params._meta, eventId: eventId(l, n) } } }));
    return { updates: all.slice(offset, offset + limit), totalCount: all.length, hasMore: offset + limit < all.length, promptStarts: [] };
  },
};
/** Writes down what can be seen from outside: that something changed, whether a turn is running, and what the turns used. */
export function hostNote(sid, c, { runs, turn } = {}) {
  const dir = hostChat(sid), at = (f) => path.join(dir, f);
  fs.mkdirSync(dir, { recursive: true });
  put(at(ABOUT), c);
  if (c.level) fs.writeFileSync(at('grok-session-effort'), `${c.model}\n${c.level}`);
  if (turn) { const all = fs.existsSync(at('usage.json')) ? parse(at('usage.json')).turns : []; put(at('usage.json'), { sessionId: sid, turns: [...all, { turnNumber: all.length + 1, ...turn }] }); }
  if (runs) fs.writeFileSync(at('grok-started-run'), randomUUID()); else fs.rmSync(at('grok-started-run'), { force: true });
  put(at('meta.json'), { schemaVersion: 1, sessionId: sid, createdAtMs: c.created, updatedAtMs: c.updated, title: c.title, workspacePaths: [c.cwd], latestRootBlobIdHex: createHash('sha1').update(`${Date.now()}${Math.random()}`).digest('hex') });
}
export const hostStep = (sid, ...lines) => { fs.mkdirSync(hostChat(sid), { recursive: true }); fs.appendFileSync(path.join(hostChat(sid), STORE), lines.map((l) => `${JSON.stringify(l)}\n`).join('')); };
export const hostSteps = (sid) => linesOf(path.join(hostChat(sid), STORE));
export const hostTurn = (model, n = {}, id = randomUUID(), at = Date.now()) => { const used = { inputTokens: 9000, cachedReadTokens: 7000, outputTokens: 600, ...n }; return { turnId: id, endedAt: new Date(at).toISOString(), ...used, modelUsage: { [model]: used } }; };
/** Going on with a chat from the old version brings it over. The old files stay as they were, and the answers in it lose their times. */
function bringOver(id) {
  const was = parse(path.join(grokChat(id), 'summary.json'));
  hostStep(id, ...linesOf(path.join(grokChat(id), 'updates.jsonl')).filter((l) => l.params.update.sessionUpdate !== 'turn_completed').map(({ timestamp, ...l }) => ({ ...l, params: { ...l.params, _meta: {} } })));
  return { title: was.generated_title, cwd: was.info.cwd, model: was.current_model_id, level: was.reasoning_effort, created: Date.parse(was.created_at), updated: Date.now(), source: 'legacy-grok' };
}

export function grokForget(id) {
  const dir = newGrok() && here(id) ? hostChat(id) : grokChat(id);
  if (!dir) return print(`Session '${id}' not found.`);
  fs.rmSync(dir, { recursive: true, force: true }); print(`Deleted session ${id}.`);
}

/** Every question makes a chat, or goes on with one. That's how the real tool does it, too. */
export async function grok(args) {
  const prompt = fs.readFileSync(given(args, '--prompt-file'), 'utf8'), cwd = given(args, '--cwd'), old = given(args, '-r'), sid = old || given(args, '-s'), fail = (message) => { print({ type: 'error', message, cwd }); process.stderr.write(`Error: ${message}\n`); process.exit(1); };
  process.chdir(cwd);
  await record('grok', args, prompt);
  if (signedOut('grok')) fail('Not signed in. Run `grok login` to sign in, or set XAI_API_KEY.');
  const fresh = newGrok(), dir = old ? (fresh && here(old) ? hostChat(old) : grokChat(old)) : path.join(grokChats(), encodeURIComponent(cwd), sid);
  if (!dir) fail(`No session found with ID: ${old}`);
  if (refused('grok', args)) fail(refused('grok', args));
  // It keeps the model and the level of the chat.
  const file = fresh ? path.join(hostChat(sid), STORE) : path.join(dir, 'updates.jsonl'), about = path.join(dir, 'summary.json');
  const host = fresh ? (old ? (here(old) ? parse(path.join(dir, ABOUT)) : bringOver(old)) : { title: prompt.slice(0, 60), cwd, created: Date.now() }) : null, was = old && !fresh ? parse(about) : null, start = was ? Date.parse(was.created_at) : Date.now();
  const model = given(args, '-m') || was?.current_model_id || host?.model || GROK.currentModelId, level = given(args, '--effort') || was?.reasoning_effort || host?.level || null;
  const note = (more) => (fresh ? hostNote(sid, { ...host, model, level, updated: Date.now() }, more) : fs.writeFileSync(about, JSON.stringify({ ...grokSummary(sid, cwd, prompt.slice(0, 60), model, start), ...(old ? { generated_title: was.generated_title, session_summary: was.session_summary, session_kind: was.session_kind } : { session_kind: 'headless' }), git_remotes: was?.git_remotes, head_branch: was?.head_branch, reasoning_effort: level })));
  fs.mkdirSync(fresh ? hostChat(sid) : dir, { recursive: true });
  const turn = old ? linesOf(file).filter((l) => l.params.update.sessionUpdate === 'user_message_chunk').length : 0, never = args.filter((a, i) => args[i - 1] === '--deny'), access = !never.includes('Bash') ? 'run' : never.includes('Edit') ? 'read' : 'write';
  add(file, grokUser(sid, prompt, turn, model)); note({ runs: true });
  if (broken('grok')) {
    await wait(700);
    const said = outOf('grok'), inner = said.startsWith('Internal error: ') ? JSON.parse(said.slice(16)) : null;
    if (fresh) note({ turn: hostTurn(model, { inputTokens: 0, cachedReadTokens: 0, outputTokens: 0 }, `failed:${randomUUID()}`) });
    else add(file, grokEnd(sid, model, { inputTokens: 0, cachedReadTokens: 0, outputTokens: 0 }, Date.now(), inner ? { stop_reason: 'error', error: { code: -32603, message: 'Internal error', data: inner } } : { stop_reason: 'rate_limit', error: { code: -32003, message: 'Rate limited', data: `API error (status 429 Too Many Requests): ${said}` } }));
    fail(said);
  }
  if (!old && works(prompt)) await edit();
  const steps = old ? plan('grok', access) : [{ say: answer('grok', prompt) }], usage = { input_tokens: 2000, cache_read_input_tokens: 7000, cache_creation_input_tokens: 0, output_tokens: 600, reasoning_tokens: 200 };
  for (const s of steps) {
    if (s.say !== undefined) { await speak(s.say, (t) => print({ type: 'text', data: t })); add(file, grokText(sid, s.say)); print({ type: 'usage', usage }); continue; }
    const call = { toolCallId: `call_${randomUUID().slice(0, 8)}`, title: s.file ? 'write' : 'run_terminal_command', kind: s.file ? 'edit' : 'execute' }, rawInput = s.file ? { file_path: s.file } : { command: s.run };
    print({ type: 'tool_call', ...call, status: 'pending', toolName: call.title, rawInput, content: [], locations: [] }); add(file, grokLine(sid, { sessionUpdate: 'tool_call', ...call, rawInput, status: 'pending' }));
    await wait(1500);
    if (s.file) save(s);
    print({ type: 'tool_call_update', toolCallId: call.toolCallId, status: 'completed', content: [], rawOutput: null, locations: [] }); add(file, grokLine(sid, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: 'completed' }));
  }
  if (fresh) note({ turn: hostTurn(model) }); else { add(file, grokEnd(sid, model)); note(); }
  print({ type: 'end', stopReason: 'end_turn', sessionId: sid, requestId: randomUUID(), cwd, usage, num_turns: steps.length, modelUsage: {} });
}
