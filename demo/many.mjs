// Very many chats, one very long one, and some with difficult text in them: for checking how the app copes (ACC_DEMO_MANY=3200).
import { tx } from '../server/db.mjs';
import { addMessages, summarize, upsertChat } from '../server/store.mjs';

const R = String.raw, TEXTS = [
  'The seal is worn. Replace it before the next run, and log the pressure for ten minutes afterwards.',
  '티타늄 합금은 강철보다 가볍고, 피로 수명은 표면 처리에 따라 달라요.',
  '1. Measure the bore\n2. Write it down in `lab.md`\n3. Compare it with **last week**',
  '```python\nfor row in rows:\n    print(row["pressure"], row["time"])\n```\n\nThat prints both columns.',
  '| Part | Mass (g) | Price |\n|---|---|---|\n| Housing | 42 | $3 |\n| Shaft | 118 | $11 |',
];
const put = (n, title, texts, at) => {
  const id = `chatgpt-export:${n}`; upsertChat({ id, provider: 'chatgpt', source: 'chatgpt-export', nativeId: n, title, createdAt: at, updatedAt: at });
  addMessages(id, texts.map((text, i) => ({ mid: `${n}-${i}`, role: i % 2 ? 'assistant' : 'user', text, ts: at - (texts.length - i) * 1000 }))); summarize(id);
};
export default function many(n, now) {
  tx(() => {
    for (let i = 0; i < n; i++) put(`many-${i}`, `${['Pump', 'Valve', '센서', 'Bearing', 'Strain gauge', 'Heat exchanger'][i % 6]} question ${i}`, Array.from({ length: 2 + (i % 9) * 2 }, (_, k) => (k % 2 ? TEXTS[(i + k) % TEXTS.length] : `Part ${k / 2 + 1}: what about number ${i}?`)), now - 60 * 864e5 - i * 3_600_000);
    put('long', 'The very long one', Array.from({ length: 1500 }, (_, k) => (k % 2 ? `${TEXTS[k % TEXTS.length]}\n\nThis was answer ${(k + 1) / 2}.` : `Question ${k / 2 + 1}`)), now - 50 * 864e5);
    put('math', 'Stress in a shaft', ['How large is it?', R`The stress is
\[
\sigma_{\text{max}} = \frac{M c}{I}
\]
where:
- \( M \) is the moment,
- $d_1 * d_2 * d_3$ the diameters.

1. In one line:
   $$\rho\frac{\partial u}{\partial t} = -\nabla p$$

It costs $5 to $10, or $20/month. In code: ` + '`$HOME/\\(x\\)`' + R`, and \[ \nosuchthing{x} \]. With units \(\SI{5}{\newton\per\meter}\), and $ \tau = 1 \tag{2} $ here.`], now - 51 * 864e5);
    put('wide', 'Wide things', ['Compare them.', `| Material | E (GPa) | Density | Cost | Notes on use in humid places | Formula |\n|---|---|---|---|---|---|\n| 6061-T6 aluminium | 68.9 | 2700 | low | easy to machine and weld, loses strength in the weld | \\( E/\\rho \\) |\n| 티타늄 합금 | 113.8 | 4430 | high | stays free of rust | \\( \\sigma/\\rho \\) |`, 'And the rest?', `\\[ ${Array.from({ length: 30 }, (_, i) => `x_{${i}}`).join(' + ')} = 0 \\]\n\nhttps://example.com/${'a'.repeat(500)}\n\n\`${'very_long_path/'.repeat(30)}\`\n\n\`\`\`\n${'a long line of code; '.repeat(30)}\n\`\`\``], now - 52 * 864e5);
    put('names', 'An extraordinarily long title that nobody would ever type but that an AI came up with by itself because the first message was long, 그리고 한국어도 조금 들어 있어요', ['\uf0b7 First point \u0007', 'Done\u0007 \ufffd\ue123now. ![A valve](https://example.com/v.png) [The data](sandbox:/mnt/data/out.csv)'], now - 53 * 864e5);
  });
}
