// What an AI does between its words: the commands it runs, the files it reads, the helpers it sends. And what it says through a tool instead of in
// its reply: a question with choices, a plan, a message. Those are answers too, so they belong in the chat.
const clip = (s, n = 60) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
const base = (p) => String(p || '').split(/[\\/]/).pop();
const FILE_NAMES = { Read: 'Reading', Grep: 'Searching', Glob: 'Looking for', Edit: 'Editing', MultiEdit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing' };
/** What Antigravity or Grok is doing, from the name of its tool. */
const STEPS = [[/todo|plan/, 'Making a plan'], [/web|url|browser/, 'Looking on the web'], [/^(read|view|list|glob)/, 'Reading files'], [/write|edit|replace/, 'Editing files'], [/search|grep|find/, 'Searching files'], [/command|bash|monitor/, 'Running a command']];
export const stepWords = (tool) => STEPS.find(([name]) => name.test(tool || ''))?.[1] || 'Working';

/** What a skill or a connector is doing: “Using the skill docx”, “Asking Gmail”. */
export function extraWords(tool, input) {
  if (tool === 'Skill') return `Using the skill ${clip(input?.skill || input?.command, 40)}`;
  if (tool === 'ToolSearch') return 'Looking for a connector';
  const server = /^mcp__(.+?)__/.exec(tool || '')?.[1];
  return server ? `Asking ${clip(server.replace(/^claude_ai_/, '').replace(/^plugin_/, '').replaceAll('_', ' '), 40)}` : null;
}
const QUIET = /^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|TaskOutput|AskUserQuestion|ExitPlanMode|SendUserMessage)$/;
export const isHelper = (tool) => tool === 'Agent' || tool === 'Task';
/** One step of Claude in a few words, or null if it's nothing to show. */
export function claudeStep(tool, input = {}) {
  if (!tool || QUIET.test(tool)) return null;
  if (tool === 'Bash') return `Running ${clip(input?.command, 140)}`;
  if (isHelper(tool)) return `Helper: ${clip(input?.description || input?.prompt || 'a task', 120)}`;
  if (tool === 'EnterPlanMode') return 'Making a plan';
  const extra = extraWords(tool, input);
  if (extra) return extra;
  if (/^Web/.test(tool)) return clip(`Looking on the web${input?.query ? `: ${input.query}` : ''}`, 140);
  return clip(`${FILE_NAMES[tool] || tool} ${base(input?.file_path || input?.notebook_path) || input?.pattern || ''}`, 140);
}
/** What Grok does, and with what: “Reading notes.md”. */
export function grokStep({ toolName, title, rawInput }) {
  const i = rawInput && typeof rawInput === 'object' ? rawInput : {}, words = stepWords(toolName || title), file = base(i.target_file || i.file_path || i.path);
  if (words === 'Running a command' && i.command) return `Running ${clip(i.command)}`;
  if (words === 'Searching files' && i.pattern) return `Searching ${clip(i.pattern, 40)}`;
  return file && /^(Reading|Editing) files$/.test(words) ? `${words.split(' ')[0]} ${file}` : words;
}

// ---- Said through a tool ----
/** Questions with choices, as text. */
export const asked = (questions) => (Array.isArray(questions) ? questions : []).filter((x) => x?.question).map((x) => [`**${String(x.question).trim()}**`, (Array.isArray(x.options) ? x.options : []).map((o) => (typeof o === 'string' ? `- ${o}` : o?.label ? `- ${o.label}${o.description ? `: ${o.description}` : ''}` : '')).filter(Boolean).join('\n')].filter(Boolean).join('\n\n')).join('\n\n');
/** What Claude says with this tool, or an empty text. */
export function claudeSays(tool, input) {
  if (tool === 'AskUserQuestion') return asked(input?.questions);
  if (tool === 'ExitPlanMode') return typeof input?.plan === 'string' ? input.plan.trim() : '';
  if (tool === 'SendUserMessage') return typeof input?.message === 'string' ? input.message.trim() : '';
  return '';
}
/** What you picked: { question: answer }. */
export const picked = (answers) => (answers && typeof answers === 'object' && !Array.isArray(answers) ? Object.values(answers) : []).map((a) => (Array.isArray(a) ? a.join(', ') : a)).filter((a) => typeof a === 'string' && a.trim()).join('\n\n');

/** A document an AI made, as part of its answer: text as it is, code in a frame. A later change of it only says so. */
export function madeText(title, content, kind = '') {
  const name = title ? `Made “${title}”.` : '', text = typeof content === 'string' ? content.trim() : '';
  if (!text) return name;
  const body = text.length > 60_000 ? `${text.slice(0, 60_000).trimEnd()}\n…` : text, plain = !kind || /markdown|document|text\/plain/.test(kind);
  const fence = '`'.repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${name}\n\n${plain ? body : `${fence}${/([a-z]+)$/.exec(kind)?.[1] || ''}\n${body}\n${fence}`}`.trim();
}

// ---- Codex ----
const json = (s) => { if (s && typeof s === 'object') return s; try { return JSON.parse(s); } catch { return null; } };
/** The command itself, without the shell that Codex wraps around it. */
export const inner = (c) => String(Array.isArray(c) ? c.at(-1) : c || '').replace(/^\S*\/?(?:bash|zsh|sh)\s+-l?c\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2');
/** One entry of a Codex session: { step } for what it does, { says } for a question it asks you. */
export function codexStep(p) {
  if (p.type === 'web_search_call') return { step: clip(`Looking on the web${p.action?.query ? `: ${p.action.query}` : ''}`, 140) };
  if (p.type === 'local_shell_call') return { step: `Running ${clip(inner(p.action?.command), 140)}` };
  if (p.type === 'image_generation_call') return { step: 'Making a picture' };
  if (p.type !== 'function_call' && p.type !== 'custom_tool_call') return {};
  const name = String(p.name || ''), input = p.type === 'custom_tool_call' ? p.input : json(p.arguments) || {};
  if (name === 'request_user_input') return { says: asked(input.questions) };
  if (name === 'update_plan' || /^(write_stdin|wait|wait_agent|close_agent|send_input)$/.test(name)) return {};
  const patch = typeof input === 'string' ? input : name === 'apply_patch' ? String(input.input || input.patch || '') : '';
  const files = [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => base(m[1].trim()));
  if (files.length) return { step: clip(`Editing ${[...new Set(files)].join(', ')}`, 140) };
  if (/^(shell|shell_command|exec_command|container\.exec|unified_exec)$/.test(name)) return { step: `Running ${clip(inner(input.command || input.cmd), 140)}` };
  if (name === 'spawn_agent') return { step: `Helper: ${clip(input.message || input.task_name || 'a task', 120)}` };
  if (name === 'view_image') return { step: `Looking at ${base(input.path) || 'a picture'}` };
  const server = /^mcp__(.+?)__/.exec(name)?.[1] || (p.namespace ? String(p.namespace).replace(/^mcp__|__$/g, '') : '');
  return { step: server ? `Asking ${clip(server.replaceAll('_', ' '), 40)}` : p.type === 'custom_tool_call' ? 'Running a script' : clip(name.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), 60) };
}
/** Your answers to Codex's questions: {"answers":{"id":{"answers":["…"]}}}. */
export const codexPicked = (output) => { const a = json(output)?.answers; return a && typeof a === 'object' ? picked(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v?.answers ?? v]))) : ''; };

// ---- Antigravity ----
const word = (v) => { const s = typeof v === 'string' && /^".*"$/s.test(v) ? json(v) : v; return typeof s === 'string' ? s : ''; };
/** One tool that Antigravity calls: { step } or { says }. */
export function agyStep(call) {
  const name = String(call?.name || ''), a = json(call?.args) || {}, get = (...keys) => keys.map((k) => word(a[k])).find(Boolean) || '';
  if (name === 'notify_user') return { says: get('Message', 'message').trim() };
  if (!name || /^(task_boundary|command_status)$/.test(name)) return {};
  const words = stepWords(name), file = base(get('AbsolutePath', 'TargetFile', 'File', 'path', 'file_path'));
  if (words === 'Running a command') return { step: get('CommandLine', 'command') ? `Running ${clip(get('CommandLine', 'command'), 140)}` : words };
  if (file && /^(Reading|Editing) files$/.test(words)) return { step: `${words.split(' ')[0]} ${file}` };
  if (words === 'Looking on the web') return { step: clip(`${words}${get('query') ? `: ${get('query')}` : ''}`, 140) };
  return { step: get('toolAction') && words === 'Working' ? clip(get('toolAction'), 140) : words };
}
