// Keeps Claude Code, Codex, Antigravity CLI and Grok Build current, each with its own official update command.
import os from 'node:os';
import { hold, inUse, providerBin, run } from './cli.mjs';
import { PROVIDERS, SCRATCH_DIR, settings } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';
import { emit } from './events.mjs';

const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT = 20 * MIN; // these are downloads of 100 to 400 MB

/** What is remembered for each tool: when it was last looked at, how that went, and when it last changed. */
const notes = () => kvGet('tool-updates') || {};
const note = (id, patch) => { const all = notes(); kvSet('tool-updates', { ...all, [id]: { ...all[id], ...patch } }); };

const versionOf = async (bin) => { try { return (await run(bin, ['--version'], { cwd: SCRATCH_DIR, updating: true })).stdout.match(/\d+\.\d+\.\d+/)?.[0] || null; } catch { return null; } };

/** The tools answer a failed update with a page of details. This says what it means. */
function reason(tool, text) {
  if (/ENOSPC|no space left/i.test(text)) return 'There isn’t enough free space on this computer.';
  if (/EACCES|EPERM|permission denied|isn't writable|not writable/i.test(text)) return `${tool} isn’t allowed to replace itself on this computer.`;
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|curl: \(|dial tcp|no such host|failed to fetch|network (problem|error)|timed? ?out/i.test(text)) return `The server for ${tool} updates couldn’t be reached.`;
  return `${tool} couldn’t update itself.`;
}

const stage = {}, jobs = {};
/**
 * Brings one tool up to date. Never while this app is using it, and never twice at once.
 * ok: the tool is current now. manual: the command to run yourself, for tools that Homebrew looks after.
 */
export function updateTool(id) { return (jobs[id] ??= update(id).finally(() => { delete jobs[id]; delete stage[id]; emit('updates'); })); }
async function update(id) {
  const { tool } = PROVIDERS[id], bin = providerBin(id);
  if (!bin) return { ok: false, before: null, after: null, error: `${tool} isn’t installed on this computer.` };
  const set = (s) => { stage[id] = s; emit('updates'); };
  for (const end = Date.now() + 15 * MIN; inUse(bin); await wait(500)) {
    if (stage[id] !== 'waiting') set('waiting');
    if (Date.now() > end) return { ok: false, before: null, after: null, error: `${tool} is in use. It’s updated later.` };
  }
  const free = hold(bin);
  set('updating');
  let before = null, after = null, error = null, manual = null;
  try {
    before = await versionOf(bin);
    let text = '', code = 1;
    try { const r = await run(bin, ['update'], { cwd: SCRATCH_DIR, timeout: LIMIT, updating: true }); text = `${r.stdout}\n${r.stderr}`; code = r.code; }
    catch (e) { text = `${e.stdout || ''}\n${e.stderr || ''}\n${e.message}`; }
    after = await versionOf(bin);
    const command = /To update, run:\s*([\w@./=: -]+)/i.exec(text)?.[1].trim();
    if (!after) error = `${tool} doesn’t start since its last update.`;
    else if (code !== 0) error = reason(tool, text);
    else if (command && after === before) { manual = command; error = `${tool} was installed with ${/^brew/.test(command) ? 'Homebrew' : 'a package manager'}, which updates it only when you ask.`; }
  } finally { free(); }
  const last = notes()[id] || {}, at = Date.now();
  note(id, { at, version: after || before, error, manual, fails: error && !manual ? (last.fails || 0) + 1 : 0, ...(before && after && after !== before && { from: before, changedAt: at }) });
  return { ok: !error, before, after, error, ...(manual && { manual }) };
}

/** For Settings. `seen`: the versions the limit checks came across, since the tools also update themselves. */
export const tools = (seen = {}) => Object.fromEntries(Object.keys(PROVIDERS).map((id) => {
  const n = notes()[id] || {}, installed = !!providerBin(id);
  return [id, { state: !installed ? 'missing' : stage[id] || (n.manual ? 'manual' : n.error ? 'failed' : n.at ? 'current' : 'unknown'), version: installed ? seen[id] || n.version || null : null, at: n.at || null, from: n.from || null, changedAt: n.changedAt || null, error: n.error || null, manual: n.manual || null, command: `${PROVIDERS[id].bin} update` }];
}));

/** About once a day. After a failure sooner, then with growing pauses. */
const next = (n) => (!n?.at ? 0 : n.at + (n.fails ? Math.min(24 * HOUR, 0.5 * HOUR * 2 ** (n.fails - 1)) : 24 * HOUR) * PACE);
/** A computer without any connection isn't a failed update. */
export const online = () => Object.values(os.networkInterfaces()).flat().some((a) => a && !a.internal && !/^(fe80|169\.254)/i.test(a.address));

let round = null;
/** One after the other, so they don't share the connection. One that is writing a reply doesn't hold up the others. all: also those that aren't due yet. */
export function updateTools({ all, changed } = {}) {
  return (round ??= (async () => {
    const left = new Set(Object.keys(PROVIDERS).filter((id) => providerBin(id) && (all || Date.now() >= next(notes()[id])))), used = (id) => inUse(providerBin(id));
    const mark = (id, on) => { if (jobs[id] || (stage[id] === 'waiting') === on) return; if (on) stage[id] = 'waiting'; else delete stage[id]; emit('updates'); };
    for (const end = Date.now() + 15 * MIN; left.size && Date.now() < end;) {
      for (const id of left) mark(id, used(id));
      const id = [...left].find((x) => !used(x));
      if (!id) { await wait(500); continue; }
      left.delete(id);
      const r = await updateTool(id);
      if (r.after && r.after !== r.before) changed?.(id);
    }
    for (const id of left) mark(id, false); // it's tried again the next time
  })().finally(() => { round = null; }));
}

/** changed(id): a tool has a new version. */
export function startToolUpdates(changed) {
  const look = () => { if (settings().updates.auto && online()) updateTools({ changed }).catch((e) => console.error(e)); };
  setTimeout(look, 3 * MIN * PACE).unref();
  setInterval(look, 5 * MIN * PACE).unref();
}
