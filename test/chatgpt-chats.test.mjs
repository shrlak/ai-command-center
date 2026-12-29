// Regular ChatGPT chats, through the official data export in its layouts of 2025 and 2026.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { empty, zip } from './helper.mjs';

const dir = empty(), at = (...p) => path.join(dir, ...p);
const { getChat, listChats, markChat } = await import('../server/store.mjs');
const { have, importFile, importHistory, importJson } = await import('../server/sources/imports.mjs');
const { modelName } = await import('../server/sources/chatgpt-export.mjs');
const { setLooking, syncDownloads } = await import('../server/sources/downloads.mjs');

const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); return file; };
const T = Math.floor(Date.now() / 1000) - 30 * 86_400;
const text = (role, words, more) => ({ author: { role }, content: { content_type: 'text', parts: [words] }, ...more });
/** A chat as today's export holds it: nodes know their parent only, and nothing says who a message is for. */
const chat = (id, messages, more) => {
  const mapping = { root: { id: 'root', message: null, parent: null } };
  let parent = 'root';
  messages.forEach((m, i) => { const key = m.key || `${id}-${i}`; mapping[key] = { id: key, parent: m.parent || parent, message: { id: key, create_time: T + i, metadata: {}, ...m } }; parent = key; });
  return { id, conversation_id: id, title: `Chat ${id}`, create_time: T, update_time: T + 100, current_node: parent, is_archived: false, default_model_slug: 'auto', mapping, ...more };
};
const row = (id) => getChat(`chatgpt-export:${id}`)?.chat, said = (id) => getChat(`chatgpt-export:${id}`).messages.map((m) => `${m.role}: ${m.text}`);

test('title, dates, model and the way back to chatgpt.com', () => {
  importJson([chat('a', [text('user', 'Which beam?'), text('assistant', 'The tube.', { metadata: { model_slug: 'gpt-5-6-thinking' } })])]);
  const c = row('a');
  assert.deepEqual([c.title, c.source, c.provider, c.model, c.url, c.createdAt, c.updatedAt, c.status], ['Chat a', 'chatgpt-export', 'chatgpt', 'GPT-5.6 Thinking', 'https://chatgpt.com/c/a', T * 1000, (T + 1) * 1000, 'quiet']);
  assert.deepEqual(['gpt-4o', 'gpt-4-1-mini', 'gpt-5', 'gpt-4-turbo', 'o3', 'auto', undefined].map(modelName), ['GPT-4o', 'GPT-4.1 Mini', 'GPT-5', 'GPT-4 Turbo', 'o3', undefined, undefined]);
});
test('the branch you last saw, also without a current node or children', () => {
  const turns = [text('user', 'Hi', { key: 'q' }), text('assistant', 'Old answer', { key: 'x1', parent: 'q' }), text('assistant', 'New answer', { key: 'x2', parent: 'q' }), text('user', 'Thanks', { key: 'x3', parent: 'x2' })];
  importJson([chat('b', turns), chat('b1', turns, { current_node: 'x1' }), chat('b2', turns, { current_node: undefined })]);
  assert.deepEqual(said('b'), ['user: Hi', 'assistant: New answer', 'user: Thanks']); assert.deepEqual(said('b1'), ['user: Hi', 'assistant: Old answer']); assert.deepEqual(said('b2'), said('b'));
});
test('voice, images, files and canvas documents read as words; thinking, tools and hidden messages stay out', () => {
  const image = { content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_1', metadata: null }, parts = (...p) => ({ content_type: 'multimodal_text', parts: p });
  importJson([chat('c', [
    text('system', 'Hidden rules'), { author: { role: 'user' }, content: { content_type: 'user_editable_context', user_instructions: 'Be brief' } }, text('user', 'Not shown', { metadata: { is_visually_hidden_from_conversation: true } }),
    { author: { role: 'user' }, content: parts({ content_type: 'audio_transcription', text: 'What’s on this photo?', direction: 'in' }, { content_type: 'real_time_user_audio_video_asset_pointer' }) },
    { author: { role: 'assistant' }, content: parts({ content_type: 'audio_transcription', text: 'A bridge.', direction: 'out' }, { content_type: 'audio_asset_pointer' }) },
    { author: { role: 'user' }, content: parts(image, 'Compare it with this'), metadata: { attachments: [{ id: 'f', name: 'bridge.png' }, { id: 'g', name: 'loads.csv' }] } },
    { author: { role: 'user' }, content: parts(image, image) },
    text('assistant', 'Let me look at it first.'), { author: { role: 'assistant' }, content: { content_type: 'thoughts', thoughts: [{ summary: 'secret' }] } }, { author: { role: 'assistant' }, content: { content_type: 'reasoning_recap', content: 'Thought for 9 seconds' } },
    text('assistant', 'Yours is longer.'),
    { author: { role: 'assistant' }, content: parts(image) },
    // What older exports still hold
    { author: { role: 'assistant' }, recipient: 'web', content: { content_type: 'code', text: 'search("bridges")' } }, { author: { role: 'tool', name: 'web' }, content: { content_type: 'tether_browsing_display', result: 'pages' } },
    { author: { role: 'assistant' }, recipient: 'canmore.create_textdoc', content: { content_type: 'code', text: '{"name":"bridge_report","type":"document","content":"# Report"}' } }, text('tool', 'Successfully created text document', { author: { role: 'tool', name: 'canmore.create_textdoc' } }),
    { author: { role: 'tool', name: 'dalle.text2im' }, recipient: 'all', content: parts(image, image) },
    text('assistant', 'Both are ready.', { recipient: 'all' }), text('assistant', ''),
  ])]);
  assert.deepEqual(said('c'), ['user: What’s on this photo?', 'assistant: A bridge.', 'user: Compare it with this\n\nAttached: bridge.png, loads.csv', 'user: Attached: 2 images', 'assistant: Yours is longer.', 'assistant: Made an image.', 'assistant: Made “bridge report”.\n\n# Report', 'assistant: Made 2 images.', 'assistant: Both are ready.']);
});
test('signs that only chatgpt.com can draw are taken out or put into words', () => {
  const cite = '\uE200cite\uE202turn0search3\uE202turn0search5\uE201', draft = '\uE200widget\uE202w1\uE201';
  importJson([chat('d', [text('user', 'Any news?'),
    text('assistant', `Steel is cheaper ${cite}. See \uE200url\uE202the list\uE202https://example.com/x\uE201 or ask \uE200entity\uE202["turn0business0","Miller Steel"]\uE201.\n\n${draft}\n\n:::writing{variant="email" subject="Offer"}\nDear team,\n:::`, { metadata: { content_references: [{ type: 'grouped_webpages', matched_text: cite, alt: '([a](https://a.b))' }, { type: 'client_defined_widget', matched_text: draft, data: { widget_type: 'writing_block', subject: 'Order', content: 'Two tubes, please.' } }] } }),
    text('assistant', '<box>…</box>', { metadata: { model_dil_v2: { fallbackMarkdown: 'Pick a size: `<escape><</escape> 40 mm`' } } }), text('assistant', 'Old style【12†source】. Done.')])]);
  assert.deepEqual(said('d').slice(1), ['assistant: Steel is cheaper. See [the list](https://example.com/x) or ask Miller Steel.\n\n**Order**\n\nTwo tubes, please.\n\n**Offer**\n\nDear team,', 'assistant: Pick a size: `< 40 mm`', 'assistant: Old style. Done.']);
});
test('archived there is done here, until something new happens or you take it back', () => {
  const turns = [text('user', 'Hi'), text('assistant', 'Hello')], put = (more, extra = []) => importJson([chat('e', [...turns, ...extra], more)]);
  put({ is_archived: true }); assert.equal(row('e').status, 'done');
  markChat('chatgpt-export:e', { done: false }); put({ is_archived: true }); assert.equal(row('e').status, 'quiet');
  put({ is_archived: true, update_time: T + 200 }); assert.equal(row('e').status, 'done');
  put({ update_time: T + 300 }); assert.equal(row('e').status, 'quiet');
  markChat('chatgpt-export:e', { done: true }); put({ update_time: T + 300 }); assert.equal(row('e').status, 'done', 'your own mark stays');
});
test('a zip: every numbered file is read, nothing else is opened, and a later export adds only what’s new', async () => {
  const one = (n) => chat(`z${n}`, [text('user', `Question ${n}`), text('assistant', 'Answer')], { conversation_template_id: 'g-p-1', gizmo_id: 'g-p-1' });
  const file = zip(at('x', 'export.zip'), { 'index.html': '<html>', 'export_manifest.json': 'not read', 'user.json': 'not read', 'library_files.json': 'not read', 'conversation_asset_file_names.json': 'not read', 'file-1.dat': Buffer.alloc(2 ** 20), 'conversations-000.json': [one(0), one(1)], 'conversations-001.json': [one(2)], '__MACOSX/._conversations-000.json': 'not read' });
  assert.deepEqual(await importFile(file), { chatgpt: 3, claude: 0, gemini: 0, grok: 0, added: 3, changed: 0 });
  assert.equal(row('z1').project, null, 'the export holds no names of projects');
  const longer = chat('z1', [text('user', 'Question 1'), text('assistant', 'Answer'), text('user', 'More')], { update_time: T + 900 });
  assert.deepEqual(await importFile(zip(at('x', 'export (1).zip'), { 'conversations-000.json': [one(0), longer], 'conversations-001.json': [one(2), one(3)] })), { chatgpt: 4, claude: 0, gemini: 0, grok: 0, added: 1, changed: 1 });
  assert.equal((await importFile(file)).changed, 0); assert.equal(said('z1').at(-1), 'user: More');
  assert.equal(have().chatgpt.upTo, (T + 900) * 1000);
});
test('the export from OpenAI’s privacy page: a zip with zips in it', async () => {
  const inner = zip(at('x', 'inner.zip'), { 'conversations-000.json': [chat('p1', [text('user', 'From inside')])] });
  const other = Buffer.from('not a zip, and not opened');
  const n = await importFile(zip(at('x', 'privacy.zip'), { 'report.html': '<html>', 'User Online Activity/Ads__1-ads-0001.zip': other, 'User Online Activity/Conversations__1-chatgpt-0001.zip': fs.readFileSync(inner), 'User Online Activity/Files__1-files-0001.zip': other }));
  assert.equal(n.chatgpt, 1); assert.deepEqual(said('p1'), ['user: From inside']);
  assert.ok(!fs.readdirSync(process.env.ACC_HOME).some((f) => f.startsWith('part-')));
});
test('Downloads: finds it zipped or unpacked, with thousands of pictures next to it', async () => {
  const folder = at('downloads', 'ChatGPT export');
  write(path.join(folder, 'conversations-000.json'), [chat('w1', [text('user', 'Unpacked')])]); write(path.join(folder, 'index.html'), '<html>'); write(path.join(folder, 'export_manifest.json'), '{}');
  for (let i = 0; i < 4000; i++) fs.writeFileSync(path.join(folder, `file-${i}.dat`), '');
  zip(at('downloads', 'a1b2c3-2026-12-24.zip'), { 'conversations-000.json': [chat('w2', [text('user', 'Zipped')])], 'file-1.dat': 'x' });
  fs.mkdirSync(at('downloads', 'Privacy export', 'User Online Activity'), { recursive: true });
  zip(at('downloads', 'Privacy export', 'User Online Activity', 'Conversations__1-chatgpt-0001.zip'), { 'conversations-000.json': [chat('w3', [text('user', 'Half unpacked')])] });
  await new Promise((r) => setTimeout(r, 2100));
  await setLooking(true); await syncDownloads();
  assert.deepEqual(['w1', 'w2', 'w3'].map((id) => said(id)[0]), ['user: Unpacked', 'user: Zipped', 'user: Half unpacked']);
  assert.equal(importHistory().length, 3); assert.ok(listChats({ provider: 'chatgpt' }).counts.all >= 12);
});
