// Finds out whether each plan's tool is ready, and how much of the plan is left.
import fs from 'node:fs';
import path from 'node:path';
import { NEEDS_PLAN, askAgent, musePlan } from './agents.mjs';
import { NODE, converse, lastLine, parseLine, providerBin, run } from './cli.mjs';
import { DATA_DIR, GUESTS, HOME, MEMBERS, PROVIDERS, SCRATCH_DIR, VERSION } from './config.mjs';
import { kvGet, kvSet, q } from './db.mjs';
import { duetState, whenDuet } from './duet.mjs';
import { emit } from './events.mjs';
import { antigravityWindows, claudeUsageText, claudeWindows, codexWindows, grokWindows, limitsFor, recordLimits } from './limit-store.mjs';
import { askModels, codexModelList, grokModelList, modelsOf, museModelList } from './models.mjs';
import { CODEX_PROJECTS, noteCodexProjects } from './sources/app-projects.mjs';
import { GROK_PLAN, GROK_SERVICE } from './sources/grok.mjs';

const status = Object.fromEntries(Object.keys(MEMBERS).map((id) => [id, null]));

/** Asks a tool's service a few things and says goodbye. The answers come by method, or by `as` where one is asked several times. */
async function talk(bin, args, { calls, ...how }) {
  const t = converse(bin, args, { cwd: SCRATCH_DIR, ...how }), out = {};
  try {
    out.hello = await t.hello;
    await Promise.all(calls.map(async (c) => { out[c.as || c.method] = await t.ask(c.method, c.params).catch((e) => { if (e.said) return { error: e.message }; throw e; }); }));
    return out;
  } finally { t.end(); }
}
/** `codex app-server`, the same service the Codex apps use. */
export const codexRpc = (bin, calls) => talk(bin, ['app-server'], {
  name: 'Codex', calls, ready: { method: 'initialized' },
  hello: { clientInfo: { name: 'ai_command_center', title: 'AI Command Center', version: VERSION }, capabilities: { experimentalApi: true } }, // its list of projects is still a preview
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
    // From version 2 on, Grok answers another question about the plan than before. The one it doesn't know is passed over.
    const WHO = '_x.ai/auth/info', USED = '_x.ai/billing', { args, ...how } = GROK_SERVICE, r = await talk(bin, args, { ...how, calls: [WHO, USED, GROK_PLAN].map((method) => ({ method })) }), offers = r.hello?.authMethods || [];
    const has = (id) => offers.some((m) => m.id === id), first = r.hello?._meta?.defaultAuthMethodId, was = status.grok?.state === 'ready' ? status.grok : {};
    const models = grokModelList(r.hello?._meta?.modelState);
    // With a key from an xAI console Grok bills per use instead of using a plan.
    const apiKey = first ? first === 'xai.api_key' : !has('cached_token') && has('xai.api_key');
    if (!apiKey && !has('cached_token')) return { state: 'signed-out', models };
    const who = r[WHO]?.error ? {} : r[WHO], bill = [r[GROK_PLAN], r[USED]].find((x) => !/method not found/i.test(x?.error || ''));
    const windows = apiKey || bill?.error ? [] : grokWindows(bill);
    if (windows.length) recordLimits('grok', windows, 'Grok Build', Date.now(), { replace: true });
    return {
      state: 'ready', account: who?.email || was.account || null, plan: grokPlan(bill?.subscription_tier || bill?.plan) || was.plan || null, apiKey, models,
      limitsError: apiKey || windows.length ? null : bill?.error && /authenticat/i.test(bill.error) ? 'Grok only reports this when you’re signed in with your Grok account.' : bill?.error ? 'Grok can’t be reached right now.' : 'Grok didn’t say how much is left.',
    };
  },
  async muse(bin, { full }) {
    const plan = await musePlan(bin);
    if (plan.out) return { state: 'signed-out' };
    if (plan.none) return { state: 'no-plan' };
    const LIST = 'model/list', PLAN = 'usage/read', was = status.muse?.state === 'ready' ? status.muse : {};
    const r = full ? await talk(bin, ['serve', '--no-session-log', '--contributor-mode', 'off'], { name: 'Muse Code', calls: [{ method: LIST }, { method: PLAN }], ready: { method: 'initialized' }, hello: { clientInfo: { name: 'ai_command_center', version: VERSION } } }).catch(() => ({})) : {};
    const tier = String(plan.tier || r[PLAN]?.usage?.tier || '').replace(/[_-]+/g, ' ').trim();
    return { state: 'ready', plan: tier ? `Muse Code ${tier[0].toUpperCase()}${tier.slice(1)}` : was.plan || null, limitsError: plan.error || null, models: museModelList(r[LIST]?.models) };
  },
  /** Duet needs nothing but Claude Code and your permission inside Duet. */
  async duet() {
    const c = status.claude || await checkProvider('claude', { full: false });
    return c.state === 'ready' ? duetState() : { state: c.state, detail: c.detail, updating: c.updating };
  },
};
/** “supergrok_heavy”, “SuperGrok Heavy”, “X Premium+”, or just “Premium” in the new Grok. A free account has no plan's name. */
const grokPlan = (tier) => {
  const t = String(tier || '').trim();
  if (!t || /api.?key/i.test(t)) return null;
  if (/^free$/i.test(t)) return 'Grok, free';
  if (/^(plus|premium|super|ultra)$/i.test(t)) return `Grok ${t[0].toUpperCase()}${t.slice(1).toLowerCase()}`;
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
      const { oldest } = MEMBERS[id];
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

/** While you connect Duet, its state changes from second to second. */
const statusOf = (id) => (id === 'duet' && ['ready', 'not-connected'].includes(status.duet?.state) ? { ...status.duet, ...duetState() } : status[id]);
whenDuet(() => emit('limits'));

export async function readyOrWhy(id) {
  let s = statusOf(id);
  if (!s || s.state !== 'ready' || Date.now() - s.checkedAt > 15 * 60_000) { await checkProvider(id); s = statusOf(id); }
  if (s.state === 'ready') return null;
  const p = MEMBERS[id];
  if (s.state === 'missing') return `${p.tool} isn’t installed on this computer. Settings shows how to set it up.`;
  if (s.state === 'signed-out') return `${p.tool} isn’t signed in. Sign in once with your ${p.plan} account.`;
  if (s.state === 'no-plan') return NEEDS_PLAN;
  if (s.state === 'not-connected') return `${p.name} isn’t connected yet. Settings, AIs shows how.`;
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
const view = (id) => ({ ...MEMBERS[id], status: statusOf(id) || { state: 'checking', models: modelsOf(id) }, limits: limitsFor(id) });
export const overview = () => Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, { ...view(id), here: here(id) }]));
/** Those that only sit in group chats. */
export const guests = () => Object.fromEntries(Object.keys(GUESTS).map((id) => [id, view(id)]));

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
