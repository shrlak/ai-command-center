// Finds and runs the official command-line tools. User text only ever travels over stdin,
// never as an argument, so it can't be read as an option or by a shell.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HOME, MEMBERS, settings } from './config.mjs';

/** The program that can run a script: Node itself, or the Mac app acting as Node. */
export const NODE = process.env.ACC_NODE || process.execPath;
const WIN = process.platform === 'win32';
const EXTRA_DIRS = WIN
  ? [path.join(process.env.APPDATA || '', 'npm'), path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin'), path.join(HOME, '.local', 'bin')]
  : [path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.npm-global/bin'), path.join(HOME, '.claude/local'), path.join(HOME, '.grok/bin'), path.join(HOME, '.bun/bin'), path.join(HOME, '.volta/bin')];

export function findBin(name) {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...EXTRA_DIRS].filter(Boolean);
  const names = WIN ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name];
  for (const dir of dirs) for (const n of names) {
    const p = path.join(dir, n);
    try {
      if (!fs.statSync(p).isFile()) continue;
      if (!WIN) fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch { /* keep looking */ }
  }
  return null;
}

export function providerBin(id) {
  id = MEMBERS[id].planOf || id;
  const custom = settings().binPaths[id];
  if (custom) return fs.existsSync(custom) ? custom : null;
  return findBin(MEMBERS[id].bin);
}

// ---- A tool and its update stay out of each other's way ----
const users = new Map(), holds = new Map();
/** How many programs this app is running with a tool right now. */
export const inUse = (bin) => users.get(bin) || 0;
/** Counts as one use of a tool, until the function you get back is called. */
export function use(bin) {
  users.set(bin, inUse(bin) + 1);
  let left = false;
  return () => { if (!left) { left = true; users.set(bin, inUse(bin) - 1); } };
}
function count(bin, child) {
  const leave = use(bin);
  child.once('close', leave); child.once('error', leave);
  return child;
}
/** While a tool replaces itself, new calls to it wait, but never longer than this. */
const LONGEST_WAIT = 90_000;
export function hold(bin) {
  let free;
  holds.set(bin, new Promise((r) => { free = r; }));
  return () => { holds.delete(bin); free(); };
}
export const whenReady = (bin) => (holds.has(bin) ? afterUpdate(bin) : null);
const afterUpdate = (bin, signal) => new Promise((go) => { const t = setTimeout(go, LONGEST_WAIT), on = () => { clearTimeout(t); go(); }; holds.get(bin).then(on); signal?.addEventListener('abort', on, { once: true }); });

const SAFE_ARG = /^[\w .:\-[\]\\/,()@+=]*$/;

export function childEnv() {
  const env = { ...process.env };
  // With an API key in the environment these tools bill per token instead of using the plan.
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'XAI_API_KEY', 'GROK_CODE_XAI_API_KEY', 'GROK_DEPLOYMENT_KEY', 'META_API_KEY', 'CURSOR_API_KEY', 'CURSOR_AUTH_TOKEN']) delete env[k];
  // The same goes for settings that send a tool to another company's or your own server. Tests use one on purpose.
  if (!env.ACC_OTHER_SERVICE) for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'OPENAI_BASE_URL', 'GOOGLE_GEMINI_BASE_URL', 'GROK_CLI_CHAT_PROXY_BASE_URL', 'GROK_XAI_API_BASE_URL', 'GROK_MODELS_BASE_URL', 'GROK_MODELS_LIST_URL', 'GROK_WS_URL', 'GROK_OIDC_ISSUER', 'GROK_AUTH_PROVIDER_COMMAND', 'CURSOR_API_ENDPOINT']) delete env[k];
  for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k === 'CLAUDE_CODE_SESSION_ID' || k === 'CLAUDE_CODE_CHILD_SESSION' || k === 'CLAUDE_CODE_ENTRYPOINT') delete env[k];
  env.PATH = [process.env.PATH, ...EXTRA_DIRS].filter(Boolean).join(path.delimiter);
  env.NO_COLOR = '1';
  return env;
}

const quoted = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
/** Gives a tool a screen of its own, for what it shows nowhere else. The system's “script” does that. On a Mac, script needs an input it can wait for, and cat is one. */
function onScreen(line, { cols, rows }) {
  const all = `stty cols ${cols} rows ${rows}; exec ${line.map(quoted).join(' ')}`;
  return process.platform === 'darwin' ? ['/bin/sh', ['-c', `cat | /usr/bin/script -q /dev/null /bin/sh -c ${quoted(all)}`]] : ['script', ['-qfc', all, '/dev/null']];
}

/** screen: { cols, rows }. Not on Windows. */
/** resting: it's open for long and mostly waits, so by itself it holds up no update. Whoever has it do something calls use(). */
export function launch(bin, args, { cwd, env: more, screen, resting } = {}) {
  // The demo's stand-in tools are plain Node scripts.
  const env = { ...childEnv(), ...more }, tool = bin, counted = (child) => (resting ? child : count(tool, child));
  if (bin.endsWith('.mjs')) { args = [bin, ...args]; bin = NODE; if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'; }
  if (screen) { [bin, args] = onScreen([bin, ...args], screen); Object.assign(env, { TERM: 'xterm-256color', SHELL: '/bin/sh' }); }
  const base = { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true };
  if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    for (const a of args) if (!SAFE_ARG.test(a)) throw new Error(`Unsupported character in argument: ${a}`);
    const line = [bin, ...args].map((a) => `"${a}"`).join(' ');
    return counted(spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...base, windowsVerbatimArguments: true }));
  }
  // Own process group, so stopping a turn also stops anything the tool started.
  const child = counted(spawn(bin, args, { ...base, detached: !WIN }));
  running.add(child);
  child.on('close', () => running.delete(child)).on('error', () => running.delete(child));
  return child;
}
const running = new Set();
// A tool in a process group of its own would go on working after the app has quit.
process.on('exit', () => { if (!WIN) for (const c of running) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ } } });

export function stopTree(child) {
  if (child.exitCode !== null || child.signalCode) return;
  if (WIN) { spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); return; }
  const kill = (sig) => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } } };
  kill('SIGTERM');
  setTimeout(() => { if (child.exitCode === null && !child.signalCode) kill('SIGKILL'); }, 3000).unref();
}

/** For Claude Code. Your own hooks belong to your own chats. In a group they could stop or repeat a turn. */
export const NO_HOOKS = '{"disableAllHooks":true}';

export class CliError extends Error {
  constructor(message, { code, stderr, stdout } = {}) { super(message); this.code = code; this.stderr = stderr; this.stdout = stdout; }
}

/**
 * Runs a tool to the end. `onLine` gets every stdout line as it arrives. Resolves with all output. `updating`: this call belongs to the tool's own update.
 * `talk` gets a way to write more and to finish, for tools that ask back.
 */
export function run(bin, args, { cwd, env, input, timeout = 20_000, signal, onLine, talk, updating } = {}) {
  if (holds.has(bin) && !updating) return afterUpdate(bin, signal).then(() => run(bin, args, { cwd, env, input, timeout, signal, onLine, talk, updating: true }));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CliError('Stopped', { code: 'stopped' }));
    let child;
    try { child = launch(bin, args, { cwd, env }); } catch (e) { return reject(e); }
    let stdout = '', stderr = '', buf = '', why = null;
    const timer = setTimeout(() => { why = 'timeout'; stopTree(child); }, timeout);
    const onAbort = () => { why = 'stopped'; stopTree(child); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      if (!onLine) { stdout += d; return; }
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine(line); }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20_000); });
    child.stdin.on('error', () => { /* the tool may exit before reading everything */ });
    const done = (fn) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fn(); };
    child.on('error', (e) => done(() => reject(new CliError(`Couldn't start ${path.basename(bin)}: ${e.message}`))));
    child.on('close', (code) => done(() => {
      if (onLine && buf.trim()) onLine(buf.trim());
      if (why === 'stopped') return reject(new CliError('Stopped', { code: 'stopped' }));
      if (why === 'timeout') return reject(new CliError(`No answer after ${Math.round(timeout / 1000)} seconds`, { code: 'timeout', stderr, stdout }));
      resolve({ code, stdout, stderr });
    }));
    if (!talk) return child.stdin.end(input ?? '');
    child.stdin.write(input);
    talk({ write: (s) => { if (child.stdin.writable) child.stdin.write(s); }, end: () => child.stdin.end() });
  });
}

export const parseLine = (line) => { try { return JSON.parse(line); } catch { return null; } };
export const lastLine = (s, max = 400) => (s || '').trim().split('\n').filter((l) => l.trim()).pop()?.trim().slice(0, max) || '';

/**
 * A conversation with the service that a tool offers to other apps, one line each way. No model is called by it.
 * hello: what the app says first. ready: what it says once that was answered. If the service itself says no, the error has `said`. Any other error means that the conversation is over.
 */
export function converse(bin, args, { name, cwd, hello, ready, timeout = 20_000 }) {
  const child = launch(bin, args, { cwd }), asked = new Map();
  let buf = '', err = '', n = 0, over = null;
  const end = (why = new Error('Stopped')) => {
    if (over) return;
    over = why;
    stopTree(child);
    for (const a of asked.values()) { clearTimeout(a.timer); a.no(why); }
    asked.clear();
  };
  const send = (o) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  const ask = (method, params = {}) => new Promise((yes, no) => {
    if (over) return no(over);
    asked.set(n, { yes, no, timer: setTimeout(() => end(new Error(`${name} didn’t answer in time`)), timeout) });
    send({ id: n++, method, params });
  });
  child.stdin.on('error', () => { /* it closes on its own when the tool ends */ });
  child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-4000); });
  child.on('error', end).on('close', () => end(new Error(lastLine(err) || `${name} closed unexpectedly`)));
  child.stdout.setEncoding('utf8').on('data', (d) => {
    const lines = (buf + d).split('\n');
    buf = lines.pop();
    for (const l of lines) {
      const m = parseLine(l), a = m && !m.method && asked.get(m.id);
      if (!a) continue;
      asked.delete(m.id); clearTimeout(a.timer);
      if (m.error) a.no(Object.assign(new Error(m.error.message || `${name} couldn’t answer`), { said: true })); else a.yes(m.result);
    }
  });
  const first = ask('initialize', hello).then((r) => { if (ready) send(ready); return r; });
  first.catch(() => { /* whoever asks next hears about it */ });
  return { hello: first, ask, end, get over() { return !!over; } };
}
