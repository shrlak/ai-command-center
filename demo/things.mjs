// What you did with single chats and answers in the sample: labels, reminders, starred answers, snippets and a deck of flashcards.
import { randomUUID } from 'node:crypto';
const HOUR = 3_600_000, DAY = 24 * HOUR;

/** What the stand-in for doi.org knows. The number is one that’s set aside for examples. */
export const BIBS = { '10.5555/12345678': '@article{Sample_2025, title={Local buckling of thin-walled square tubes in bending}, volume={12}, DOI={10.5555/12345678}, number={3}, journal={Journal of Sample Structures}, author={Sample, Mina and Example, Theo}, year={2025}, pages={101–118} }' };

const CARDS = [
  ['What does a 95% confidence interval mean?', 'If you repeated the measurement many times and built an interval each time, about 95% of those intervals would hold the true mean.', 3, 3],
  ['Formula for the interval of a mean when $\\sigma$ is unknown', '$\\bar{x} \\pm t \\cdot \\frac{s}{\\sqrt{n}}$, with $t$ from the t-distribution with $n - 1$ degrees of freedom.', 1, 1],
  ['What happens to the width if you measure four times as many samples?', 'It’s cut in half, because the width goes with $1/\\sqrt{n}$.', 8, -2],
  ['When do you use $t$ instead of $z$?', 'When the standard deviation comes from the sample itself, above all with fewer than about 30 samples.', 0, 0],
  ['What is the standard error?', 'The standard deviation of the mean: $s/\\sqrt{n}$. It says how far the mean of a sample usually is from the true one.', 0, 0],
  ['Does a higher confidence level make the interval wider or narrower?', 'Wider. To be right more often, you have to allow for more values.', 0, 0],
  ['Typical mistake: “The true mean is in this interval with 95% probability.”', 'The true mean is fixed. The 95% belongs to the method, not to this one interval.', 0, 0],
  ['25 samples, mean 10.2, $s = 1.5$. What’s the 95% interval?', '$t \\approx 2.064$, so $10.2 \\pm 2.064 \\cdot 1.5/5 = 10.2 \\pm 0.62$: from 9.58 to 10.82.', 0, 0],
];

/** chats: { name: [chat, message, text] }, room: a group and its final answer in the same way. */
export default function things(q, now, chats, room) {
  const label = (name, color, n, on) => { const id = randomUUID(); q('INSERT INTO labels (id, name, color, n) VALUES (?, ?, ?, ?)').run(id, name, color, n); for (const c of on) q('INSERT INTO chat_labels (chat_id, label) VALUES (?, ?)').run(c, id); };
  label('Exams', 'blue', 1, [chats.beam[0], chats.statistics[0]]);
  label('Thesis', 'purple', 2, [chats.abstract[0], chats.methods[0], room[0]]);
  label('Robotics club', 'orange', 3, [chats.minutes[0], chats.workshop[0]]);
  label('Lab work', 'green', 4, [chats.buffer[0], chats.battery[0], room[0]]);
  const at = (days, hour) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); };
  const remind = (chat, when, note) => q('INSERT INTO reminders (id, chat, at, note, created_at) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), chat, when, note, now - 2 * HOUR);
  remind(chats.abstract[0], at(1, 9), 'Send the final version to the print shop'); remind(chats.methods[0], at(4, 16), 'Ask whether the outline fits the department’s template');
  const star = ([chat, message, text], author, title, note, ago) => q('INSERT INTO stars (id, chat, message, author, text, note, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), chat, String(message), author, text, note, title, now - ago);
  star(chats.buffer, 'claude', 'Explain the ring buffer', 'Good explanation for the report', 5 * DAY); star(chats.beam, 'chatgpt', 'Compare beam cross-sections', '', 2 * DAY); star(room, 'claude', 'The pressure logger drops samples whenever the SD card is slow', 'Test this on Thursday', 10 * 60_000);
  const snippet = (name, text, uses) => q('INSERT INTO snippets (id, name, text, uses, updated_at) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), name, text, uses, now - uses * HOUR);
  snippet('explain', 'Explain {topic} to me as if I heard of it for the first time. Start with an everyday example, then give me the formula and what each symbol means.', 14);
  snippet('check-units', 'Check the units in every step of this calculation and tell me the first step where they don’t match.', 6);
  snippet('report-section', 'Turn my notes into the section “{section}” of a lab report. Use SI units, past tense and at most {words} words.', 3);
  const deck = randomUUID();
  q("INSERT INTO decks (id, title, source, message, state, provider, wanted, created_at) VALUES (?, 'Confidence intervals', ?, NULL, 'ready', 'claude', 10, ?)").run(deck, chats.statistics[0], now - 4 * DAY);
  for (const [n, [front, back, days, due]] of CARDS.entries()) q('INSERT INTO cards (id, deck, n, front, back, due_at, days, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), deck, n, front, back, days ? now + due * DAY - (n === 1 ? DAY + HOUR : 0) : null, days, days ? 1 + (days > 1) : 0);
}
