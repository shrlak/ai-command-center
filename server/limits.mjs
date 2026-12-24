// Finds out whether each plan's tool is ready, and how much of the plan is left.
import fs from 'node:fs';
import path from 'node:path';
import { askAgent } from './agents.mjs';
import { NODE, launch, lastLine, parseLine, providerBin, run, stopTree } from './cli.mjs';
import { DATA_DIR, HOME, PROVIDERS, SCRATCH_DIR, VERSION } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';
import { emit } from './events.mjs';
import { antigravityWindows, claudeUsageText, claudeWindows, codexWindows, limitsFor, recordLimits } from './limit-store.mjs';

const status = { claude: null, chatgpt: null, gemini: null };

/** A short conversation with `codex app-server`, the same service the Codex apps use. No model is called. */
export function codexRpc(bin, calls, timeout = 20_000) {
  return new Promise((resolve, reject) => {
    const child = launch(bin, ['app-server'], { cwd: SCRATCH_DIR });
    const out = {};
    let buf = '', err = '';
    const end = (fn) => { clearTimeout(timer); stopTree(child); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error('Codex didn’t answer in time'))), timeout);
    const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', (e) => end(() => reject(e)));
    child.on('close', () => { clearTimeout(timer); reject(new Error(lastLine(err) || 'Codex closed unexpectedly')); });
    child.stdout.setEncoding('utf8').on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = parseLine(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (!m || m.id === undefined || m.method) continue;
        if (m.id === 0) { send({ method: 'initialized' }); calls.forEach((c, n) => send({ id: n + 1, method: c.method, params: c.params ?? {} })); continue; }
        const c = calls[m.id - 1];
        if (c) out[c.method] = m.error ? { error: m.error.message } : m.result;
        if (Object.keys(out).length === calls.length) end(() => resolve(out));
      }
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'ai_command_center', title: 'AI Command Center', version: VERSION } } });
  });
}

const PLAN_NAMES = { free: 'ChatGPT Free', go: 'ChatGPT Go', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro', prolite: 'ChatGPT Pro', promax: 'ChatGPT Pro', team: 'ChatGPT Team', business: 'ChatGPT Business', edu: 'ChatGPT Edu', enterprise: 'ChatGPT Enterprise' };

/** Claude Code answers /usage by itself, without asking a model, so this uses nothing of the plan. Returns what went wrong, or null. */
async function readClaudeUsage(bin, version) {
  const tooOld = 'This version of Claude Code can’t report your limits on its own. Update it, then check again.';
  if (version && kvGet('claude-no-usage') === version) return tooOld;
  const args = (safe) => ['-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config', ...(safe ? ['--safe-mode'] : []), '--tools', ''];
  let r = await run(bin, args(true), { cwd: SCRATCH_DIR, timeout: 40_000 });
  if (r.code !== 0 && /unknown option.*safe-mode/i.test(r.stderr)) r = await run(bin, args(false), { cwd: SCRATCH_DIR, timeout: 40_000 });
  const d = parseLine(lastLine(r.stdout, Infinity));
  if (!d) return lastLine(r.stderr) || 'Claude Code didn’t report your limits.';
  // A version that doesn't know the command would pass it on to the model, so it is asked only once.
  if (d.local_command !== 'usage' && d.num_turns) { kvSet('claude-no-usage', version || 'unknown'); return tooOld; }
  const { windows, old } = claudeUsageText(String(d.result || ''));
  if (!windows.length) return 'Claude Code didn’t say how much is left.';
  if (old && limitsFor('claude').length) return 'Anthropic isn’t giving out new numbers right now, so these are the last known ones.';
  recordLimits('claude', windows, 'Claude Code', Date.now(), { replace: true });
  return null;
}

/** full: also asks about the account and the models, which change rarely. */
const check = {
  async claude(bin, { full, version }) {
    if (!full) { readStatusLine(); return { ...status.claude, limitsError: status.claude.apiKey ? null : await readClaudeUsage(bin, version) }; }
    const r = await run(bin, ['auth', 'status'], { cwd: SCRATCH_DIR });
    let d;
    try { d = JSON.parse(r.stdout); } catch { return { state: 'ready', detail: 'Installed. This version can’t report whether you’re signed in.' }; }
    if (!d.loggedIn) return { state: 'signed-out' };
    readStatusLine();
    const apiKey = /api.?key/i.test(d.authMethod || '');
    return { state: 'ready', account: d.email || null, plan: d.subscriptionType ? `Claude ${d.subscriptionType[0].toUpperCase()}${d.subscriptionType.slice(1)}` : null, apiKey, limitsError: apiKey ? null : await readClaudeUsage(bin, version) };
  },
  async chatgpt(bin, { full }) {
    // Codex can also be set up with other companies' models and local ones. This seat is ChatGPT's.
    const r = await codexRpc(bin, [{ method: 'account/read' }, { method: 'account/rateLimits/read' }, ...(full ? [{ method: 'model/list' }] : [])]);
    const l = r['account/rateLimits/read'], who = r['account/read'], was = status.chatgpt?.state === 'ready' ? status.chatgpt : {};
    // An error only means that ChatGPT didn't confirm the account just now, for example without internet. That isn't the same as being signed out.
    const a = who?.account || (who?.error ? { email: was.account, planType: l?.rateLimits?.planType } : null);
    if (!a) return { state: 'signed-out' };
    if (l && !l.error) recordLimits('chatgpt', codexWindows(l.rateLimitsByLimitId ? Object.values(l.rateLimitsByLimitId) : [l.rateLimits || {}]), 'Codex', Date.now(), { replace: true });
    return { state: 'ready', account: a.email || null, plan: PLAN_NAMES[a.planType] || (who.error && was.plan) || null, apiKey: a.type === 'apiKey', limitsError: l?.error ? (who.error ? 'ChatGPT can’t be reached right now.' : l.error) : null, models: full ? (r['model/list']?.data || []).filter((m) => !m.hidden && /^(gpt|codex|o\d)/i.test(m.model || m.id)).map((m) => ({ id: m.model || m.id, name: m.displayName || m.id })) : status.chatgpt.models };
  },
  async gemini(bin, { full }) {
    const r = await run(bin, ['usage', '--json'], { cwd: SCRATCH_DIR, timeout: 30_000 });
    const all = `${r.stdout}\n${r.stderr}`;
    if (/sign in|not (logged|signed) in|authenticat/i.test(all) && r.code !== 0) return { state: 'signed-out' };
    if (r.code !== 0) return { state: 'ready', limitsError: lastLine(r.stderr) || lastLine(r.stdout) || 'Antigravity couldn’t report your quota' };
    const windows = antigravityWindows(parseLine(r.stdout) || {});
    if (windows.length) recordLimits('gemini', windows, 'Antigravity CLI', Date.now(), { replace: true });
    return { state: 'ready', limitsError: windows.length ? null : 'Antigravity didn’t say how much is left.', models: full ? await agyModels(bin) : status.gemini.models };
  },
};

/** One model per line: its id, a tab or spaces, its name. Models of other companies are left out, because this seat is Gemini's. */
export const agyModelList = (text) => text.split('\n').map((l) => l.trim().match(/^([a-z][a-z0-9]*(?:[-.][a-z0-9.]+)+)(?:\s+(.+))?$/)).filter((m) => m && /^gemini/.test(m[1])).map((m) => ({ id: m[1], name: m[2] || m[1] }));
async function agyModels(bin) {
  try { const r = await run(bin, ['models'], { cwd: SCRATCH_DIR, timeout: 20_000 }); return r.code === 0 ? agyModelList(r.stdout) : []; } catch { return []; }
}

const older = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

const running = {}, fullAt = {};
export function checkProvider(id, { full = true } = {}) {
  running[id] ??= (async () => {
    const bin = providerBin(id), before = status[id];
    if (before?.state !== 'ready' || before.bin !== bin || Date.now() - (fullAt[id] || 0) > 20 * 60_000) full = true;
    let s;
    if (!bin) s = { state: 'missing' };
    else {
      let version = before?.version;
      if (full) { try { version = (await run(bin, ['--version'], { cwd: SCRATCH_DIR })).stdout.match(/\d+\.\d+\.\d+/)?.[0]; } catch { /* only informative */ } }
      const { oldest } = PROVIDERS[id];
      if (oldest && version && older(version, oldest)) s = { state: 'outdated', updating: !!onOutdated(id) };
      else try { s = await check[id](bin, { full, version }); if (full) fullAt[id] = Date.now(); } catch (e) { s = { state: 'error', detail: e.message }; }
      Object.assign(s, { version, bin });
    }
    status[id] = { ...s, checkedAt: Date.now() };
    emit('limits');
    return status[id];
  })().finally(() => { delete running[id]; });
  return running[id];
}

/** Called when a tool is too old for this app. The updater sets this, and says whether an update is on its way. */
let onOutdated = () => false;
export const whenOutdated = (fn) => { onOutdated = fn; };

export async function readyOrWhy(id) {
  let s = status[id];
  if (!s || s.state !== 'ready' || Date.now() - s.checkedAt > 15 * 60_000) s = await checkProvider(id);
  if (s.state === 'ready') return null;
  const p = PROVIDERS[id];
  if (s.state === 'missing') return `${p.tool} isn’t installed on this computer. Settings shows how to set it up.`;
  if (s.state === 'signed-out') return `${p.tool} isn’t signed in. Sign in once with your ${p.plan} account.`;
  if (s.state === 'outdated') return `${p.tool} ${s.version} is too old for this app. ${s.updating ? 'It’s being updated, so try again in a minute.' : 'Update it in Settings, Updates.'}`;
  return `${p.tool} didn’t start: ${s.detail}`;
}

/** For versions of Claude Code that only report plan use along with a reply: sends one very small message to the smallest model. */
export async function checkClaudeNow() {
  await askAgent('claude', { prompt: 'Reply with exactly: ok', model: 'haiku' });
  return limitsFor('claude');
}

export const overview = () => Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, { ...PROVIDERS[id], status: status[id] || { state: 'checking' }, limits: limitsFor(id) }]));

// ---- Claude Code status line: a free, live reading while Claude Code is in use ----
const CLAUDE_DIR = () => process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const BRIDGE = path.join(import.meta.dirname, '..', 'bin', 'statusline.mjs');
const READING = path.join(DATA_DIR, 'claude-limits.json');
const claudeSettings = () => path.join(CLAUDE_DIR(), 'settings.json');
const command = () => `${process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}"${NODE}" "${BRIDGE}"`;

export function readStatusLine() {
  try {
    const { at, rate_limits: r } = JSON.parse(fs.readFileSync(READING, 'utf8'));
    if (r && at > (kvGet('statusline-at') || 0)) { kvSet('statusline-at', at); recordLimits('claude', claudeWindows(r), 'Claude Code', at); return true; }
  } catch { /* nothing yet */ }
  return false;
}

function loadClaudeSettings() {
  try { return JSON.parse(fs.readFileSync(claudeSettings(), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`Claude Code’s settings file can’t be read, so it was left alone: ${e.message}`);
  }
}
export function statusLineOn() { try { return !!loadClaudeSettings().statusLine?.command?.includes('statusline.mjs'); } catch { return false; } }

export function setStatusLine(on) {
  const s = loadClaudeSettings();
  if (on === statusLineOn()) return;
  if (on) { kvSet('statusline-previous', s.statusLine || null); fs.writeFileSync(path.join(DATA_DIR, 'statusline-previous.json'), JSON.stringify(s.statusLine || null)); s.statusLine = { type: 'command', command: command() }; }
  else { const prev = kvGet('statusline-previous'); if (prev) s.statusLine = prev; else delete s.statusLine; }
  saveClaudeSettings(s);
}
function saveClaudeSettings(s) {
  fs.mkdirSync(CLAUDE_DIR(), { recursive: true });
  if (fs.existsSync(claudeSettings())) fs.copyFileSync(claudeSettings(), path.join(DATA_DIR, 'claude-settings-backup.json'));
  fs.writeFileSync(claudeSettings(), `${JSON.stringify(s, null, 2)}\n`);
}
/** After the app was moved, for example from the disk image to Applications, the status line has to name its new place. */
export function mendStatusLine() {
  try {
    const s = loadClaudeSettings(), script = /"([^"]+statusline\.mjs)"/.exec(s.statusLine?.command || '')?.[1];
    if (script && !fs.existsSync(script)) { s.statusLine.command = command(); saveClaudeSettings(s); }
  } catch { /* left alone */ }
}
