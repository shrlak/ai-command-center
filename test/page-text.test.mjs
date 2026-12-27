// What chats look like with difficult text in them, and lists with very many chats, in a real browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { app } from './helper.mjs';

const a = await app(), { addMessages, summarize, upsertChat } = await import('../server/store.mjs'), { tx } = await import('../server/db.mjs');
const open = await browser(a.port), fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
const NOW = Date.now(), put = (n, title, texts, at = NOW) => { const id = `chatgpt-export:${n}`; upsertChat({ id, provider: 'chatgpt', source: 'chatgpt-export', nativeId: n, title, createdAt: at, updatedAt: at }); addMessages(id, texts.map((text, i) => ({ mid: `${i}`, role: i % 2 ? 'assistant' : 'user', text, ts: at - (texts.length - i) * 1000 }))); summarize(id); return `#/chats/${encodeURIComponent(id)}`; };
const R = String.raw;
/** What leaves a bubble at the side without a way to scroll there. */
const out = (p) => p.run(() => [...document.querySelectorAll('.bubble')].flatMap((b) => { const r = b.getBoundingClientRect(); return [...b.querySelectorAll('*')].filter((e) => { const q = e.getBoundingClientRect(), box = e.closest('.scroll, pre, [data-block]'); return q.width && (!box || box === e) && (q.right > r.right + 1 || q.left < r.left - 1); }).map((e) => e.outerHTML.slice(0, 80)); }).concat(['.scroller', '.list', 'main'].filter((s) => { const e = document.querySelector(s); return e && e.clientWidth && e.scrollWidth > e.clientWidth + 1; })));

test('formulas are drawn, and what only looks like one stays as it is', NEEDS, async () => {
  const p = await open(put('math', 'Stress in a shaft', ['How large is it?', R`The stress is
\[
\sigma_{\text{max}} = \frac{M c}{I}
\]
where:
- \( M \) is the moment,
- $d_1 * d_2 * d_3$ the diameters.

1. In one line:
   $$\rho\frac{\partial u}{\partial t} = -\nabla p$$

It costs $5 to $10, or $20/month. In code: ` + '`$HOME/\\(x\\)`' + R`, and \[ \nosuchthing{x} \]. With units \(\SI{5}{\newton\per\meter}\), and $ \tau = 1 \tag{2} $ here.`]));
  await p.until(() => p.run(() => document.querySelectorAll('.bubble math').length === 6), 'six formulas are drawn');
  const [says, codes, frac, all] = await p.run(() => { const b = [...document.querySelectorAll('.bubble')].at(-1), c = b.cloneNode(true); c.querySelectorAll('math').forEach((m) => m.remove()); return [c.textContent, [...b.querySelectorAll('code')].map((x) => x.textContent), b.querySelectorAll('mfrac').length, b.innerText.replace(/\s/g, '')]; });
  assert.ok(says.includes('It costs $5 to $10, or $20/month.'), says); assert.deepEqual(codes, ['$HOME/\\(x\\)', '\\nosuchthing{x}'], 'code stays code, and a formula nobody can read stays as written'); assert.equal(frac, 2); assert.match(all, /Withunits5N\/m,/);
  assert.ok(!/\\\[|\\\(|\$\$/.test(says.replaceAll('$HOME/\\(x\\)', '')), says); assert.deepEqual(await out(p), []); await fine(p);
  put('math-row', 'A formula at the end', ['And?', R`So \( \sigma = \frac{F}{A} \) it is, \(\alpha \leq 90^\circ\).`]);
  const q = await open('#/chats'); await q.choose('Arrange chats', 'Newest'); await q.see('So σ = F/A it is, α ≤ 90°.', 'aside'); await q.see('The stress is σmax = M c/I where', 'aside'); await fine(q);
});

test('wide tables, long formulas and long lines stay in their bubble, at every size', NEEDS, async () => {
  const table = `| Material | E (GPa) | Density | Cost | Notes on use in humid places | Formula |\n|---|---|---|---|---|---|\n| 6061-T6 aluminium | 68.9 | 2700 | low | easy to machine and weld, loses strength in the weld | \\( E/\\rho \\) |\n| 티타늄 합금입니다 | 113.8 | 4430 | high | ${'x'.repeat(90)} | b |`;
  const at = put('wide', 'Wide things', ['Compare them.', table, 'And the rest?', `\\[ ${Array.from({ length: 30 }, (_, i) => `x_{${i}}`).join(' + ')} = 0 \\]\n\nhttps://example.com/${'a'.repeat(500)}\n\n\`${'very_long_path/'.repeat(30)}\`\n\n\`\`\`\n${'a long line of code; '.repeat(30)}\n\`\`\``]);
  await Promise.all([[1280, 820], [900, 700], [480, 560]].map(async ([width, height]) => {
    const p = await open(at, { width, height }); await p.until(() => p.run(() => document.querySelectorAll('.bubble math').length === 2)); assert.deepEqual(await out(p), [], `at ${width}`);
    // No word of a table is cut in pieces, as long as it's one a cell has room for.
    assert.deepEqual(await p.run(() => [...document.querySelectorAll('.bubble :is(th, td)')].filter((c) => !c.querySelector('math')).flatMap((c) => { const n = document.createTreeWalker(c, 4).nextNode(); return [...n.data.matchAll(/\S+/g)].filter((w) => { if (w[0].length > 30) return false; const r = document.createRange(); r.setStart(n, w.index); r.setEnd(n, w.index + w[0].length); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > (w[0].includes('-') ? 2 : 1); }).map((w) => w[0]); })), [], `cut at ${width}`);
    await fine(p);
  }));
});

test('signs that no font has are left out, and pictures and files that aren’t here are named', NEEDS, async () => {
  const p = await open(put('signs', 'Odd signs', ['\uf0b7 First point \u0007', 'Done\u0007 \ufffd\ue123now. ![A valve](https://example.com/v.png) [![Build](https://example.com/b.svg)](https://example.com/run) [The data](sandbox:/mnt/data/out.csv)']));
  await p.see('• First point'); await p.see('Image: A valve');
  assert.equal(await p.run(() => /[\u0000-\u0008\ufffd\ue000-\uf8fe]/.test(document.querySelector('.messages').textContent)), false);
  assert.deepEqual(await p.run(() => [...document.querySelectorAll('.bubble a')].map((x) => [x.textContent, x.getAttribute('href')])), [['Image: A valve', 'https://example.com/v.png'], ['Build', 'https://example.com/run'], ['The data', null]]);
  assert.equal(await p.run(() => document.querySelectorAll('.bubble img').length), 0, 'nothing is loaded from other sites'); await fine(p);
});

test('a list goes on to the very last chat', NEEDS, async () => {
  tx(() => { for (let i = 0; i < 700; i++) put(`many-${i}`, `Old chat ${i}`, ['Hello', `Answer ${i}`], NOW - 90 * 864e5 - i * 60_000); });
  const p = await open('#/chats'), rows = () => p.run(() => { const l = document.querySelector('.list'); l.scrollTop = l.scrollHeight; return document.querySelectorAll('aside .row').length; }), { all } = (await a.get('chats?limit=1')).counts;
  await p.choose('Arrange chats', 'Newest'); await p.until(async () => (await rows()) === all, async () => `only ${await rows()} of ${all}`); await p.see('Old chat 699', 'aside'); await p.gone('Show more', 'aside');
  await p.choose('Arrange chats', 'By repo'); await p.click(/^Show all 7\d\d/, 'aside'); await p.until(async () => (await rows()) > 700); await p.see('Old chat 699', 'aside');
  await p.click(/^Show fewer/, 'aside'); await p.until(async () => (await rows()) < 60); await fine(p);
});
