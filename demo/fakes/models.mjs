// The made-up models of the sample tools, listed the way the real tools list theirs.
const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];
const row = (value, resolvedModel, displayName, description, more) => ({ value, resolvedModel, displayName, description, supportsEffort: true, supportedEffortLevels: ALL, ...more });
/** What each one thinks with if you pick no level, Claude Code says only once it's asked. */
export const BY_ITSELF = { 'claude-opus-9-6': 'medium', 'claude-fable-9-2': 'high', 'claude-sonnet-9-6': 'medium', 'claude-haiku-9-5': 'medium', 'claude-opus-9-5': 'high', 'claude-sonnet-9-5': 'high' };
export const CLAUDE = [
  row('default', 'claude-opus-9-6', 'Default (recommended)', 'Opus 9.6 · For complex work and everyday tasks'),
  row('opus', 'claude-opus-9-6', 'Opus', 'Opus 9.6 · For complex work and everyday tasks'),
  row('fable', 'claude-fable-9-2', 'Fable', 'Fable 9.2 · For your toughest challenges'),
  row('sonnet', 'claude-sonnet-9-6', 'Sonnet', 'Sonnet 9.6 · Most efficient for simpler tasks'),
  row('haiku', 'claude-haiku-9-5', 'Haiku', 'Haiku 9.5 · Fastest for quick answers'),
  row('claude-opus-9-5', 'claude-opus-9-5', 'Opus 9.5', 'The Opus before this one', { overflow: true }),
  row('claude-sonnet-9-5', 'claude-sonnet-9-5', 'Sonnet 9.5', 'The Sonnet before this one', { overflow: true }),
  { value: 'claude-haiku-8-5', resolvedModel: 'claude-haiku-8-5-20250101', displayName: 'Haiku 8.5', description: 'An older, small model', overflow: true },
];
/** The full name of what you picked, as a chat notes it. */
export const claudeName = (value) => CLAUDE.find((m) => m.value === value)?.resolvedModel || value;

const THINKS = { low: 'Fast responses with lighter reasoning', medium: 'Balances speed and reasoning depth for everyday tasks', high: 'Greater reasoning depth for complex problems', xhigh: 'Extra high reasoning depth for complex problems', max: 'Maximum reasoning depth for the hardest problems' };
const gpt = (id, displayName, description, levels, own, more) => ({ id, model: id, displayName, description, hidden: false, isDefault: false, supportedReasoningEfforts: levels.map((reasoningEffort) => ({ reasoningEffort, description: THINKS[reasoningEffort] })), defaultReasoningEffort: own, ...more });
export const CHATGPT = [
  gpt('gpt-9.6', 'GPT-9.6', 'Fast, go-to model for coding and everyday work.', ALL, 'medium', { isDefault: true }),
  gpt('gpt-9.6-mini', 'GPT-9.6-Mini', 'Fast and affordable model for easier tasks.', ['low', 'medium', 'high'], 'low'),
  gpt('gpt-9.4', 'GPT-9.4', 'Previous generation model for coding and everyday work.', ['low', 'medium', 'high', 'xhigh'], 'medium'),
  gpt('gpt-9.7-inside', 'Not for you', 'Hidden.', ['low'], 'low', { hidden: true }),
  { id: 'other:local', model: 'other:local', displayName: 'A local model', isDefault: false },
];

const agy = (id, name, levels) => levels.map((l) => `gemini-9-${id}-${l}\tGemini ${name} (${{ low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh' }[l]})`);
/** One line for each pair of model and level. The first one of a model is what Google suggests. */
export const GEMINI = [...agy('neon', 'Neon', ['high', 'medium', 'low', 'xhigh']), ...agy('carbon', 'Carbon', ['medium', 'high', 'low']), ...agy('helium', 'Helium', ['high', 'medium', 'low']), 'gemini-pro-orchestrator\tOrchestrator (Neon)', 'claude-sample-low\tClaude Sample (Low)'].join('\n');

const LABEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high' };
const grok = (modelId, name, description, levels, own) => ({ modelId, name, description, _meta: { totalContextTokens: 256000, supportsReasoningEffort: true, reasoningEffort: own, reasoningEfforts: levels.map((l) => ({ id: l, value: l, label: LABEL[l], description: THINKS[l], default: l === own })) } });
/** Grok says hello with this list. The model that it uses by itself is named next to it. */
export const GROK = { currentModelId: 'grok-9.6', availableModels: [grok('grok-9.6', 'Grok 9.6', 'The newest model, for coding and everyday questions.', ['low', 'medium', 'high', 'xhigh'], 'high'), grok('grok-9.5', 'Grok 9.5', 'The model before this one.', ['low', 'medium', 'high'], 'high')] };

const muse = (modelId, displayLabel, description, variants, own, more) => ({ modelId, displayLabel, description, providerId: 'meta', profileId: 'tbh', isDefault: false, isActive: false, contextLimit: 256000, outputLimit: 32000, cost: null, releaseDate: null, variants, defaultReasoningEffort: own, reasoningEffortVariants: [{ tier: 'max', description: 'The deepest thinking there is.' }].filter((l) => variants.includes(l.tier)), ...more });
/** Muse Code lists its models for other programs, the newest first. */
export const MUSE = [muse('muse-sample-9.2', 'Muse Sample 9.2', 'For complex work.', ['none', 'low', 'medium', 'high', 'xhigh', 'max'], 'high', { isDefault: true }), muse('muse-sample-9.1', 'Muse Sample 9.1', 'The model before this one.', ['low', 'medium', 'high'], 'medium')];
