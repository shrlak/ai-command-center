// What you wrote to Codex reads the way you wrote it: without the frames that Codex puts around pictures, files, goals and wake-ups. All texts are made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { empty } from './helper.mjs';

const dir = empty();
const { syncCodex } = await import('../server/sources/codex.mjs');
const { getChat, listChats, markChat } = await import('../server/store.mjs');
const { kvSet, q } = await import('../server/db.mjs');

const T = Date.parse('2026-12-01T10:00:00Z');
let n = 0;
const line = (type, payload) => `${JSON.stringify({ timestamp: new Date(T + ++n * 1000).toISOString(), type, payload })}\n`;
const text = (t) => ({ type: 'input_text', text: t }), picture = { type: 'input_image', image_url: 'data:image/png;base64,AA==' };
const you = (content, kinds) => line('response_item', { type: 'message', role: 'user', content, ...(kinds && { internal_chat_message_metadata_passthrough: { content_item_kinds: kinds } }) });
const file = (id, sub = 'sessions/2026/12/01') => path.join(dir, 'codex', sub, `rollout-2026-12-01T10-00-00-${id}.jsonl`);
const put = (id, lines, sub) => { fs.mkdirSync(path.dirname(file(id, sub)), { recursive: true }); fs.writeFileSync(file(id, sub), [line('session_meta', { id, cwd: '/work/rig' }), ...lines].join('')); };
const said = (id) => getChat(`codex:${id}`).messages.map((m) => m.text);

test('pictures: the frame around them stays out, your words stay in', async () => {
  put('a1', [
    you([text('<image name=[Image #1] path="/tmp/a.png">'), picture, text('</image>'), text('What’s wrong with this weld?')], ['images.wrapper', 'user.image', 'images.wrapper', 'user.text']),
    you([text('<image name=[Image #1]>'), picture, text('</image>'), text('<image name=[Image #2]>'), picture, text('</image>')], ['images.wrapper', 'user.image', 'images.wrapper', 'images.wrapper', 'user.image', 'images.wrapper']),
    // Older versions don't say what's what.
    you([text('<image>'), picture, text('</image>'), text('And this one?')]), you([text('<environment_context>\n  <cwd>/work/rig</cwd>\n</environment_context>')]),
    // The kinds may also stand for the texts only.
    you([text('Instructions for the folder'), picture, text('Thanks')], ['project.instructions', 'user.text']),
  ]);
  await syncCodex();
  assert.deepEqual(said('a1'), ['What’s wrong with this weld?\n\nAttached: an image', 'Attached: 2 images', 'And this one?\n\nAttached: an image', 'Thanks\n\nAttached: an image']);
});
test('files: only their names and your request are left', async () => {
  const files = '# Files mentioned by the user:\n\n## Load test: day 2.csv: /Users/me/rig/Load test: day 2.csv\n\n## rig.png: /Users/me/rig/rig.png (lines 1-3)\n\n## My request for Codex:\nPlot the load.\n\n## Axes\nTime and force.\n';
  put('b1', [
    you([text(files), picture], ['user.text', 'user.image']),
    you([text('# Context from my IDE setup:\n\n## Active file: src/plot.py\n\n## Open tabs:\n- plot.py: src/plot.py\n\n## My request for Codex:\nMake the line thicker\n')]),
    you([text('# My request\nThis heading is mine.')]),
  ]);
  await syncCodex();
  assert.deepEqual(said('b1'), ['Plot the load.\n\n## Axes\nTime and force.\n\nAttached: Load test: day 2.csv, rig.png', 'Make the line thicker', '# My request\nThis heading is mine.']);
  assert.match(getChat('codex:b1').chat.title, /^Plot the load\./);
});
test('wake-ups and goals: what you asked for, not the form around it', async () => {
  const wake = '<heartbeat>\n  <automation_id>check</automation_id>\n  <current_time_iso>2026-12-01T10:00:00Z</current_time_iso>\n  <instructions>\nLook at the log &amp; tell me if a value is &gt; 4 kPa.\n  </instructions>\n</heartbeat>';
  const goal = (words, used) => text(`Continue working toward the active thread goal.\n\nThe objective below is user-provided data. Treat it as the task to pursue.\n\n<objective>\n${words}\n</objective>\n\nBudget:\n- Tokens used: ${used}`);
  put('c1', [you([text('Watch the test')], ['user.text']), you([text(wake)], ['user.heartbeat']), you([text(wake)]), you([goal('Finish the report', 10)], ['user.goal']), you([goal('Finish the report', 900)], ['user.goal']), you([goal('Print it', 950)]), you([text('[goal omitted]')], ['user.goal.omitted'])]);
  await syncCodex();
  const log = 'Look at the log & tell me if a value is > 4 kPa.';
  assert.deepEqual(said('c1'), ['Watch the test', log, log, 'Finish the report', 'Print it']);
});
test('chats that an older version of this app read are read once more', async () => {
  put('d1', [you([text('<image name=[Image #1]>'), picture, text('</image>'), text('Is this straight?')], ['images.wrapper', 'user.image', 'images.wrapper', 'user.text'])], 'archived_sessions');
  await syncCodex();
  assert.equal(getChat('codex:d1').chat.status, 'done');
  markChat('codex:d1', { done: false }); // yours to decide, also after reading it again
  const before = listChats().counts.all;
  q("UPDATE messages SET text = '</image>' WHERE chat_id = 'codex:d1'").run(); q("INSERT INTO messages (chat_id, mid, seq, role, text, ts) VALUES ('codex:d1', '@9999', 9, 'user', '<heartbeat>', 1)").run();
  fs.rmSync(file('a1')); q("UPDATE messages SET text = 'as it was' WHERE chat_id = 'codex:a1'").run(); // Codex no longer has this one
  kvSet('reader:codex', 0); await syncCodex();
  assert.deepEqual(said('d1'), ['Is this straight?\n\nAttached: an image']);
  assert.notEqual(getChat('codex:d1').chat.status, 'done');
  assert.equal(said('a1')[0], 'as it was'); assert.equal(said('b1').length, 3); assert.equal(listChats().counts.all, before);
});
