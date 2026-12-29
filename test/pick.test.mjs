// Which model answers next: what the page shows, and what the tool is told. Both come from the same few lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHATGPT, CLAUDE, GEMINI } from '../demo/fakes/models.mjs';
import { empty } from './helper.mjs';
import { find, next, readable, worthKeeping } from '../server/pick.mjs';

empty();
const { agyModelList, claudeModelList, codexModelList } = await import('../server/models.mjs');
const LIST = { claude: claudeModelList(CLAUDE, { opus: 'medium', fable: 'high', sonnet: 'medium', haiku: 'medium', 'claude-opus-9-5': 'high' }), chatgpt: codexModelList(CHATGPT), gemini: agyModelList(GEMINI) };
/** “Opus 9.6 High | --model opus --effort high”: the label, then what goes to the tool. */
const say = (ai, picked, noted) => { const n = next(ai, LIST[ai], picked, noted); return `${[n.name, n.levelName].filter(Boolean).join(' ')} | ${[n.say.model, n.say.level].filter(Boolean).join(' ')}`.trim(); };
const all = (ai, table) => { for (const [expected, picked, noted, why] of table) assert.equal(say(ai, picked, noted), expected, why || JSON.stringify([picked, noted])); };

test('Claude: the usual one needs no words, and a chat keeps its model but has to be told its level', () => {
  all('claude', [
    ['Opus 9.6 Medium |', null, null],
    ['Opus 9.6 High | high', { level: 'high' }, null],
    ['Sonnet 9.6 Medium | sonnet medium', { model: 'sonnet' }, null],
    ['Sonnet 9.6 Max | sonnet max', { model: 'sonnet', level: 'max' }, null],
    ['Opus 9.6 High | high', null, { model: 'claude-opus-9-6', level: 'high' }],
    ['Fable 9.2 High | high', null, { model: 'claude-fable-9-2', level: null }, 'no level noted: the recommended one'],
    ['Opus 9.6 Low | low', { level: 'low' }, { model: 'claude-opus-9-6', level: 'high' }],
    ['Haiku 9.5 Medium | haiku medium', { model: 'haiku' }, { model: 'claude-opus-9-6', level: 'high' }, 'another model starts with its own level'],
    ['Haiku 8.5 | claude-haiku-8-5', { model: 'claude-haiku-8-5', level: 'high' }, null, 'no level where there is none'],
    ['Haiku 8.5 |', null, { model: 'claude-haiku-8-5', level: null }],
    ['Opus 8.8 High | high', null, { model: 'claude-opus-8-8', level: 'high' }, 'a model from Terminal that’s on no list stays'],
    ['Opus 8.8 | claude-opus-8-8', { model: 'claude-opus-8-8' }, null],
    ['Opus 9.6 Medium | opus medium', { model: 'Opus 9.6' }, null, 'typed in as text by an older version'],
    ['Opus 9.6 Medium | opus medium', { model: ' claude opus 9.6 ' }, null],
    ['Opus 9.6 Medium | medium', null, { model: null, level: null }, 'a chat without an answer so far'],
  ]);
  assert.equal(next('claude', [{ id: 'opus', name: 'Opus' }], null, null).name, '', 'which one is usual, nobody knows');
});

test('ChatGPT: model and level always go together, and a model that’s gone is replaced by the usual one', () => {
  all('chatgpt', [
    ['GPT-9.6 Medium |', null, null],
    ['GPT-9.6 High | gpt-9.6 high', { level: 'high' }, null],
    ['GPT-9.6 Mini Low | gpt-9.6-mini low', { model: 'gpt-9.6-mini' }, null],
    ['GPT-9.6 Mini Low | gpt-9.6-mini low', { model: 'gpt-9.6-mini', level: 'xhigh' }, null, 'a level it doesn’t have'],
    ['GPT-9.4 High |', null, { model: 'gpt-9.4', level: 'high' }, 'Codex keeps both by itself'],
    ['GPT-9.4 Low | gpt-9.4 low', { level: 'low' }, { model: 'gpt-9.4', level: 'high' }],
    ['GPT-9.4 Medium |', null, { model: 'gpt-9.4', level: null }],
    ['GPT-9.6 Medium | gpt-9.6 medium', null, { model: 'gpt-9.1-codex', level: 'high' }, 'no longer offered'],
    ['GPT-9.6 High | gpt-9.6 high', { level: 'high' }, { model: 'other:local', level: null }],
  ]);
  assert.deepEqual(next('chatgpt', [], null, { model: 'gpt-9.1-codex', level: 'high' }).say, { model: '', level: '' }, 'without a list nothing is said');
  assert.equal(next('chatgpt', [], null, { model: 'gpt-9.1-codex', level: 'high' }).name, 'GPT-9.1 Codex');
});

test('Gemini: always one exact name that holds the level', () => {
  all('gemini', [
    ['Neon High | gemini-9-neon-high', null, null],
    ['Neon Low | gemini-9-neon-low', { level: 'low' }, null],
    ['Carbon Medium | gemini-9-carbon-medium', { model: 'gemini-9-carbon' }, null],
    ['Carbon High | gemini-9-carbon-high', { model: 'gemini-9-carbon', level: 'high' }, null],
    ['Carbon High | gemini-9-carbon-high', { model: 'gemini-9-carbon-high' }, null, 'as an older version kept it'],
    ['Helium Low | gemini-9-helium-low', null, { model: 'gemini-9-helium-low', level: null }],
    ['Helium High | gemini-9-helium-high', { level: 'high' }, { model: 'gemini-9-helium-low', level: null }],
    ['Orchestrator (Neon) | gemini-pro-orchestrator', { model: 'gemini-pro-orchestrator', level: 'high' }, null],
    ['Neon High | gemini-9-neon-high', null, { model: 'gemini-8-argon-low', level: null }, 'no longer offered'],
  ]);
  assert.equal(next('gemini', LIST.gemini, { level: 'low' }, null).real, 'gemini-9-neon-low');
});

test('a choice that changes nothing isn’t kept, so the chat follows its tool', () => {
  const keep = (ai, picked, noted) => worthKeeping(ai, LIST[ai], picked, noted);
  assert.equal(keep('claude', { model: 'opus', level: 'medium' }, null), null);
  assert.equal(keep('claude', { model: 'Opus 9.6' }, null), null);
  assert.equal(keep('claude', {}, null), null);
  assert.deepEqual(keep('claude', { model: 'opus', level: 'high' }, null), { model: 'opus', level: 'high' });
  assert.equal(keep('claude', { model: 'opus', level: 'high' }, { model: 'claude-opus-9-6', level: 'high' }), null, 'the chat itself says so by now');
  assert.deepEqual(keep('claude', { model: 'opus' }, { model: 'claude-sonnet-9-6', level: 'high' }), { model: 'opus', level: '' });
  assert.deepEqual(keep('claude', { model: 'claude-opus-8-8' }, null), { model: 'claude-opus-8-8', level: '' });
  assert.deepEqual(keep('chatgpt', { model: 'gpt-9.6-mini', level: 'max' }, null), { model: 'gpt-9.6-mini', level: '' }, 'a level it doesn’t have');
  assert.deepEqual(keep('gemini', { model: 'gemini-9-carbon-high' }, null), { model: 'gemini-9-carbon', level: 'high' }, 'the old way to write it');
  assert.equal(keep('gemini', { model: 'gemini-9-neon-high' }, null), null);
  assert.equal(keep('gemini', { model: 'gemini-9-helium', level: 'low' }, { model: 'gemini-9-helium-low', level: null }), null);
});

test('names', () => {
  assert.equal(find(LIST.claude, 'CLAUDE-OPUS-9-6[1m]').m.id, 'opus');
  assert.equal(find(LIST.claude, 'claude-haiku-8-5').m.id, 'claude-haiku-8-5', 'with or without its date');
  assert.equal(find(LIST.claude, ''), null);
  assert.equal(find(LIST.claude, undefined), null);
  for (const [id, name] of [['claude-opus-9-5', 'Opus 9.5'], ['claude-opus-9', 'Opus 9'], ['claude-sonnet-9-5-20260101', 'Sonnet 9.5'], ['claude-3-5-haiku-20241022', 'Haiku 3.5'], ['gpt-9.1', 'GPT-9.1'], ['gpt-9.1-codex-max', 'GPT-9.1 Codex Max'], ['gpt-9-1-thinking', 'GPT-9.1 Thinking'], ['gpt-9o-mini', 'GPT-9o Mini'], ['gemini-9-neon-high', 'Neon High'], ['gemini-9.5-neon', 'Neon'], ['something else', 'something else'], ['', '']]) assert.equal(readable(id), name);
});
