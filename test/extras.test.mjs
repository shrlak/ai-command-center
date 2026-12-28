// The skills and connectors of the four AIs: how each tool lists them, when they may be used, and how you call one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SEATS, WORK, app, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs'); startBackground();
await until(async () => (await a.get('chats')).counts.all >= 9 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));
process.env.ACC_FAKE_TALK = '1';
const { claudeExtras, codexExtras, grokExtras, skillHead, skillsNamed, askExtras } = await import('../server/extras.mjs'), { COMMANDS, SERVERS, CODEX, GROK } = await import('../demo/fakes/extras.mjs');
const names = (l) => l.map((x) => x.name), after = (list, k) => list[list.indexOf(k) + 1];

test('Claude Code: your skills, your connectors, and which of their tools only look something up', () => {
  const x = claudeExtras(COMMANDS, SERVERS);
  assert.deepEqual(names(x.skills), ['design:critique', 'docx', 'lab-report'], 'without its own commands and without the prompts of connectors');
  assert.deepEqual(x.connectors, [{ name: 'Gmail', state: 'ready' }, { name: 'Google Calendar', state: 'ready' }, { name: 'Notion', state: 'sign-in' }]);
  assert.deepEqual(x.looks, ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_thread', 'mcp__claude_ai_Google_Calendar__list_events']); assert.deepEqual(x.never, ['mcp__claude_ai_AI_Command_Center']);
  assert.deepEqual(claudeExtras(null, [{ name: 'x', status: 'connected', tools: [{ name: 'a b,Bash(*)', annotations: { readOnly: true } }, { name: 'ok', annotations: {} }, null] }, { status: 'connected' }]).looks, [], 'a tool that doesn’t say it only reads is never let through');
});
test('Codex: skills, apps and services, and settings that lead elsewhere', () => {
  const x = codexExtras(CODEX); assert.deepEqual(names(x.skills), ['imagegen']); assert.deepEqual(x.connectors.map((c) => `${c.name}: ${c.state}`), ['figma: sign-in', 'Google Drive: ready', 'Slack: sign-in']); assert.equal(x.elsewhere, false);
  for (const config of [{ openai_base_url: 'http://127.0.0.1:1' }, { model_provider: 'ollama' }, { model_catalog_json: '/x' }]) assert.equal(codexExtras({ 'config/read': { config } }).elsewhere, true);
  assert.equal(codexExtras({ 'config/read': { config: { model_provider: 'openai' } } }).elsewhere, false);
  assert.deepEqual(codexExtras({ 'app/installed': { error: 'x' }, 'app/list': { data: [{ name: 'Box', isAccessible: true, isEnabled: true }, { name: 'No', isAccessible: false }] } }).connectors, [{ name: 'Box', state: 'ready' }]); assert.deepEqual(codexExtras({}).skills, []);
});
test('Grok and Antigravity: lists, plugins, and the head of a skill file', async () => {
  const x = grokExtras(GROK); assert.deepEqual([names(x.skills), names(x.connectors)], [['x-search'], ['github']]); assert.deepEqual(grokExtras(null), { skills: [], connectors: [] });
  assert.deepEqual(skillHead('---\nname: "a-b"\ndescription: >-\n  Two\n  lines\nother: 1\n---\ntext'), { name: 'a-b', about: 'Two lines' }); assert.deepEqual(skillHead('no head'), { name: '', about: '' });
  const root = path.join(process.env.ACC_AGY_DIR, '..', 'config'); fs.mkdirSync(path.join(root, 'skills', 'solder'), { recursive: true }); fs.writeFileSync(path.join(root, 'skills', 'solder', 'SKILL.md'), '---\nname: solder\ndescription: How to solder\n---\n'); fs.writeFileSync(path.join(root, 'mcp_config.json'), JSON.stringify({ mcpServers: { github: { env: { TOKEN: 'very-secret' } }, old: { disabled: true } } }));
  const g = await askExtras('gemini'); assert.deepEqual(names(g.skills), ['sheets', 'slides', 'solder']); assert.deepEqual(g.connectors, [{ name: 'github', state: 'ready' }, { name: 'old', state: 'off' }]); assert.ok(!JSON.stringify(await a.get('extras')).includes('very-secret'), 'keys stay in their file');
});
test('the page gets all of them, and a list that can’t be read says why and keeps the last one', async () => {
  const x = await until(async () => { const e = await a.get('extras'); return Object.values(e).every((v) => v.at && !v.checking) && e; });
  assert.deepEqual(Object.keys(x), ['claude', 'chatgpt', 'gemini', 'grok']); assert.ok(!('looks' in x.claude)); assert.ok(x.claude.skills.every((s) => s.name && 'about' in s));
  const bin = path.join(a.dir, 'grok-stub.mjs'), { grok } = (await a.get('state')).settings.binPaths; fs.writeFileSync(bin, "console.log('nothing')");
  try { await a.post('settings', { binPaths: { grok: bin } }); const e = await askExtras('grok'); assert.match(e.error, /doesn’t list its skills/); assert.deepEqual(names(e.skills), ['x-search']); } finally { await a.post('settings', { binPaths: { grok } }); await askExtras('grok'); }
});
test('while they talk connectors only look things up, and the last step may use them', async () => {
  const n = a.calls().length, r = await a.idle((await a.post('rooms', { seats: [...SEATS, { provider: 'grok', role: 'researcher' }], lead: 'chatgpt', text: WORK })).id); assert.equal(r.messages.at(-1).stage, 'final');
  const calls = a.calls().slice(n).filter((c) => c.prompt), of = (id) => calls.filter((c) => c.id === id);
  for (const c of of('claude')) { assert.equal(after(c.args, '--allowedTools'), 'Skill,mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_thread,mcp__claude_ai_Google_Calendar__list_events'); assert.equal(after(c.args, '--disallowedTools'), 'mcp__claude_ai_AI_Command_Center'); assert.ok(!c.args.includes('--strict-mcp-config')); assert.match(c.prompt, /Gmail, Google Calendar/); assert.ok(!/Notion/.test(c.prompt), 'one you haven’t signed in to isn’t offered'); }
  assert.equal(after(of('chatgpt')[0].args, '-s'), 'read-only'); assert.ok(!of('chatgpt')[0].args.some((x) => /default_tools_approval_mode/.test(x)));
  const last = of('chatgpt').at(-1); assert.equal(after(last.args, '-s'), 'danger-full-access'); assert.ok(last.args.some((x) => /default_tools_approval_mode="approve"/.test(x))); assert.ok(!last.args.includes('--ignore-user-config')); assert.match(last.prompt, /only if .+ asked for that/);
  for (const c of of('gemini')) assert.ok(!c.args.includes('--dangerously-skip-permissions')); for (const c of of('grok')) assert.ok(c.args.includes('--deny') && !c.args.includes('--tools'));
});
test('without your leave for everything, or with the switch off, groups work without them', async () => {
  for (const [patch, back] of [[{ may: 'edit' }, { may: 'all' }], [{ extras: false }, { extras: true }]]) {
    await a.post('settings', patch); const n = a.calls().length; await a.idle((await a.post('rooms', { seats: SEATS, lead: 'claude', text: WORK })).id); await a.post('settings', back);
    for (const c of a.calls().slice(n).filter((x) => x.prompt)) { assert.ok(!/Gmail|skills and connectors/.test(c.prompt)); if (c.id === 'claude') assert.ok(c.args.includes('--strict-mcp-config') && !/Skill/.test(after(c.args, '--tools'))); if (c.id === 'chatgpt') assert.ok(c.args.includes('--ignore-user-config')); }
  }
});
test('“/name” calls a skill, also in the middle of a message', async () => {
  assert.deepEqual(skillsNamed('Use /lab-report, then /IMAGEGEN. Not a/docx or /nothing', ['claude', 'chatgpt']), ['lab-report', 'imagegen']); assert.deepEqual(skillsNamed('see /etc/hosts', ['claude']), []);
  const n = a.calls().length, r = await a.idle((await a.post('rooms', { seats: SEATS, lead: 'claude', text: `/lab-report ${WORK}` })).id); assert.equal(r.title, WORK.slice(0, r.title.length)); assert.equal(r.messages[0].text, `/lab-report ${WORK}`);
  const prompt = (id) => a.calls().slice(n).find((c) => c.id === id && c.prompt).prompt; assert.match(prompt('claude'), /lab-report/); assert.ok(prompt('claude') !== prompt('chatgpt'));
  // In a chat with Codex itself, a skill is called with “$”.
  const chat = (await a.get('chats?limit=200')).chats.find((c) => c.title === 'Add retry to the sensor upload'), m = a.calls().length; await a.post('chat/say', { id: chat.id, text: '/imagegen a small icon' }); const call = await until(() => a.calls().slice(m).find((c) => c.id === 'chatgpt' && c.prompt)); assert.equal(call.prompt, '$imagegen a small icon');
});
