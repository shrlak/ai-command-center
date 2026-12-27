// Grok's website chats: the export from xAI, the chats with Grok in X's archive, and what comes in while you chat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { app, tmp } from './helper.mjs';

const a = await app();
const { importFile, importFolder, importJson, looksLikeExport } = await import('../server/sources/imports.mjs'), { grokName } = await import('../server/sources/grok-export.mjs'), { q } = await import('../server/db.mjs');
const { setLooking, syncDownloads } = await import('../server/sources/downloads.mjs');
const T = Date.UTC(2026, 7, 14, 7, 30), iso = (t) => new Date(t).toISOString(), at = (t) => ({ $date: { $numberLong: String(t) } });
/** A message as xAI stores it: [id, who, text, id of the one before, more] */
const said = (...list) => list.map(([id, who, message, from, more], i) => ({ response: { _id: id, sender: who, message, create_time: at(T + i * 60_000), ...(from && { parent_response_id: from }), ...more }, share_link: null }));
const chat = (id, title, responses, more) => ({ conversation: { id, title, create_time: iso(T), modify_time: iso(T + 1000), ...more }, responses });
const texts = (id) => q('SELECT role, text FROM messages WHERE chat_id = ? ORDER BY seq').all(`grok-export:${id}`).map((m) => `${m.role === 'user' ? 'you' : 'grok'}: ${m.text}`);
const row = (id) => q('SELECT * FROM chats WHERE id = ?').get(`grok-export:${id}`);
/** The export as it's sent: one folder deep in others, next to files that are nobody's business. */
const SECRET = '{"sessions":[{"ip":"192.0.2.1"}]}', USER = '3f0c8a52-0000-4000-8000-00000000000a';
const unpack = (dir, data) => { const to = path.join(dir, 'ttl', '30d', 'export_data', USER); fs.mkdirSync(path.join(to, 'prod-mc-asset-server', 'a1'), { recursive: true }); fs.writeFileSync(path.join(to, 'prod-grok-backend.json'), typeof data === 'string' ? data : JSON.stringify(data)); fs.writeFileSync(path.join(to, 'prod-mc-auth-mgmt-api.json'), SECRET); fs.writeFileSync(path.join(to, 'prod-mc-billing.json'), '{"balance":1}'); fs.writeFileSync(path.join(to, 'prod-mc-asset-server', 'a1', 'content'), 'x'); return to; };
/** A zip without compression, for a few small files. */
function zip(file, entries) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const local = [], central = []; let pos = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    local.push(h, n, d); central.push(c, n); pos += 30 + n.length + d.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(pos, 16);
  fs.writeFileSync(file, Buffer.concat([...local, dir, end]));
}

test('Grok export: a chat with its title, dates, model and address, and only what was said', () => {
  const n = importJson({ conversations: [chat('g1', 'Quicksort vs mergesort', said(['a', 'human', 'Compare quicksort and mergesort.'], ['b', 'ASSISTANT', 'Both run in O(n log n) on average.', 'a', { model: 'grok-4-1-fast', thinking_trace: 'secret thoughts', agent_thinking_traces: [{ thinking_trace: 'more' }], steps: [{ tagged_text: 'x' }], web_search_results: [{ url: 'https://example.com' }] }]))] });
  assert.equal(n.grok, 1); assert.equal(n.added, 1);
  assert.deepEqual(texts('g1'), ['you: Compare quicksort and mergesort.', 'grok: Both run in O(n log n) on average.']);
  const c = row('g1'); assert.deepEqual([c.title, c.model, c.url, c.provider, c.source], ['Quicksort vs mergesort', 'Grok 4.1 Fast', 'https://grok.com/c/g1', 'grok', 'grok-export']);
  assert.equal(c.created_at, T); assert.equal(c.updated_at, T + 60_000, 'the newest message counts, also when the chat’s own date is older');
  assert.deepEqual(['grok-3', 'grok-4.7', 'grok-9-heavy', 'auto', null].map(grokName), ['Grok 3', 'Grok 4.7', 'Grok 9 Heavy', undefined, undefined]);
});

test('Grok export: the branch you last saw, and nothing lost where the export says too little', () => {
  const tree = said(['a', 'human', 'First'], ['b', 'assistant', 'Old answer', 'a'], ['c', 'human', 'After the old one', 'b'], ['d', 'assistant', 'New answer', 'a'], ['e', 'human', 'After the new one', 'd'], ['f', 'assistant', 'Fine', 'e']);
  const plain = said(['a', 'human', 'One'], ['b', 'grok-3', 'Two'], ['c', 'human', 'Three'], ['d', 'assistant', 'Four', 'c']), anew = said(['a', 'human', 'Typo'], ['b', 'assistant', 'What?', 'a'], ['c', 'human', 'Better'], ['d', 'assistant', 'Yes', 'c']);
  importJson({ conversations: [chat('t1', 'Newest', tree), chat('t2', 'Picked', tree, { leaf_response_id: 'b' }), chat('t3', 'Old and plain', plain), chat('t4', 'First message anew', anew), chat('t5', 'Spoken', tree, { media_types: ['audio'] }), chat('t6', 'In a circle', said(['a', 'human', 'A', 'b'], ['b', 'assistant', 'B', 'a']))] });
  const only = (id) => texts(id).map((t) => t.split(': ')[1]);
  assert.deepEqual(only('t1'), ['First', 'New answer', 'After the new one', 'Fine']); assert.deepEqual(only('t2'), ['First', 'Old answer', 'After the old one']);
  assert.deepEqual(only('t3'), ['One', 'Two', 'Three', 'Four']); assert.deepEqual(only('t4'), ['Better', 'Yes']); assert.equal(only('t5').length, 6); assert.equal(only('t6').length, 2);
});

test('Grok export: sources disappear, pictures and files are named, a window of its own is part of the reply', () => {
  const card = (id, kind, type) => `<grok:render card_id="${id}" card_type="${kind}" type="${type}"><argument name="n">1</argument></grok:render>`;
  importJson({ conversations: [chat('p1', 'Cards', said(
    ['a', 'human', 'Look at these', null, { file_attachments: ['u1', 'u2'] }], ['b', 'assistant', `It rained ${card('s', 'citation_card', 'render_inline_citation')}. Then${card('s', 'citation_card', 'render_inline_citation')} it stopped [](grok_render_citation_card_json={"cardIds":["s"]}).\n\n| a | b |\n| :- | :- |\n\nfor (;;) x[1 :2]`, 'a'],
    ['c', 'human', 'Draw it', 'b'], ['d', 'assistant', '', 'c', { generated_image_urls: ['users/1/a.jpg', 'users/1/b.jpg'] }], ['e', 'human', 'As a table', 'd'], ['f', 'assistant', `Here it is.\n${card('t', '', 'render_file')}`, 'e', { card_attachments_json: ['{"id":"t","cardType":"rendered_file_card","file_name":"rain.xlsx"}', 'broken'] }],
    ['g', 'human', 'As a page', 'f'], ['h', 'assistant', 'Done.\n\n<xaiArtifact artifact_id="1" title="Rain page" contentType="text/html">\n<p>Rain</p>\n</xaiArtifact>', 'g'], ['i', 'human', 'An unfinished tag <grok:render x', 'h'], ['j', 'assistant', 'An unfinished one <grok:render card_id="s"', 'i']))] });
  assert.deepEqual(texts('p1'), ['you: Look at these\n\nAttached: 2 files', 'grok: It rained. Then it stopped.\n\n| a | b |\n| :- | :- |\n\nfor (;;) x[1 :2]', 'you: Draw it', 'grok: Made 2 images.', 'you: As a table', 'grok: Here it is.\n\nMade “rain.xlsx”.', 'you: As a page', 'grok: Done.\n\n**Rain page**\n\n```html\n<p>Rain</p>\n```', 'you: An unfinished tag <grok:render x', 'grok: An unfinished one <grok:render card_id="s"']);
});

test('Grok export: private chats stay private, projects and Imagine come along', async () => {
  const post = (id, prompt, type, min, link = `https://grok.com/imagine/post/${id}`) => ({ id, original_prompt: prompt, media_type: type, create_time: iso(T + min * 60_000), link });
  const n = importJson({ conversations: [chat('v1', 'Private', said(['a', 'human', 'Hush']), { temporary: true }), chat('v2', 'In a project', said(['a', 'human', 'Hi']), { project_id: 'p1' }), chat('v3', 'Listed by the project', said(['a', 'human', 'Ho']))],
    projects: [{ id: 'p1', name: 'Newsletter', custom_personality: 'Short and friendly.', conversation_ids: ['v3'] }, { id: 'p2', name: 'Empty one' }, { what: 1 }], tasks: [{ id: 'x', name: 'Every morning' }],
    media_posts: [post('m2', 'The same in the rain', 'video', 5), post('m1', 'A bike made of glass', 'image', 0), post('m3', '', 'image', 200, 'javascript:alert(1)')] });
  assert.equal(n.grok, 4); assert.equal(row('v1'), undefined);
  assert.deepEqual([row('v2').project_key, row('v3').project_key], ['grok:p1', 'grok:p1']);
  const { projects } = await a.get('state'), mine = projects.filter((p) => p.kind === 'grok'); assert.deepEqual(mine.map((p) => [p.name, p.chats]).sort(), [['Empty one', 0], ['Newsletter', 2]]);
  const d = await a.get(`project?id=${mine.find((p) => p.chats).id}`); assert.equal(d.text.instructions, 'Short and friendly.'); assert.equal(d.url, 'https://grok.com/project/p1');
  assert.deepEqual(texts('imagine-m1'), ['you: A bike made of glass', 'grok: Made an image. [Open it in Grok](https://grok.com/imagine/post/m1)', 'you: The same in the rain', 'grok: Made a video. [Open it in Grok](https://grok.com/imagine/post/m2)']);
  assert.deepEqual(texts('imagine-m3'), ['grok: Made an image.']); assert.equal(row('imagine-m3').title, 'Imagine');
});

test('Grok export: the same again changes nothing, a later one adds what’s new, an older one takes nothing away', () => {
  const one = [['a', 'human', 'One'], ['b', 'assistant', 'Two', 'a']], more = [...one, ['c', 'human', 'Three', 'b']], from = (l) => ({ conversations: [chat('s1', 'Again', said(...l))] });
  importJson(from(one)); let n = importJson(from(one)); assert.deepEqual([n.added, n.changed], [0, 0]);
  n = importJson(from(more)); assert.deepEqual([n.added, n.changed], [0, 1]); importJson(from(one)); assert.equal(texts('s1').length, 3);
});

test('Grok export: the zip and the folder it unpacks to, and only the one file with chats is opened', async () => {
  const dir = tmp(), data = { user: { conversations: [{ conversation: { id: 'no' }, responses: [] }] }, 'od"d': ['x', [1]], conversations: [chat('z1', 'Umlaute äöü and "quotes" ] }', said(['a', 'human', 'Straße 🚲 \\ "]}'])), chat('z2', 'Second', said(['a', 'human', 'Hi']))], media_posts: [], tasks: [{ conversations: [1] }] };
  const to = unpack(dir, data), names = fs.readdirSync(dir, { recursive: true }).filter((n) => fs.statSync(path.join(dir, n)).isFile());
  assert.equal(looksLikeExport(names), 'sure');
  const opened = [], open = fs.createReadStream; fs.createReadStream = (f, ...x) => { opened.push(path.basename(String(f))); return open(f, ...x); };
  try { assert.equal((await importFolder(dir, names)).grok, 2); } finally { fs.createReadStream = open; }
  assert.deepEqual(opened, ['prod-grok-backend.json']); assert.deepEqual(texts('z1'), ['you: Straße 🚲 \\ "]}']); assert.equal(row('no'), undefined);
  zip(path.join(dir, 'x.zip'), [['ttl/30d/export_data/u/prod-mc-auth-mgmt-api.json', SECRET], ['ttl/30d/export_data/u/prod-grok-backend.json', JSON.stringify({ conversations: [chat('z3', 'Zipped', said(['a', 'human', 'Hello']))] })]]);
  assert.equal((await importFile(path.join(dir, 'x.zip'), { sure: true })).grok, 1);
  assert.equal((await importFile(path.join(to, 'prod-grok-backend.json'))).grok, 2, 'the file alone');
  await assert.rejects(importFile(path.join(to, 'prod-mc-auth-mgmt-api.json')), /holds no chats/);
  fs.writeFileSync(path.join(to, 'prod-grok-backend.json'), JSON.stringify(data).slice(0, -60)); await assert.rejects(importFolder(dir, names), /isn’t complete/);
});

test('Grok export: pieces of any size give the same chats', async () => {
  const dir = tmp(), file = path.join(dir, 'prod-grok-backend.json'), open = fs.createReadStream;
  fs.writeFileSync(file, JSON.stringify({ media_posts: [], conversations: Array.from({ length: 4 }, (_, i) => chat(`k${i}`, `Näme ${i}`, said(['a', 'human', `{"[ü${i}\\`])))}));
  for (const size of [1, 7, 64]) {
    q("DELETE FROM chats WHERE id LIKE 'grok-export:k%'").run(); q("DELETE FROM messages WHERE chat_id LIKE 'grok-export:k%'").run();
    fs.createReadStream = (f, o) => (String(f) === file ? Readable.from((function* () { const b = fs.readFileSync(file); for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size); })()) : open(f, o));
    try { assert.equal((await importFile(file)).grok, 4); } finally { fs.createReadStream = open; }
    assert.deepEqual(texts('k3'), ['you: {"[ü3\\']); assert.equal(row('k2').title, 'Näme 2');
  }
});

test('X’s archive: the chats with Grok inside X, and nothing else of it', async () => {
  const item = (chatId, sender, message, min, more) => ({ grokChatItem: { accountId: '1', chatId, sender, message, createdAt: iso(T + min * 60_000), ...more } }), dir = tmp(), js = (name, x) => `window.YTD.${name}.part0 = ${JSON.stringify(x)}`;
  zip(path.join(dir, 'twitter-2026.zip'), [['data/tweets.js', js('tweets', [{ tweet: { full_text: 'Hi' } }])], ['data/direct-messages.js', 'broken ['], ['data/grok-chat-item.js', js('grok_chat_item', [item('77', 'Agent', 'It’s a meme.', 1), item('77', 'User', 'Explain this post', 0), item('78', { name: 'User' }, 'Draw a cat', 5), item('78', { name: 'Agent' }, '', 6, { attachments: [{ id: 'q' }] })])]]);
  const n = await importFile(path.join(dir, 'twitter-2026.zip'), { sure: true }); assert.equal(n.grok, 2);
  assert.deepEqual(texts('x-77'), ['you: Explain this post', 'grok: It’s a meme.']); assert.deepEqual(texts('x-78'), ['you: Draw a cat', 'grok: Made a file.']);
  assert.equal(row('x-77').title, 'Explain this post'); assert.equal(row('x-77').url, 'https://x.com/i/grok?conversation=77');
});

test('Downloads: Grok’s export is found as the folder that Safari makes of it', async () => {
  const down = process.env.ACC_DOWNLOADS = tmp(), now = Date.now(); unpack(down, { conversations: [chat('d1', 'From Downloads', said(['a', 'human', 'Hi']))] });
  await setLooking(true); const real = Date.now; Date.now = () => now + 60_000; // a folder that was just written may still be filling up
  try { assert.equal(await syncDownloads(), 1); } finally { Date.now = real; }
  assert.equal(row('d1').title, 'From Downloads'); assert.ok((await a.get('imports')).have.grok.chats > 0);
  assert.equal((await a.get('chats?limit=200&provider=grok&kind=regular')).chats.some((c) => c.id === 'grok-export:d1'), true); await setLooking(false);
});

test('Grok shows up as an AI in use, and a chat from grok.com goes on in the app', async () => {
  const { providers } = await a.get('state'); assert.equal(providers.grok.here, true);
  const d = await a.get('chat?id=grok-export:g1'); assert.equal(d.chat?.provider ?? d.provider, 'grok');
});
