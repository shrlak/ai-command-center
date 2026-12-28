// The skills and connectors of the sample AIs, in the words of the real tools.
export const COMMANDS = [
  { name: 'compact', description: 'Clear the conversation but keep a summary', argumentHint: '', builtin: true },
  { name: 'docx', description: 'Create, read and edit Word documents', argumentHint: '', source: 'userSettings' },
  { name: 'lab-report', description: 'Write up a measurement in the format of the lab: question, method, numbers, conclusion', argumentHint: '[file]', source: 'userSettings' },
  { name: 'design:critique', description: 'Give structured feedback on a design', argumentHint: '', source: 'plugin' },
  { name: 'mcp__linear__triage', description: 'A prompt of a connector', argumentHint: '', source: 'mcp' },
];
const tool = (name, readOnly) => ({ name, annotations: { readOnly, destructive: false, openWorld: true } });
export const SERVERS = [
  { name: 'claude.ai Gmail', status: 'connected', scope: 'claudeai', tools: [tool('search_threads', true), tool('get_thread', true), tool('send_message', false)] },
  { name: 'claude.ai Google Calendar', status: 'connected', scope: 'claudeai', tools: [tool('list_events', true), tool('create_event', false)] },
  { name: 'claude.ai Notion', status: 'needs-auth', scope: 'claudeai' },
  { name: 'claude.ai AI Command Center', status: 'connected', scope: 'claudeai', tools: [tool('save_progress', false)] },
];
export const CODEX = {
  'skills/list': { data: [{ cwd: '/', skills: [{ name: 'imagegen', description: 'Generate or edit images', enabled: true, interface: { displayName: 'Images', shortDescription: 'Make and edit images' } }, { name: 'old-one', description: 'Switched off', enabled: false }], errors: [] }] },
  'app/installed': { apps: [{ id: 'connector_1', runtimeName: 'Google Drive', enabled: true, callable: true }, { id: 'connector_2', runtimeName: 'Slack', enabled: true, callable: false }, { id: 'connector_3', runtimeName: 'AI Command Center', enabled: true, callable: true }] },
  'mcpServerStatus/list': { data: [{ name: 'codex_apps', authStatus: 'oAuth' }, { name: 'figma', authStatus: 'notLoggedIn' }], nextCursor: null },
  'config/read': { config: { model: null, model_provider: null } },
};
export const AGY = [{ enabled: true, name: 'google-workspace', path: '', skills: ['skills/slides/SKILL.md', 'skills/sheets/SKILL.md'], version: '1.2.0' }, { enabled: false, name: 'off', path: '', skills: ['nothing'], version: '1.0.0' }];
export const GROK = { skills: [{ name: 'x-search', description: 'Search posts on X', source: { type: 'user' }, userInvocable: true }, { name: 'inner', description: 'Only for Grok itself', userInvocable: false }], mcpServers: [{ name: 'github', transport: 'stdio' }] };
