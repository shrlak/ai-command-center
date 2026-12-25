// Finds out whether each plan's tool is ready, and how much of the plan is left.
import fs from 'node:fs';
import path from 'node:path';
import { askAgent } from './agents.mjs';
import { NODE, launch, lastLine, parseLine, providerBin, run, stopTree } from './cli.mjs';
import { DATA_DIR, HOME, PROVIDERS, SCRATCH_DIR, VERSION } from './config.mjs';
import { kvGet, kvSet, q } from './db.mjs';
import { emit } from './events.mjs';
import { antigravityWindows, claudeUsageText, claudeWindows, codexWindows, grokWindows, limitsFor, recordLimits } from './limit-store.mjs';
import { askModels, codexModelList, grokModelList, modelsOf } from './models.mjs';
import { CODEX_PROJECTS, noteCodexProjects } from './sources/app-projects.mjs';

const status = Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, null]));

/** A short conversation with the service that a tool offers to other apps, one line each way. calls: what to ask, once hello is answered. The answers come by method, or by `as` where one is asked several times. No model is called. */
function talk(bin, args, { name, hello, ready, calls, timeout = 20_000 }) {
  return new Promise((resolve, reject) => {
    const child = launch(bin, args, { cwd: SCRATCH_DIR });
    const out = {};
    let buf = '', err = '';
    const end = (fn) => { clearTimeout(timer); stopTree(child); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error(`${name} didn’t answer in time`))), timeout);
    const send = (o) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', (e) => end(() => reject(e)));
    child.on('close', () => { clearTimeout(timer); reject(new Error(lastLine(err) || `${name} closed unexpectedly`)); });
    child.stdout.setEncoding('utf8').on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = parseLine(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (!m || m.id === undefined || m.method) continue;
        if (m.id === 0) {
          if (m.error) return end(() => reject(new Error(m.error.message || `${name} didn’t start`)));
          out.hello = m.result;
          if (ready) send(ready);
          calls.forEach((c, n) => send({ id: n + 1, method: c.method, params: c.params ?? {} }));
          continue;
        }
        const c = calls[m.id - 1];
        if (c) out[c.as || c.method] = m.error ? { error: m.error.message } : m.result;
        if (calls.every((x) => (x.as || x.method) in out)) end(() => resolve(out));
      }
    });
    send({ id: 0, method: 'initialize', params: hello });
  });
}
/** `codex app-server`, the same service the Codex apps use. */
export const codexRpc = (bin, calls) => talk(bin, ['app-server'], {
  name: 'Codex', calls, ready: { method: 'initialized' },
  hello: { clientInfo: { name: 'ai_command_center', title: 'AI Command Center', version: VERSION }, capabilities: { experimentalApi: true } }, // its list of projects is still a preview
});
/** `grok agent stdio`, the way editors talk to Grok. It names its models when it says hello. No chat starts. */
const grokRpc = (bin, calls) => talk(bin, ['agent', '--no-leader', 'stdio'], {
  name: 'Grok Build', calls, timeout: 30_000,
  hello: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } },
});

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
    try { d = JSON.parse(r.stdout); } catch { return { state: 'ready', detail: 'Installed. This version can’t report whether you’re signed in.', models: await askModels.claude(bin) }; }
    if (!d.loggedIn) return { state: 'signed-out' };
    readStatusLine();
    const apiKey = /api.?key/i.test(d.authMethod || '');
    const [limitsError, models] = await Promise.all([apiKey ? null : readClaudeUsage(bin, version), askModels.claude(bin)]);
    return { state: 'ready', account: d.email || null, plan: d.subscriptionType ? `Claude ${d.subscriptionType[0].toUpperCase()}${d.subscriptionType.slice(1)}` : null, apiKey, limitsError, models };
  },
  async chatgpt(bin, { full }) {
    const r = await codexRpc(bin, [{ method: 'account/read' }, { method: 'account/rateLimits/read' }, CODEX_PROJECTS, ...(full ? [{ method: 'model/list' }] : [])]);
    noteCodexProjects(r[CODEX_PROJECTS.method], (calls) => codexRpc(bin, calls)).catch(() => {}); // the next look tries again
    const l = r['account/rateLimits/read'], who = r['account/read'], was = status.chatgpt?.state === 'ready' ? status.chatgpt : {};
    // An error only means that ChatGPT didn't confirm the account just now, for example without internet. That isn't the same as being signed out.
    const a = who?.account || (who?.error ? { email: was.account, planType: l?.rateLimits?.planType } : null);
    if (!a) return { state: 'signed-out' };
    if (l && !l.error) recordLimits('chatgpt', codexWindows(l.rateLimitsByLimitId ? Object.values(l.rateLimitsByLimitId) : [l.rateLimits || {}]), 'Codex', Date.now(), { replace: true });
    return { state: 'ready', account: a.email || null, plan: PLAN_NAMES[a.planType] || (who.error && was.plan) || null, apiKey: a.type === 'apiKey', limitsError: l?.error ? (who.error ? 'ChatGPT can’t be reached right now.' : l.error) : null, models: codexModelList(r['model/list']?.data) };
  },
  async gemini(bin, { full }) {
    const r = await run(bin, ['usage', '--json'], { cwd: SCRATCH_DIR, timeout: 30_000 });
    const all = `${r.stdout}\n${r.stderr}`;
    if (/sign in|not (logged|signed) in|authenticat/i.test(all) && r.code !== 0) return { state: 'signed-out' };
    if (r.code !== 0) return { state: 'ready', limitsError: lastLine(r.stderr) || lastLine(r.stdout) || 'Antigravity couldn’t report your quota' };
    const windows = antigravityWindows(parseLine(r.stdout) || {});
    if (windows.length) recordLimits('gemini', windows, 'Antigravity CLI', Date.now(), { replace: true });
    return { state: 'ready', limitsError: windows.length ? null : 'Antigravity didn’t say how much is left.', models: full && await askModels.gemini(bin) };
  },
  async grok(bin) {
    const WHO = '_x.ai/auth/info', USED = '_x.ai/billing', r = await grokRpc(bin, [{ method: WHO }, { method: USED }]), offers = r.hello?.authMethods || [];
    const has = (id) => offers.some((m) => m.id === id), first = r.hello?._meta?.defaultAuthMethodId, was = status.grok?.state === 'ready' ? status.grok : {};
    const models = grokModelList(r.hello?._meta?.modelState);
    // With a key from an xAI console Grok bills per use instead of using a plan.
    const apiKey = first ? first === 'xai.api_key' : !has('cached_token') && has('xai.api_key');
    if (!apiKey && !has('cached_token')) return { state: 'signed-out', models };
    const who = r[WHO]?.error ? {} : r[WHO], bill = r[USED];
    const windows = apiKey || bill?.error ? [] : grokWindows(bill);
    if (windows.length) recordLimits('grok', windows, 'Grok Build', Date.now(), { replace: true });
    return {
      state: 'ready', account: who?.email || was.account || null, plan: grokPlan(bill?.subscription_tier) || was.plan || null, apiKey, models,
      limitsError: apiKey || windows.length ? null : bill?.error && /authenticat/i.test(bill.error) ? 'Grok only reports this when you’re signed in with your Grok account.' : bill?.error ? 'Grok can’t be reached right now.' : 'Grok didn’t say how much is left.',
    };
  },
};
/** “supergrok_heavy”, “SuperGrok Heavy”, “X Premium+”. A free account has no plan's name. */
const grokPlan = (tier) => {
  const t = String(tier || '').trim();
  if (!t || /api.?key/i.test(t)) return null;
  if (/^free$/i.test(t)) return 'Grok, free';
  return /_|^[a-z]+$/.test(t) ? t.split('_').map((w) => ({ supergrok: 'SuperGrok', plus: 'Plus', x: 'X' }[w] || w[0].toUpperCase() + w.slice(1))).join(' ').replace(/^(X Premium) Plus$/, '$1+') : t;
};

const older = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

const running = {}, after = {}, fullAt = {};
/** now: you just changed something. A check that's already on its way may have seen it as it was before, so another one follows. */
export function checkProvider(id, { full = true, now = false } = {}) {
  if (now && running[id]) return after[id] ??= running[id].catch(() => {}).then(() => { delete after[id]; return checkProvider(id, { full }); });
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
    status[id] = { ...s, models: modelsOf(id, full && s.models), checkedAt: Date.now() };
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

/** Whether an AI has a place in the app. */
export const here = (id) => !PROVIDERS[id].optional || !!providerBin(id) || !!q('SELECT 1 FROM chats WHERE provider = ? LIMIT 1').get(id);
/** The widget and the menu bar stay small: Grok gets its ring once there's something to show in it. */
export const ringed = (id) => !PROVIDERS[id].optional || (limitsFor(id).length > 0 && status[id]?.state !== 'missing');
export const overview = () => Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, { ...PROVIDERS[id], here: here(id), status: status[id] || { state: 'checking', models: modelsOf(id) }, limits: limitsFor(id) }]));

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
