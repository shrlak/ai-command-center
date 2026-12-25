// The models each AI offers, and how much each one can think, always as its own tool lists them. Nothing here calls a model.
import { find, levelName, LEVELS, next, readable, worthKeeping } from '../web/js/pick.js';
import { MODEL_NAME } from './agents.mjs';
import { parseLine, run } from './cli.mjs';
import { MEMBERS, SCRATCH_DIR } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';

const plain = (s) => (typeof s === 'string' ? s.trim() : '');
/** What a tool says about a model. One sentence needs no full stop in a menu. */
const about = (s) => (/[.!?] /.test(plain(s)) ? plain(s) : plain(s).replace(/\.$/, ''));
const LEVEL_NAME = /^[a-z]{2,12}$/;
/** Leaves out what's empty, so a model without levels has none. */
const only = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length)));
const model = ({ id, name, text = '', ...more }) => ({ id, name, text, ...only(more) });
/** From little to a lot. Words that are new come last. */
const inOrder = (levels) => { const at = (l) => (LEVELS.includes(l.id) ? LEVELS.indexOf(l.id) : LEVELS.length); return [...levels].sort((a, b) => at(a) - at(b)); };

// ---- Claude Code ----
/** Claude Code calls its models Opus or Haiku. Which one that is right now, it says in the name, or first in the description: “Opus 9.6 · For complex work”. first: the level each one has if you pick none. */
export function claudeModelList(models, first = {}) {
  const all = (Array.isArray(models) ? models : []).filter((m) => m && typeof m === 'object'), own = all.find((m) => plain(m.value) === 'default');
  const list = all.map((m) => {
    const [start, ...rest] = plain(m.description).split(' · '), named = /^[A-Z][a-z]+(?: [A-Z][a-z]+)* \d+(?:\.\d+)*$/.test(start), short = plain(m.displayName) || plain(m.value);
    const levels = (m.supportsEffort !== false && Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels : []).filter((l) => LEVEL_NAME.test(l)).map((id) => ({ id, name: levelName(id) }));
    return { id: plain(m.value), short, name: named ? start : short, text: about((named ? rest : [start, ...rest]).join(' · ')), real: plain(m.resolvedModel), more: m.overflow === true, levels: inOrder(levels), level: levels.some((l) => l.id === first[m.value]) ? first[m.value] : null, says: plain(m.description) };
  }).filter((m) => m.id !== 'default' && MODEL_NAME.test(m.id));
  const usual = own && (list.find((m) => m.real && m.real === plain(own.resolvedModel)) || list.find((m) => m.says && m.says === plain(own.description)));
  return list.map((m) => model({ id: m.id, name: list.filter((x) => x.name === m.name).length > 1 ? m.short : m.name, text: m.text, usual: m === usual, more: m.more && m !== usual, real: m.real, levels: m.levels, level: m.level }));
}

/**
 * Claude Code names its models when a program says hello, which is how Anthropic's own SDK asks for them. Which level a model has by itself, it says once
 * this one process has switched to it. Nothing of that is saved, and no model is called. Without an answer the list is empty.
 */
const askClaude = (bin, safe = true) => new Promise((done) => {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--no-session-persistence', ...(safe ? ['--safe-mode'] : [])];
  const ask = (id, request) => pipe.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
  const first = {};
  let pipe, models = null, left = [], now = null, late;
  const end = () => { clearTimeout(late); done(claudeModelList(models, first)); pipe.end(); };
  const step = () => { now = left.shift(); if (!now) return end(); ask(`to:${now}`, { subtype: 'set_model', model: now }); ask(`at:${now}`, { subtype: 'get_settings' }); };
  run(bin, args, {
    cwd: SCRATCH_DIR, timeout: 15_000, input: `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`, talk: (p) => { pipe = p; },
    onLine: (line) => {
      const d = parseLine(line), r = d?.type === 'control_response' ? d.response : null;
      if (!r) return;
      if (!models) {
        models = Array.isArray(r.response?.models) ? r.response.models : [];
        left = models.filter((m) => m?.supportedEffortLevels?.length && plain(m.value) !== 'default' && MODEL_NAME.test(plain(m.value))).map((m) => m.value);
        late = setTimeout(end, 5000); // an older version may not answer. The list itself is already here.
        step();
      } else if (r.request_id === `to:${now}`) { if (r.subtype === 'error') { left = []; now = ''; end(); } }
      else if (r.request_id === `at:${now}`) { if (typeof r.response?.applied?.effort === 'string') first[now] = r.response.applied.effort; else left = []; step(); }
    },
  }).then((r) => done(safe && /unknown option.*safe-mode/i.test(r.stderr) ? askClaude(bin, false) : claudeModelList(models, first)), () => done(claudeModelList(models, first)));
});

// ---- Codex ----
/** What Codex says about its usual levels, in so few words that each fits on one line. */
const DEEP = { low: 'Quick answers', medium: 'Balanced, for everyday tasks', high: 'Deeper, for complex problems', xhigh: 'Even deeper', max: 'For the hardest problems' };
/** Codex can also be set up with other companies' models and local ones. This seat is ChatGPT's. */
export function codexModelList(data) {
  const list = (Array.isArray(data) ? data : []).filter((m) => m && !m.hidden && /^(gpt|codex|o\d)/i.test(m.model || m.id)), usual = list.find((m) => m.isDefault) || list[0];
  return list.map((m) => {
    const levels = (m.supportedReasoningEfforts || []).filter((l) => LEVEL_NAME.test(l?.reasoningEffort)).map((l) => ({ id: l.reasoningEffort, name: levelName(l.reasoningEffort), ...only({ text: DEEP[l.reasoningEffort] || about(l.description) }) }));
    return model({ id: m.model || m.id, name: (m.displayName || m.id).replace(/^(GPT-\d[\d.]*)-(?=[A-Za-z])/, '$1 '), text: about(m.description), usual: m === usual, more: m !== usual && /^(previous generation|legacy)/i.test(plain(m.description)), levels: inOrder(levels), level: levels.some((l) => l.id === m.defaultReasoningEffort) ? m.defaultReasoningEffort : null });
  });
}

// ---- Antigravity ----
/** The tool lists names only. What each one is for, and what its levels mean, Google says in the help for the Gemini app. */
const FOR = { helium: 'Fast and capable, for everyday questions', neon: 'For deeper analysis and complex work', carbon: 'The strongest, for the hardest problems and code' };
const THINKS = { low: 'Quick and efficient', medium: 'Balanced depth', high: 'Extra thorough' };
/**
 * One line for each pair of model and level: its id, a tab or spaces, its name, like “gemini-9-neon-high  Gemini Neon (High)”. The pairs of a model belong together, and the first one is what Google suggests.
 * Models of other companies are left out, because this seat is Gemini's.
 */
export function agyModelList(text) {
  const list = [];
  for (const line of text.split('\n')) {
    const [, id, full] = line.trim().match(/^([a-z][a-z0-9]*(?:[-.][a-z0-9.]+)+)(?:\s+(.+))?$/) || [];
    if (!/^gemini/.test(id || '')) continue;
    const level = id.split('-').at(-1), [, name, word] = (full || '').match(/^(.+) \(([^()]+)\)$/) || [];
    if (!name || !LEVELS.includes(level) || word.toLowerCase().replace(/[^a-z]/g, '') !== level) { list.push({ id, name: full || id, levels: [] }); continue; }
    const key = id.slice(0, -level.length - 1), same = list.find((m) => m.id === key), one = { id: level, name: levelName(level), ...only({ text: THINKS[level] }), use: id };
    if (same) same.levels.push(one); else list.push({ id: key, name, levels: [one], level });
  }
  const leveled = list.some((m) => m.levels.length);
  return list.map((m, i) => { const name = m.name.replace(/^Gemini (?=\S)/, ''); return model({ ...m, name, text: FOR[name.toLowerCase()], usual: i === 0, more: leveled && !m.levels.length && i > 0, levels: inOrder(m.levels) }); });
}

// ---- Grok ----
/** Grok names its models when it says hello, each with the levels it takes. A model from your own settings that isn't Grok's own is left out, because this seat is Grok's. */
export function grokModelList(state) {
  const list = (Array.isArray(state?.availableModels) ? state.availableModels : []).filter((m) => MODEL_NAME.test(plain(m?.modelId)));
  const own = list.filter((m) => /^grok/i.test(m.modelId)), now = plain(state?.currentModelId), usual = own.find((m) => m.modelId === now) || own[0];
  return own.map((m) => {
    const meta = m._meta || {}, levels = (meta.supportsReasoningEffort === false || !Array.isArray(meta.reasoningEfforts) ? [] : meta.reasoningEfforts)
      .map((l) => ({ id: plain(l?.id) || plain(l?.value), name: LEVELS.includes(plain(l?.value)) ? levelName(plain(l.value)) : plain(l?.label).replace(/ effort$/i, '') || levelName(plain(l?.id)), use: plain(l?.value), text: about(l?.description), first: l?.default === true })).filter((l) => LEVEL_NAME.test(l.id));
    const level = levels.find((l) => l.id === meta.reasoningEffort || l.use === meta.reasoningEffort) || levels.find((l) => l.first);
    return model({ id: m.modelId, name: plain(m.name) || m.modelId, text: about(m.description), usual: m === usual, levels: inOrder(levels.map(({ id, name, text }) => ({ id, name, ...only({ text }) }))), level: level?.id });
  });
}

// ---- Muse Code ----
/** Muse Code lists its models for other programs, from the newest to the oldest, each with the levels it takes. */
export function museModelList(models) {
  const list = (Array.isArray(models) ? models : []).filter((m) => MODEL_NAME.test(plain(m?.modelId))), usual = list.find((m) => m.isDefault) || list[0];
  return list.map((m) => {
    const said = Array.isArray(m.reasoningEffortVariants) ? m.reasoningEffortVariants : [], levels = (Array.isArray(m.variants) ? m.variants : said.map((l) => l?.tier)).filter((l) => typeof l === 'string' && LEVEL_NAME.test(l) && l !== 'none');
    return model({ id: m.modelId, name: plain(m.displayLabel) || m.modelId, text: about(m.description), usual: m === usual, levels: inOrder(levels.map((id) => ({ id, name: levelName(id), ...only({ text: about(said.find((l) => l?.tier === id)?.description) }) }))), level: levels.includes(m.defaultReasoningEffort) ? m.defaultReasoningEffort : null });
  });
}

async function askAntigravity(bin) {
  try { const r = await run(bin, ['models'], { cwd: SCRATCH_DIR, timeout: 20_000 }); return r.code === 0 ? agyModelList(r.stdout) : []; } catch { return []; }
}

export const askModels = { claude: askClaude, gemini: askAntigravity };

// ---- For the rest of the app ----
/** These names work in every version of Claude Code. */
const ALWAYS = { claude: [{ id: 'opus', name: 'Opus', text: '' }, { id: 'sonnet', name: 'Sonnet', text: '' }, { id: 'haiku', name: 'Haiku', text: '' }] };
/** What a tool has just listed. If it couldn't say, the last list it gave, also from before the app was closed. */
export function modelsOf(id, list) {
  const key = `offers-${id}`, last = kvGet(key);
  if (!list?.length) return last || ALWAYS[id] || [];
  if (JSON.stringify(list) !== JSON.stringify(last)) kvSet(key, list);
  return list;
}
export const known = (id, name) => find(modelsOf(id), name);
/** What the next reply is asked with. `say` goes to the tool. */
export const nextOf = (id, picked, noted = null) => next(id, modelsOf(id), picked, noted);
/** A choice as it's kept: { model, level }, or null if it changes nothing. */
export function choice(id, { model: name, level } = {}, noted = null) {
  const m = plain(name).slice(0, 80), l = plain(level);
  if (m && !MODEL_NAME.test(m) && !find(modelsOf(id), m)) throw new Error('That model name has characters that aren’t allowed.');
  if (l && !LEVEL_NAME.test(l)) throw new Error('That level doesn’t exist.');
  return worthKeeping(id, modelsOf(id), { model: m, level: l }, noted);
}

/** What to say when a tool didn't take the model. Its own words name options that don't exist here. why: from refusedModel(). */
export function noModel(id, now, why) {
  const { tool } = MEMBERS[id], name = now.name ? `the model “${now.name}”` : 'its usual model';
  if (why === 'old') return `${tool} is too old for ${name}. Update it in Settings, Updates, or pick another model below.`;
  return `${tool} didn’t accept ${name}. Pick another one below.`;
}
export { readable };
