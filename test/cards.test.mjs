// Flashcards: what an AI answers becomes cards, when each comes back, editing with undo, a restart in the middle, and the file for Anki.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { app, held, until } from './helper.mjs';

const a = await app(), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, enc = encodeURIComponent;
const { q } = await import('../server/db.mjs'), { readCards, rated, rateCard, forAnki, getDeck, listDecks } = await import('../server/cards.mjs'), { startBackground } = await import('../server/index.mjs');
startBackground(); await until(async () => (await a.get('chats?limit=200')).counts.all >= 20 && Object.values((await a.get('state')).providers).every((p) => p.status.state === 'ready'));
const chats = async () => (await a.get('chats?limit=500')).chats, find = async (title) => (await chats()).find((c) => c.title === title), deck = (id) => a.get(`cards/deck?id=${enc(id)}`);
const settled = (id) => until(async () => { const d = await deck(id); return d.state !== 'making' && d; });
const anew = (code) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const at = (p) => import(${JSON.stringify(path.join(import.meta.dirname, '..', 'server'))} + '/' + p); const say = (x) => { process.stdout.write(JSON.stringify(x)); process.exit(0); };\n${code}`], { encoding: 'utf8', env: process.env }).split('\n').at(-1));

test('cards are found in whatever an AI writes around them', () => {
  const two = [{ front: 'A?', back: 'B' }, { front: 'C?', back: 'D' }], json = JSON.stringify(two);
  for (const [name, s] of [['plain', json], ['a fence and sentences', `Here [as you asked]:\n\n\`\`\`json\n${json}\n\`\`\`\nGood luck!`], ['an object around it', `{"cards": ${json}, "count": 2}`], ['other names', '[{"question":"A?","answer":"B"},{"Q":"C?","A":"D"}]'], ['pairs', '[["A?","B"],["C?","D"]]'], ['a comma too many', '[{"front":"A?","back":"B",},{"front":"C?","back":"D"},]'], ['cut off', '[{"front":"A?","back":"B"},{"front":"C?","back":"D"},{"front":"E?","ba'], ['one on each line', '{"front":"A?","back":"B"}\n{"front":"C?","back":"D"}'], ['one that’s broken', '[{"front":"A?","back":"B"},{"front":"X "y" z","back":"n"},{"front":"C?","back":"D"}]'], ['doubles and empty ones', '[{"front":"A?","back":"B"},{"front":" a? ","back":"again"},{"front":"","back":"x"},{"front":"y","back":" "},{"front":"C?","back":"D"}]']]) assert.deepEqual(readCards(s), two, name);
  for (const s of ['', null, 'I can’t do that.', '[]', '{}', '[1, 2]', '{"front":"only one side"}', '[[[[', '}{']) assert.deepEqual(readCards(s), [], String(s));
  assert.equal(readCards(JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ front: `F${i}`, back: 'x' }))), 12).length, 12); assert.deepEqual(readCards('[{"front":"n","back":42},{"front":"list","back":["a","b"]}]'), [{ front: 'n', back: '42' }, { front: 'list', back: 'a\nb' }]);
});

test('formulas survive, with one backslash or two', () => {
  const back = '$\\tau = \\frac{F}{A}$, $\\theta$, $\\nabla \\cdot \\vec{E}$, $a \\neq b$, $\\rho \\times \\beta$ and $\\text{N}$', once = `[{"front":"F","back":"${back}"}]`, twice = JSON.stringify([{ front: 'F', back }]);
  assert.equal(readCards(twice)[0].back, back); assert.equal(readCards(once)[0].back, back);
  assert.equal(readCards('[{"front":"F","back":"One\\nTwo\\tthree \\"four\\" \\u00e9"}]')[0].back, 'One\nTwo\tthree "four" é', 'JSON’s own signs stay what they are'); assert.equal(readCards('[{"front":"F","back":"One\nTwo"}]')[0].back, 'One\nTwo', 'a real line break inside');
});

test('when a card comes back', () => {
  const now = new Date(2026, 2, 3, 15, 30).getTime(), next = (c, how) => rated(c, how, now), fresh = { days: 0, ease: 2.5 }, at = (day, h = 4) => new Date(2026, 2, 3 + day, h).getTime();
  assert.deepEqual([next(fresh, 'again').due_at, next(fresh, 'hard').due_at, next(fresh, 'good').due_at, next(fresh, 'easy').due_at], [now + 10 * MIN, now + 6 * HOUR, at(1), at(4)]);
  assert.deepEqual([next(fresh, 'good').days, next({ days: 1, ease: 2.5 }, 'good').days, next({ days: 3, ease: 2.5 }, 'good').days, next({ days: 8, ease: 2.5 }, 'good').days], [1, 3, 8, 20]);
  const c = { days: 10, ease: 2.5 }; assert.deepEqual(['again', 'hard', 'good', 'easy'].map((h) => [next(c, h).days, next(c, h).ease]), [[0, 2.3], [12, 2.35], [25, 2.5], [34, 2.65]]);
  assert.equal(next({ days: 1, ease: 1.3 }, 'hard').days, 2, 'always at least a day more'); assert.equal(next({ days: 5, ease: 1.3 }, 'again').ease, 1.3); assert.equal(next({ days: 5, ease: 3 }, 'easy').ease, 3); assert.equal(next({ days: 300, ease: 3 }, 'easy').days, 365);
  // Learned after midnight, it's still the evening before. But a card you knew never comes back before you've slept.
  const from = (h, m, how = 'good') => { const t = new Date(2026, 2, 4, h, m).getTime(); return (rated(fresh, how, t).due_at - t) / HOUR; };
  assert.deepEqual([from(1, 0), from(3, 52), from(3, 52, 'easy'), from(4, 0), from(22, 0), from(20, 0)], [8, 8, 80, 24, 8, 8]); assert.throws(() => rated(fresh, 'maybe'), /how well you knew it/);
  // Known every time, a card is seen rarely; and the more it’s forgotten, the more often.
  let k = fresh, days = 0, n = 0; while (days < 365) { k = rated(k, 'good', now); days += k.days; n++; } assert.ok(n <= 7, `${n} times in a year`);
});

test('a deck from a chat, from one answer and from a group', async () => {
  const c = await find('Practice questions for statistics'), before = a.calls().length, usage = q("SELECT COUNT(*) n FROM usage WHERE id LIKE 'cards:%'").get().n;
  const id = await held(async () => { const { job } = await a.post('cards/make', { id: c.id, provider: 'claude', count: 6 }); const d = (await a.get('cards')).decks[0]; assert.deepEqual([d.id, d.state, d.count, d.error, d.title], [job, 'making', 0, null, c.title]); await assert.rejects(a.get(`cards/export?deck=${job}`), /no cards in this deck yet/); return job; });
  const d = await settled(id); assert.deepEqual([d.state, d.error, d.count, d.new, d.due, d.provider, d.sourceTitle, d.sourceHash], ['ready', null, 6, 6, 6, 'claude', c.title, `#/chats/${enc(c.id)}`]); assert.ok(d.cards.some((x) => x.front.includes('$\\sigma = \\frac{M c}{I}$')), 'formulas as they were'); assert.deepEqual(d.cards[0].next, { again: 10 * MIN, hard: 6 * HOUR, good: DAY, easy: 4 * DAY });
  const call = a.calls().slice(before).find((x) => /^Make flashcards/.test(x.prompt)); assert.match(call.prompt, /Write up to 6 of them/); assert.match(call.prompt, /<material title="Practice questions for statistics">/); assert.ok(!call.args.some((x) => String(x).includes('Make flashcards')), 'your words only over stdin'); assert.equal(q("SELECT COUNT(*) n FROM usage WHERE id LIKE 'cards:%'").get().n, usage + 1);
  const b = await find('Explain the ring buffer'), m = (await a.get(`chat?id=${enc(b.id)}`)).messages.at(-1), one = await a.post('cards/make', { id: b.id, message: m.mid, provider: 'chatgpt' }), e = await settled(one.job); assert.equal(e.sourceHash, `#/chats/${enc(b.id)}?message=${enc(m.mid)}`); const p = a.calls().findLast((x) => /^Make flashcards/.test(x.prompt)); assert.equal(p.id, 'chatgpt'); assert.ok(p.prompt.includes('How does the ring buffer work?') && p.prompt.includes(m.text)); assert.match(p.prompt, /Write up to 15/);
  const g = (await a.get('rooms')).find((r) => r.title.startsWith('Name ideas')), r = await settled((await a.post('cards/make', { id: `room:${g.id}`, provider: 'gemini', count: 5 })).job); assert.deepEqual([r.state, r.sourceHash], ['ready', `#/groups/${g.id}`]);
  for (const [body, why] of [[{ id: 'nope', provider: 'claude' }, /no longer exists/], [{ id: c.id }, /Pick an AI/], [{ id: c.id, provider: 'toString' }, /Pick an AI/], [{ id: c.id, provider: 'claude', count: 4 }, /between 5 and 40/], [{ id: c.id, provider: 'claude', count: 41 }, /between 5 and 40/], [{ id: c.id, provider: 'claude', count: '10' }, /between 5 and 40/], [{ id: c.id, provider: 'claude', message: 'nope' }, /message no longer exists/]]) await assert.rejects(a.post('cards/make', body), why);
  for (const x of [id, one.job, r.id]) await a.post('decks/delete', { id: x });
});

test('going through a deck, and the state after a restart', async () => {
  const c = await find('Practice questions for statistics'), { job: id } = await a.post('cards/make', { id: c.id, provider: 'claude', count: 8 }), d = await settled(id), [one, two] = d.cards, now = Date.now();
  await a.post('cards/rate', { id: one.id, how: 'good' }); await a.post('cards/rate', { id: two.id, how: 'again' }); const s = await deck(id); assert.deepEqual([s.count, s.due, s.new], [8, 6, 6]); assert.deepEqual([s.cards[0].days, s.cards[0].seen, s.cards[0].due, s.cards[0].new, s.cards[1].lapses], [1, 1, false, false, 0]);
  assert.equal(getDeck(id, now + 11 * MIN).due, 7); assert.equal(getDeck(id, now + 2 * DAY).due, 8); rateCard(one.id, 'again', now + 2 * DAY); assert.equal(getDeck(id).cards[0].lapses, 1);
  const all = await deck('due'); assert.equal(all.id, 'due'); assert.equal(all.cards.length, (await a.get('cards')).due); assert.ok(all.cards.length && all.cards.every((x) => x.due)); assert.deepEqual(all.cards.map((x) => x.new), all.cards.map((x) => x.new).sort());
  for (const x of (await deck(id)).cards.slice(2)) await a.post('cards/rate', { id: x.id, how: 'easy' }); const rest = getDeck(id, now); assert.equal(rest.due, 0); assert.ok(rest.nextAt > now, 'it says when there’s something again');
  await assert.rejects(a.post('cards/rate', { id: one.id, how: 'perfect' }), /how well you knew it/); await assert.rejects(a.post('cards/rate', { id: 'nope', how: 'good' }), /no longer exists/);
  assert.deepEqual(anew(`const { getDeck } = await at('cards.mjs'); const d = getDeck(${JSON.stringify(id)}, ${now}); say([d.state, d.count, d.due]);`), ['ready', 8, 0]); assert.equal(listDecks(now + 400 * DAY).decks.find((x) => x.id === id).due, 8); await a.post('decks/delete', { id });
});

test('cards and decks: write, change, delete and bring back', async () => {
  const id = (await a.get('cards')).decks[0].id, was = await deck(id), { id: mine } = await a.post('cards/edit', { deck: id, front: '  My own question  ', back: 'My answer' }), last = async () => (await deck(id)).cards.at(-1);
  assert.deepEqual([(await last()).id, (await last()).front, (await last()).new], [mine, 'My own question', true]); await a.post('cards/rate', { id: mine, how: 'easy' }); await a.post('cards/edit', { id: mine, back: 'Better' }); assert.deepEqual([(await last()).back, (await last()).days], ['Better', 4], 'other words don’t start it over');
  for (const [body, why] of [[{ deck: id, front: ' ', back: 'x' }, /on the front/], [{ deck: id, front: 'x' }, /on the back/], [{ deck: 'nope', front: 'x', back: 'x' }, /deck no longer exists/], [{ id: 'nope', front: 'x', back: 'x' }, /card no longer exists/]]) await assert.rejects(a.post('cards/edit', body), why);
  const row = await a.post('cards/delete', { id: mine }); assert.equal((await deck(id)).count, was.count); await a.post('cards/restore', { row }); await a.post('cards/restore', { row }); assert.equal((await deck(id)).count, was.count + 1); assert.equal((await last()).days, 4); await a.post('cards/delete', { id: mine }); await assert.rejects(a.post('cards/restore', {}), /deck no longer exists/);
  await a.post('decks/rename', { id, title: ' Confidence   intervals for exams ' }); assert.equal((await deck(id)).title, 'Confidence intervals for exams'); await assert.rejects(a.post('decks/rename', { id, title: ' ' }), /Give the deck a name/); await a.post('decks/rename', { id, title: was.title });
  const undo = await a.post('decks/delete', { id }); await assert.rejects(deck(id), /deck no longer exists/); assert.equal(q('SELECT COUNT(*) n FROM cards WHERE deck = ?').get(id).n, 0); await a.post('decks/restore', undo); assert.deepEqual((await deck(id)).cards.map((c) => [c.id, c.days, c.dueAt, c.seen]), was.cards.map((c) => [c.id, c.days, c.dueAt, c.seen])); await assert.rejects(a.post('decks/restore', {}), /can’t be brought back/);
});

test('when it doesn’t work out: the reason, another try, and never “making” for good', async () => {
  const c = await find('Practice questions for statistics'), make = async (p) => (await a.post('cards/make', { id: c.id, provider: p, count: 5 })).job; process.env.ACC_FAKE_FAIL = 'gemini'; let id;
  try { id = await make('gemini'); const d = await settled(id); assert.equal(d.state, 'failed'); assert.ok(d.error.length > 10 && !/undefined|\[object/.test(d.error), d.error); } finally { delete process.env.ACC_FAKE_FAIL; }
  await a.post('cards/retry', { id, provider: 'claude' }); const ok = await settled(id); assert.deepEqual([ok.state, ok.error, ok.count, ok.provider], ['ready', null, 5, 'claude']); await assert.rejects(a.post('cards/retry', { id }), /already there/); await a.post('decks/delete', { id });
  // Closed in the middle: the next start says so, and it can be tried again.
  q("INSERT INTO decks (id, title, source, state, provider, wanted, created_at) VALUES ('cut', 'Cut off', ?, 'making', 'claude', 5, 1)").run(c.id); const cut = await deck('cut'); assert.deepEqual([cut.state, cut.error], ['failed', 'The cards weren’t finished. Try again.']); assert.deepEqual(anew("const { getDeck } = await at('cards.mjs'); say(getDeck('cut').state);"), 'failed'); await a.post('cards/retry', { id: 'cut' }); assert.equal((await settled('cut')).count, 5); await a.post('decks/delete', { id: 'cut' });
  // Deleted while it's being written: nothing comes back by itself.
  await held(async () => { const x = await make('claude'); await a.post('decks/delete', { id: x }); id = x; }); await new Promise((r) => setTimeout(r, 300)); assert.equal(q('SELECT COUNT(*) n FROM decks WHERE id = ?').get(id).n + q('SELECT COUNT(*) n FROM cards WHERE deck = ?').get(id).n, 0);
});

test('the file for Anki: one line for each card, whatever is in it', async () => {
  assert.equal(forAnki('a\tb\nc & <d> **bold** `x<y`'), 'a b<br>c &amp; &lt;d&gt; <b>bold</b> <code>x&lt;y</code>'); assert.equal(forAnki('It’s $a < b$ and $$\\frac{1}{2}$$'), 'It’s \\(a &lt; b\\) and \\[\\frac{1}{2}\\]'); assert.equal(forAnki('It costs $5 or $10.'), 'It costs $5 or $10.');
  const id = (await a.get('cards')).decks[0].id, { id: extra } = await a.post('cards/edit', { deck: id, front: 'Tab\there', back: 'Line one\r\nLine two' }), r = await a.get(`cards/export?deck=${id}`), lines = r.text.trimEnd().split('\n'); assert.equal(r.name, 'Confidence intervals.txt'); assert.deepEqual(lines.slice(0, 3), ['#separator:tab', '#html:true', '#deck:Confidence intervals']); assert.equal(lines.length, 3 + 9); assert.ok(lines.slice(3).every((l) => l.split('\t').length === 2)); assert.equal(lines.at(-1), 'Tab here\tLine one<br>Line two');
  await a.post('decks/rename', { id, title: '../a/b: c?' }); assert.equal((await a.get(`cards/export?deck=${id}`)).name, 'a b c.txt'); await a.post('decks/rename', { id, title: 'Confidence intervals' }); await a.post('cards/delete', { id: extra }); await assert.rejects(a.get('cards/export?deck=nope'), /no longer exists/); await assert.rejects(a.get('cards/export'), /no longer exists/);
});

test('nothing there yet', () => {
  assert.deepEqual(anew("process.env.ACC_HOME; const { q } = await at('db.mjs'); q('SAVEPOINT x').run(); for (const t of ['cards', 'decks', 'stars', 'snippets', 'labels', 'chat_labels', 'reminders']) q('DELETE FROM ' + t).run(); const c = await at('cards.mjs'), m = await at('marks.mjs'), t = await at('things.mjs'), s = await at('snippets.mjs'), r = await at('reminders.mjs'); const x = [c.listDecks(), m.listLabels(), t.listStars({}), s.listSnippets(), r.listReminders()]; q('ROLLBACK TO x').run(); say(x);"), [{ decks: [], due: 0 }, [], [], [], []]);
});
