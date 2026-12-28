// Who speaks next in a group, what each AI reads, and which tools it has in which step. No server and no AI needed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { empty } from './helper.mjs';

empty();
const { nextSpeaker, logOf } = await import('../server/rooms.mjs');
const seats = ['claude', 'chatgpt', 'gemini'].map((provider) => ({ provider }));
/** “claude:opening text”, in the order they were said. The first message is yours. */
const talk = (...lines) => lines.map((l, i) => { const [, author, stage, text] = /^(\w+)(?::(\w+))? ?(.*)$/s.exec(l); return { id: i + 1, author, stage: stage || null, text: text || (stage === 'pass' ? '' : `Message ${i + 1}`), status: 'done', kind: 'message' }; });
const next = (messages, out) => nextSpeaker({ seats, messages }, 1, out);
const FIRST = ['you', 'claude:opening', 'chatgpt:opening', 'gemini:opening'];

test('whoever has been quiet longest speaks next, and only if there’s something new to read', () => {
  assert.equal(next(talk(...FIRST)), 'claude');
  assert.equal(next(talk(...FIRST, 'claude:discussion')), 'chatgpt');
  assert.equal(next(talk(...FIRST, 'claude:discussion', 'chatgpt:pass', 'gemini:pass')), null, 'the others had nothing to add to it, so it’s over');
  assert.equal(next(talk(...FIRST, 'claude:pass', 'chatgpt:discussion', 'gemini:pass')), 'claude', 'something new brings back someone who had passed');
  assert.equal(next(talk(...FIRST, 'claude:pass', 'chatgpt:pass', 'gemini:pass')), null);
  assert.equal(next(talk(...FIRST, 'claude:pass', 'chatgpt:pass', 'gemini:pass', 'you And the price?')), 'claude', 'you are always heard');
});
test('someone asked by name comes first, but two can’t shut out the third', () => {
  assert.equal(next(talk(...FIRST, 'claude:discussion @Gemini is 250 ms right?')), 'gemini');
  assert.equal(next(talk(...FIRST, 'claude:discussion That settles it. Gemini, is 250 ms right?')), 'gemini');
  assert.equal(next(talk(...FIRST, 'claude:discussion Gemini’s number settles it.')), 'chatgpt', 'talking about someone isn’t asking them');
  const two = [...FIRST]; let chatgpt = 0;
  for (let i = 0; i < 24; i++) { const p = next(talk(...two)); if (p === 'chatgpt') chatgpt++; two.push(`${p}:discussion ${p === 'claude' ? '@Gemini and?' : p === 'gemini' ? '@Claude and?' : 'I see.'}`); }
  assert.ok(chatgpt >= 2, `ChatGPT spoke ${chatgpt} times`);
});
test('someone whose plan is used up is left out, and what was cut off is said again', () => {
  assert.equal(next(talk(...FIRST), (p) => p === 'claude'), 'chatgpt');
  const cut = talk(...FIRST, 'claude:discussion'); Object.assign(cut.at(-1), { status: 'failed', text: '', detail: { limit: true } });
  assert.equal(next(cut), 'claude');
  assert.equal(next(talk(...FIRST, 'claude:pass', 'chatgpt:pass', 'gemini:pass'), () => true), null);
});
test('a long talk keeps all of your messages and the newest of theirs', () => {
  const rows = talk('you The task.', ...Array.from({ length: 80 }, (_, i) => `${['claude', 'gemini'][i % 2]}:discussion ${`${i} `.repeat(600)}`), 'you One more thing.', 'claude:discussion Last word.'), log = logOf(rows, 'Sam');
  assert.ok(log.length < 70_000, `${log.length}`); assert.match(log, /^\[Sam\]\nThe task\.\n\n\(\d+ earlier messages left out here, because the conversation is long\)\n\n\[/); assert.match(log, /\[Sam\]\nOne more thing\.\n\n\[Claude\]\nLast word\.$/);
  assert.equal(logOf(rows.slice(0, 3), 'Sam').includes('left out'), false);
});
