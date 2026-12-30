// Settings live in one file on this computer, readable only by the user.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = os.homedir();
export const VERSION = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
export const DATA_DIR = process.env.ACC_HOME || path.join(HOME, '.ai-command-center');
export const IMPORT_DIR = path.join(DATA_DIR, 'import');
export const SCRATCH_DIR = path.join(DATA_DIR, 'scratch');
/** What is asked in here comes from this app, not from you. A copy that's only being tried (tools/check.mjs) lies in the scratch folder of the installed app, whose questions aren't yours either. */
export const OURS = path.basename(path.dirname(DATA_DIR)) === 'scratch' ? path.dirname(DATA_DIR) : SCRATCH_DIR;
const FILE = path.join(DATA_DIR, 'settings.json');

for (const d of [DATA_DIR, IMPORT_DIR, SCRATCH_DIR]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

/** oldest: the first version that knows everything this app asks of it. optional: it only shows up once its tool or chats are on this computer. */
export const PROVIDERS = {
  __proto__: null, // a name from outside, like “constructor”, finds nothing
  claude: { id: 'claude', name: 'Claude', company: 'Anthropic', plan: 'Claude Pro', tool: 'Claude Code', bin: 'claude' },
  chatgpt: { id: 'chatgpt', name: 'ChatGPT', company: 'OpenAI', plan: 'ChatGPT Plus', tool: 'Codex', bin: 'codex' },
  gemini: { id: 'gemini', name: 'Gemini', company: 'Google', plan: 'Google AI Pro', tool: 'Antigravity CLI', bin: 'agy', oldest: '1.5.22', update: 'agy update' },
  grok: { id: 'grok', name: 'Grok', company: 'xAI', plan: 'SuperGrok', tool: 'Grok Build', bin: 'grok', oldest: '1.0.0', update: 'grok update', optional: true },
};
/** They sit in group chats, without a ring and a place in your use. */
export const GUESTS = {
  __proto__: null,
  // Claude Duet is reached through Claude Code and uses the same plan. It talks, but it can't work in the group's folder. It's one long chat of its own, so it remembers what it was told.
  duet: { id: 'duet', name: 'Duet', company: 'Anthropic', plan: 'Claude', tool: 'Claude Code', bin: 'claude', planOf: 'claude', talksOnly: true, remembers: true },
};
/** Whoever can sit in a group. */
export const MEMBERS = { __proto__: null, ...PROVIDERS, ...GUESTS };

/** What you allow, and what that means to the tools. With 'all' nobody asks first; with 'run' Claude does. */
export const MAY = { read: 'read', edit: 'write', run: 'run', all: 'all' };

const DEFAULTS = {
  name: '',
  githubToken: '',
  cloudflareToken: '',
  mailbox: null, // where the websites' notes arrive: { url, keys, account, at }
  chatgptSite: null, // the same for ChatGPT, as a private Site on the user's account: { key, url, token, at }
  // widget: the floating one on the desktop. widgetTitles, widgetMac: whether it shows chat titles, and memory and network.
  // quick: the keys that open the small window for a question, from any app.
  ui: { appearance: 'auto', widget: true, widgetTitles: true, widgetMac: true, quick: 'Alt+Shift+Space' },
  may: 'all', // what the AIs may do in a folder, unless a chat has a choice of its own
  extras: true, // the AIs use their own skills and connectors here, too
  keep: { claude: 0, chatgpt: 0, gemini: 0, grok: 0 }, // percent of every limit that work starting by itself leaves for you
  autoContinue: true, // what stopped at a plan's limit goes on by itself when the limit resets
  // What the Mac tells you about. text: with the words themselves, not just who wrote. quiet: [{ days: [0-6], from: '18:00', to: '21:30' }]
  notify: { on: true, replies: true, questions: true, limits: true, github: true, tasks: true, text: true, daily: '', weekly: '', quiet: [] }, // weekly: like 'sun 18:00'
  tidy: 0, // after so many quiet days a chat goes to Done by itself. 0: never
  updates: { auto: true }, // new versions of this app and of the AIs' tools, by themselves
  backup: { folder: '', every: 0 }, // a backup by itself into a folder you picked: never, every day (1) or every week (7)
  binPaths: { claude: '', chatgpt: '', gemini: '', grok: '' },
  plans: {
    claude: { name: PROVIDERS.claude.plan, price: null, renewsOn: null },
    chatgpt: { name: PROVIDERS.chatgpt.plan, price: null, renewsOn: null },
    gemini: { name: PROVIDERS.gemini.plan, price: null, renewsOn: null },
    grok: { name: PROVIDERS.grok.plan, price: null, renewsOn: null },
  },
};

const GROUPS = ['ui', 'updates', 'notify', 'backup', 'binPaths', 'plans', 'keep']; // a change to one of these keeps the rest of it

/** Someone who opens the app for the first time decides later how much the AIs may do alone. Until then they stay in the chat's folder. */
const FIRST = !fs.existsSync(FILE) && !fs.existsSync(path.join(DATA_DIR, 'data.db'));

/** The settings as they are before anyone changes one. */
export const defaults = () => structuredClone(DEFAULTS);
let cache;
export function settings() {
  if (cache) return cache;
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    // A damaged file must not be silently overwritten with defaults.
    if (e.code !== 'ENOENT') throw new Error(`Can't read ${FILE}: ${e.message}. Fix or remove that file, then start again.`);
  }
  cache = { ...DEFAULTS, ...saved };
  for (const k of GROUPS) cache[k] = { ...DEFAULTS[k], ...(saved[k] || {}) };
  return cache;
}

export function saveSettings(patch) {
  const next = { ...settings(), ...patch };
  for (const k of GROUPS) if (patch[k]) next[k] = { ...settings()[k], ...patch[k] };
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  cache = next;
  return next;
}

if (FIRST) saveSettings({ may: 'edit' });

/** What the app may see: tokens and keys are reported as set or not set, never returned. */
export function publicSettings() {
  const { githubToken, cloudflareToken, mailbox, chatgptSite, ...rest } = settings();
  return { ...rest, hasGithubToken: !!githubToken, hasCloudflareToken: !!cloudflareToken, hasMailbox: !!mailbox, importDir: IMPORT_DIR, dataDir: DATA_DIR };
}
