// The skills and connectors each AI already has: what you set up in Claude, ChatGPT, Gemini and Grok. Each tool lists its own, and nothing here calls a model.
// Only names, one line about each, and whether a connector is signed in are kept.
import fs from 'node:fs';
import path from 'node:path';
import { NO_HOOKS, parseLine, providerBin, run } from './cli.mjs';
import { HOME, PROVIDERS, SCRATCH_DIR, settings } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';
import { emit } from './events.mjs';
import { codexRpc } from './limits.mjs';
import { antigravityRoot } from './sources/antigravity.mjs';

const plain = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''), list = (v) => (Array.isArray(v) ? v : []);
const short = (s) => { s = plain(s); return s.length > 180 ? `${s.slice(0, 179).trimEnd()}…` : s; };
/** One of each name, in alphabetical order. */
const tidy = (rows) => [...new Map(rows.filter((r) => r.name && r.name.length <= 120).map((r) => [r.name.toLowerCase(), r])).values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
const skill = (name, about) => ({ name: plain(name).replace(/^[/$]/, ''), about: short(about) });

// ---- Claude Code ----
/** connected: it works. pending: still starting. needs-auth: you have to sign in first. */
const STATE = { connected: 'ready', pending: 'starting', 'needs-auth': 'sign-in', disabled: 'off', failed: 'failed' };
const WEB = 'claude.ai ';
/** The name a connector's tools carry in Claude Code: “claude.ai Google Drive” becomes “claude_ai_Google_Drive”. */
/** This app's own connector is for chats elsewhere. What's said here is already here. */
const OURS = /ai[ _-]?command[ _-]?center/i;
const inRules = (name) => { const s = name.replace(/[^\w-]/g, '_'); return name.startsWith(WEB) ? s.replace(/_+/g, '_').replace(/^_|_$/g, '') : s; };
export function claudeExtras(commands, servers) {
  const own = list(commands).filter((c) => c && !c.builtin && !/^mcp__| \(MCP\)$/.test(c.name || ''));
  const all = list(servers).filter((s) => plain(s?.name)), on = all.filter((s) => !OURS.test(s.name));
  return {
    never: all.filter((s) => OURS.test(s.name)).map((s) => `mcp__${inRules(s.name)}`),
    skills: tidy(own.map((c) => skill(c.name, c.description))),
    connectors: tidy(on.map((s) => ({ name: plain(s.name).replace(WEB, ''), state: STATE[s.status] || 'failed' }))),
    // What only looks things up may run at any time. Everything else waits for the step in which the work is done.
    looks: on.filter((s) => s.status === 'connected').flatMap((s) => list(s.tools).filter((t) => t?.annotations?.readOnly === true && /^[\w.-]+$/.test(t.name || '')).map((t) => (t.name.startsWith('mcp__') ? t.name : `mcp__${inRules(s.name)}__${t.name.replace(/[^\w-]/g, '_')}`))),
  };
}
/** Connectors take a moment to connect, so Claude Code is asked again until none is on its way any more. */
const PATIENCE = Number(process.env.ACC_EXTRAS_WAIT) || 15_000;
const askClaude = (bin) => new Promise((done, fail) => {
  let pipe, commands = null, servers = [], again;
  const late = Date.now() + PATIENCE;
  const ask = (id, subtype) => pipe.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype } })}\n`);
  run(bin, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--settings', NO_HOOKS], {
    cwd: SCRATCH_DIR, timeout: PATIENCE + 15_000, input: `${JSON.stringify({ type: 'control_request', request_id: 'hello', request: { subtype: 'initialize' } })}\n`, talk: (p) => { pipe = p; },
    onLine: (line) => {
      const d = parseLine(line), r = d?.type === 'control_response' ? d.response : null;
      if (r?.request_id === 'hello') { commands = list(r.response?.commands); ask('on', 'mcp_status'); }
      else if (r?.request_id === 'on') {
        if (r.subtype !== 'error') servers = list(r.response?.mcpServers);
        if (r.subtype !== 'error' && Date.now() < late && servers.some((s) => s?.status === 'pending')) again = setTimeout(() => ask('on', 'mcp_status'), 700); else pipe.end();
      }
    },
  }).then(() => { clearTimeout(again); if (commands) done(claudeExtras(commands, servers)); else fail(new Error('This version of Claude Code doesn’t list its skills. Update it in Settings, Updates.')); }, (e) => { clearTimeout(again); if (commands) done(claudeExtras(commands, servers)); else fail(e); });
});

// ---- Codex ----
/** elsewhere: your Codex settings send it to another service. In groups this seat is ChatGPT's, so those settings stay out, and the plugins in them as well. */
export function codexExtras(r) {
  const c = r['config/read']?.config || {}, apps = r['app/installed'], old = r['app/list'];
  const connectors = [
    ...list(apps?.apps).map((a) => ({ name: plain(a?.runtimeName) || plain(a?.id), state: a?.enabled === false ? 'off' : a?.callable === false ? 'sign-in' : 'ready' })),
    ...(Array.isArray(apps?.apps) ? [] : list(old?.data).filter((a) => a?.isAccessible).map((a) => ({ name: plain(a.name), state: a.isEnabled === false ? 'off' : 'ready' }))),
    ...list(r['mcpServerStatus/list']?.data).filter((s) => plain(s?.name) && s.name !== 'codex_apps').map((s) => ({ name: s.name, state: s.authStatus === 'notLoggedIn' ? 'sign-in' : 'ready' })),
  ];
  return {
    skills: tidy(list(r['skills/list']?.data).flatMap((d) => list(d?.skills)).filter((s) => s && s.enabled !== false).map((s) => skill(s.name, s.interface?.shortDescription || s.shortDescription || s.description))),
    connectors: tidy(connectors.filter((x) => !OURS.test(x.name))),
    elsewhere: !!(c.openai_base_url || c.model_catalog_json || (c.model_provider && c.model_provider !== 'openai')),
  };
}
const askCodex = async (bin) => {
  const r = await codexRpc(bin, [{ method: 'skills/list', params: { cwds: [SCRATCH_DIR] } }, { method: 'app/installed', params: { forceRefresh: true } }, { method: 'mcpServerStatus/list', params: { detail: 'toolsAndAuthOnly', limit: 100 } }, { method: 'config/read', params: { includeLayers: false } }]);
  if (r['app/installed']?.error) Object.assign(r, await codexRpc(bin, [{ method: 'app/list', params: { limit: 100 } }]).catch(() => ({})));
  return codexExtras(r);
};

// ---- Antigravity ----
/** The first lines of a skill say its name and what it's for. */
export function skillHead(text) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '', of = (k) => new RegExp(`^${k}:[ \\t]*(?:[>|][+-]?[ \\t]*\\r?\\n((?:[ \\t]+.*\\r?\\n?)+)|(.*))$`, 'm').exec(head), at = (k) => { const m = of(k); return plain(m?.[1] ?? m?.[2]).replace(/^(['"])(.*)\1$/, '$2'); };
  return { name: at('name'), about: at('description') };
}
function skillsIn(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.flatMap((n) => { try { const h = skillHead(fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8').slice(0, 6000)); return [skill(h.name || n, h.about)]; } catch { return []; } });
}
const askAntigravity = async (bin) => {
  const root = path.join(antigravityRoot(), '..'), config = path.join(root, 'config');
  const r = await run(bin, ['plugin', 'list', '--json'], { cwd: SCRATCH_DIR, timeout: 20_000 });
  let plugins = []; try { const d = JSON.parse(r.stdout); plugins = list(Array.isArray(d) ? d : d.plugins).filter((p) => p?.enabled !== false); } catch { /* an older version */ }
  // The file with its connections also holds their keys, so nothing but the names and the switch is taken out of it.
  let servers = {}; try { servers = JSON.parse(fs.readFileSync(path.join(config, 'mcp_config.json'), 'utf8')).mcpServers || {}; } catch { /* none */ }
  return {
    skills: tidy([
      ...plugins.flatMap((p) => { const known = p.path ? skillsIn(path.join(p.path, 'skills')) : []; return known.length ? known : list(p.skills).map((s) => skill(path.basename(plain(s?.name || s).replace(/[\\/]SKILL\.md$/i, '')), s?.description)); }),
      ...[path.join(config, 'skills'), path.join(root, 'skills'), path.join(antigravityRoot(), 'skills'), path.join(process.env.ACC_AGY_DIR ? root : HOME, '.agents', 'skills')].flatMap(skillsIn),
    ]),
    connectors: tidy(Object.entries(servers).map(([name, s]) => ({ name: plain(name), state: s?.disabled ? 'off' : 'ready' }))),
  };
};

// ---- Grok Build ----
export function grokExtras(d) {
  return { skills: tidy(list(d?.skills).filter((s) => s && s.userInvocable !== false).map((s) => skill(s.name, s.description))), connectors: tidy(list(d?.mcpServers).map((s) => ({ name: plain(s?.name), state: 'ready' }))) };
}
const askGrok = async (bin) => {
  const r = await run(bin, ['inspect', '--json'], { cwd: SCRATCH_DIR, timeout: 30_000 });
  let d; try { d = JSON.parse(r.stdout); } catch { throw new Error('This version of Grok Build doesn’t list its skills. Update it in Settings, Updates.'); }
  return grokExtras(d);
};

// ---- For the rest of the app ----
const ASK = { claude: askClaude, chatgpt: askCodex, gemini: askAntigravity, grok: askGrok };
const FRESH = 30 * 60_000, NONE = { skills: [], connectors: [] };
const busy = new Map();
/** What a tool listed last, also before the app was closed. */
export const extrasOf = (id) => kvGet(`extras-${id}`) || NONE;
const onHere = (id) => ASK[id] && !!providerBin(id);
/** Asks one tool now. A list that couldn't be read leaves the last one as it is, with the reason. */
export function askExtras(id) {
  if (!onHere(id)) return Promise.resolve(NONE);
  return busy.get(id) || busy.set(id, ASK[id](providerBin(id)).then((r) => ({ ...r, at: Date.now() }), (e) => ({ ...extrasOf(id), at: Date.now(), error: e.message })).then((r) => {
    kvSet(`extras-${id}`, r); busy.delete(id);
    emit('extras', { id }); // also without a change: a page may be showing that it's being looked at
    return r;
  })).get(id);
}
/** Waits only if nothing is known yet. */
export async function readyExtras(id) {
  const now = extrasOf(id);
  if (!now.at) return askExtras(id);
  if (Date.now() - now.at > FRESH) askExtras(id);
  return now;
}
/** For the pages: every tool that's on this computer. */
export function extras({ fresh } = {}) {
  return Object.fromEntries(Object.keys(PROVIDERS).filter(onHere).map((id) => {
    const now = extrasOf(id);
    if (fresh || !now.at || Date.now() - now.at > FRESH) askExtras(id);
    return [id, { skills: now.skills, connectors: now.connectors, elsewhere: !!now.elsewhere, error: now.error || null, at: now.at || null, checking: busy.has(id) }];
  }));
}
/** Your switch in Settings. In a group nobody can ask you in between, so it counts once the AIs may do everything. */
export const extrasOn = () => settings().extras && settings().may === 'all';
/** The skills you name in a message with “/name”, of the AIs you mean. */
export function skillsNamed(text, ids) {
  const said = [...String(text || '').matchAll(/(?:^|\s)\/([\w:.-]+)/g)].map((m) => m[1].toLowerCase().replace(/[.:]+$/, ''));
  if (!said.length) return [];
  return [...new Set(ids.flatMap((id) => extrasOf(id).skills.filter((s) => said.includes(s.name.toLowerCase())).map((s) => s.name)))];
}
