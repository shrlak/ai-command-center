// What the sample AIs say. Used by the demo and by the tests, never by the real app.
import fs from 'node:fs';

const REPLIES = {
  claude: {
    opening: `Before we fix it, let’s agree on what fixed means: **one hour at 1 kHz with zero missing samples.**

1. Confirm the cause. Compare timer ticks with samples written.
2. Separate sampling from writing, so a slow card can’t block the sensor.
3. Repeat the test with the slowest card we have.

\`logger.c\` calls the card write inside the timer interrupt. That’s my main suspect.`,
    discussion: [
      `Gemini’s number settles the size. 512 samples per buffer is 512 ms of slack, about twice the worst stall.

ChatGPT, what happens if the second buffer fills while the first is still being written?`,
      `Good, that covers it. I’ll write this up as one change with a test at the end.`,
      'PASS',
    ],
    reply: `I’d flash it to one board first and run the one-hour test there. If the overrun counter stays at 0, do the rest.`,
    final: `**The cause:** \`logger.c\` writes to the SD card inside the timer interrupt. When the card stalls, the next samples are never taken. Average speed is fine: 1,000 samples a second at 8 bytes is only 8 kB/s.

**The fix**

1. Fill two buffers of 512 samples in turn. That’s 4 kB each and 512 ms of slack. A card may stay busy for up to 250 ms.
2. Write full buffers from the main loop, never from the interrupt.
3. Count overruns and save the count in the file footer.
4. Sync every 10 seconds instead of after every block.

\`\`\`c
void TIM2_IRQHandler(void) {
  buf[active][n++] = read_pressure();
  if (n == 512) { n = 0; if (full[!active]) overruns++; full[active] = 1; active ^= 1; }
}
\`\`\`

**The test:** log for one hour with the slowest card. It passes with 3,600,000 samples and 0 overruns.

**For you to decide:** a power cut can now cost up to 10 seconds of data. If that’s too much, sync every 2 seconds.`,
    work: `It’s done. The cause was the card write inside the timer interrupt: when the card stalls, the next samples are never taken.

**What I changed** in \`src/logger.c\`

- The interrupt now only fills two buffers of 512 samples in turn. That’s 512 ms of slack, and a card may stay busy for up to 250 ms.
- The main loop writes full buffers to the card.
- Overruns are counted.

**What’s left for you:** log for one hour with the slowest card. It passes with 3,600,000 samples and 0 overruns. I couldn’t compile it here, because the board’s tools aren’t installed.`,
    apply: `Done. I changed one file, \`src/logger.c\`:

- the interrupt now only fills buffers
- the main loop writes them to the card
- overruns are counted

Next, run the one-hour test. I haven’t compiled this.`,
  },
  chatgpt: {
    opening: `I’d take the write out of the interrupt and use two buffers:

\`\`\`c
static sample_t buf[2][512];
static volatile uint8_t full[2];
\`\`\`

The interrupt fills one buffer while the main loop writes the other to the card. It’s about 30 lines in \`logger.c\`, with no new hardware.`,
    discussion: [
      `As written, it would overwrite data without telling anyone. I’ll add an overrun counter and save it in the file footer. If it’s ever above 0, you know the file has gaps.`,
      `Agreed. I’ll keep the sync interval as a constant at the top of the file, so it’s easy to change.`,
      'PASS',
    ],
    reply: `Yes. Buffers of 1,024 samples also fit in memory. That’s 16 kB in total for just over 2 seconds of slack.`,
    final: `Here’s the group’s answer: move the card write out of the interrupt, use two 512-sample buffers, and count overruns.`,
    work: `I moved the card write into the main loop, added two buffers of 512 samples and count overruns now. It’s all in \`src/logger.c\`.`,
    apply: `I moved the card write into the main loop and added the two buffers in \`src/logger.c\`.`,
  },
  gemini: {
    opening: `Let’s check the numbers first. 1,000 samples a second at 8 bytes is 8 kB/s, and any card can do that. So it isn’t average speed.

It’s the stalls. A card may stay busy for up to **250 ms** on a single write. That’s 250 samples, so any buffer under 2 kB still drops data.`,
    discussion: [
      `The counter is right. One more risk: the code calls \`f_sync\` after every block, and that’s what sets off the longest stalls. Sync every 10 seconds instead. A power cut would then cost 10 seconds of data at most.`,
      'PASS',
    ],
    reply: `One thing to watch: test with the card nearly full. Cards get slower when there’s little free space.`,
    final: `The group agrees: two buffers of 512 samples, writes in the main loop, and a sync every 10 seconds.`,
    work: `I updated \`src/logger.c\` as the group agreed: two buffers of 512 samples, and the card write is in the main loop.`,
    apply: `I updated \`src/logger.c\` as agreed.`,
  },
  grok: {
    opening: `This is a well-known problem with SD cards, not something about your board. The specification lets a card stay busy for up to **250 ms** on one write, and cheap cards use that.

Loggers that cope with it all do the same: the interrupt fills buffers, and the main loop writes them. How often *your* card stalls is something only a test can tell.`,
    discussion: [
      `One thing nobody has named yet: reserve the space for the file at the start, with \`f_expand\`. The card then doesn’t have to look for free blocks while it logs, and that’s when many of the long stalls happen.`,
      'PASS',
    ],
    reply: `Try it with two cards from different makers. Their stalls differ a lot, so one card alone doesn’t prove much.`,
    final: `The group agrees: two buffers of 512 samples, writes in the main loop, and the file’s space is reserved at the start.`,
    work: `I changed \`src/logger.c\`: two buffers of 512 samples, the card write is in the main loop, and overruns are counted.`,
    apply: `I changed \`src/logger.c\` the way the group agreed.`,
  },
  duet: {
    opening: `Before anyone touches the code: how long do your recordings run, and does a gap of a few samples ruin one? If it does, the logger should stop and say so rather than carry on quietly.`,
    discussion: [
      `I’d put Claude’s and Gemini’s points together. Count the lost samples, write the number into the last line, and treat anything above zero as a failed recording.`,
      'PASS',
    ],
    reply: `Short version for your notebook: the card is slow now and then, so collect samples in one buffer while the other is being written, and count what gets lost.`,
    final: `Two buffers of 512 samples, writes in the main loop, and a count of lost samples at the end of each file.`,
  },
};
export const NAME = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', duet: 'Duet' };

export function stepOf(prompt) {
  const ask = prompt.trim().split('\n\n').pop();
  if (/^Give your own first view/.test(ask)) return 'opening';
  if (/^Reply to the group/.test(ask)) return 'discussion';
  if (/^The discussion is over, and/.test(ask)) return 'work';
  if (/^The discussion is over/.test(ask)) return 'final';
  if (/^The human approved/.test(ask)) return 'apply';
  return 'reply';
}

/** Chats from the websites that go on in the app. Each gets the last message you wrote. */
const WEB = [
  ['claude', /entropy/i, (last) => (/500/.test(last) ? 'Right, 500 J. No engine between those two temperatures can turn more than half of the heat into work.\n\n**Question 2:** The real engine only does 400 J of work. How much entropy does it create?' : '**Question 1:** A heat engine takes in 1,000 J at 600 K and gives off its waste heat at 300 K. What’s the most work it can do?\n\nTake your time, and tell me how you got there.')],
  ['claude', /abstract/i, () => 'Paste the current version here, please. I only see the messages that were synced, and the abstract itself isn’t in them.'],
  ['chatgpt', /second moment of area/i, () => 'For a square steel tube in bending, keep the flat width of each side under about 35 times the wall thickness. Beyond that, the side under compression buckles before the steel reaches its full strength.\n\nSo a 50 mm tube needs a wall of about 1.5 mm.'],
  ['gemini', /sweat/i, () => 'I’d start with the patch. It has the largest test group of the three, so its numbers tell you the most.'],
];

/** A second opinion, whatever the answer was. */
const CHECKED = `**Mostly right.** The main point holds, and I’d rely on it.

- **Right:** the reasoning and the order of the steps.
- **Missing:** the answer doesn’t say when it stops being true. Name the limits before you use it in a report.
- **To check:** the numbers. I can’t tell from here where they come from.

I’m about 80% sure. This is the sample version, so take it as an example.`;
/** Flashcards, with a sentence and a fence around them, because that's how AIs really answer. */
const cards = (prompt) => {
  const n = Number(/Write up to (\d+)/.exec(prompt)?.[1]) || 10, title = /<material title="([^"]*)"/.exec(prompt)?.[1] || 'this chat';
  const all = [[`What is “${title}” about, in one sentence?`, 'Say it in your own words first, then compare it with the chat.'], ['Which quantity matters most here, and in which unit?', 'The one that everything else in the answer is worked out from. Write it with its SI unit.'], ['What does $\\sigma = \\frac{M c}{I}$ describe?', 'The bending stress $\\sigma$ at the distance $c$ from the middle, with the moment $M$ and the second moment of area $I$.'], ['What was assumed without being said?', 'Look for constant values, ideal behavior and small angles.'], ['When does the result stop being true?', 'When one of the assumptions no longer holds.'], ['What’s the typical mistake here?', 'Mixing up units, or using a formula outside its range.'], ['How would you check the result?', 'With a rough estimate, and with a second way to work it out.'], ['What would you look at next?', 'The step you couldn’t explain to someone else.']];
  return `Here are your cards:\n\n\`\`\`json\n${JSON.stringify(all.slice(0, n).map(([front, back]) => ({ front, back })), null, 2)}\n\`\`\`\n\nGood luck!`;
};

/** In these steps the stand-ins change the sample file. */
export const works = (prompt) => ['work', 'apply'].includes(stepOf(prompt));

export function answer(id, prompt) {
  if (/Reply with exactly: ok/.test(prompt)) return 'ok';
  if (/^Make flashcards for studying/.test(prompt)) return cards(prompt);
  if (prompt.includes('<answer_to_check')) return CHECKED;
  const step = stepOf(prompt);
  const talk = prompt.split('<conversation>')[1] || '';
  if (!/pressure logger/i.test(talk)) {
    const web = /^Answer the latest message/.test(prompt.trim().split('\n\n').pop()) && WEB.find(([ai, about]) => ai === id && about.test(talk));
    if (web) return web[2](talk.split('\n[You]\n').pop());
    if (step === 'discussion') return 'PASS';
    return `This is the sample version, so I’m not connected to ${NAME[id]}. Once you start the app normally and sign in, my real answer appears here.`;
  }
  const r = REPLIES[id][step];
  if (!Array.isArray(r)) return r;
  const me = /group chat between (.+?) and \d+ AI/.exec(prompt)?.[1], since = talk.split(`\n[${me}]\n`).pop(), own = (s) => s.split(`\n[${NAME[id]}]\n`).length - 1;
  // After a final answer, a new message of yours gets one reply from each. Before it, the opening is the first message, and the number of earlier ones tells what comes next.
  if (talk.includes(', final answer]')) return own(since) ? 'PASS' : REPLIES[id].reply;
  // ACC_FAKE_TALK: how often each one speaks until it has nothing to add, however long its script is.
  const n = Math.max(0, own(talk) - 1), most = process.env.ACC_FAKE_TALK, lines = most ? r.filter((x) => x !== 'PASS') : r;
  return n >= Number(most ?? 99) ? 'PASS' : lines[Math.min(lines.length - 1, n)];
}

/** Writes a file in one step. Nobody ever reads half of it. */
export const put = (file, value) => { const half = `${file}.${process.pid}`; fs.writeFileSync(half, JSON.stringify(value)); fs.renameSync(half, file); };
/** What the stand-ins report right now. Tests and the sample change this file while the app runs. */
export const world = () => { try { return JSON.parse(fs.readFileSync(process.env.ACC_FAKE_WORLD, 'utf8')); } catch { return {}; } };

export const readAll = async () => { let s = ''; process.stdin.setEncoding('utf8'); for await (const d of process.stdin) s += d; return s; };
const speed = Number(process.env.ACC_FAKE_SPEED ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Every reply waits for as long as the file named in ACC_FAKE_HOLD is there. This way a test decides itself when one comes. */
const held = () => process.env.ACC_FAKE_HOLD && fs.existsSync(process.env.ACC_FAKE_HOLD);
export const wait = async (ms) => { await sleep(ms * speed); while (held()) await sleep(20); };
export async function stream(text, onPiece) {
  await wait(700 + text.length * 1.2);
  for (const piece of text.match(/\s*\S+/g) || []) { onPiece(piece); await wait(18); }
}
export const print = (o) => process.stdout.write(`${typeof o === 'string' ? o : JSON.stringify(o)}\n`);
/** Out of plan: always with ACC_FAKE_FAIL, or until the moment the world file names. */
export const backAt = (id) => world()[id]?.out || Date.now() + 2.4 * 3600_000;
export const broken = (id) => (process.env.ACC_FAKE_FAIL || '').split(',').includes(id) || world()[id]?.out > Date.now();
export const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace('\u202f', ' ');
export const signedOut = (id) => (process.env.ACC_FAKE_SIGNED_OUT || '').split(',').includes(id);
/** A stand-in updates itself to the version the world file names, or fails the way that file says. */
export const versionOf = (id, v) => world()[id]?.version || v;
export async function update(id, v) {
  const { to, fail, says } = world()[id]?.update || {};
  await wait(2500);
  if (fail) { process.stderr.write(`${fail}\n`); process.exit(1); }
  if (to) { const all = world(); put(process.env.ACC_FAKE_WORLD, { ...all, [id]: { ...all[id], version: to, update: undefined } }); }
  print(says || (to ? `Successfully updated to ${to}` : `Already up to date (${versionOf(id, v)})`));
}
/** The tests check which options and which prompt each tool was given. */
export async function record(id, args, prompt) {
  if (!process.env.ACC_FAKE_LOG) return;
  fs.appendFileSync(process.env.ACC_FAKE_LOG, `${JSON.stringify({ id, args, prompt, cwd: process.cwd(), env: Object.keys(process.env).filter((k) => /^(CLOUDFLARE_|GH_TOKEN|GIT_CONFIG_)/.test(k)), keys: Object.keys(process.env).filter((k) => /API_KEY$/.test(k)) })}\n`);
}

const BEFORE = '  sample_t s = read_pressure();\n  f_write(&file, &s, sizeof s, &written);\n  f_sync(&file);\n';
const AFTER = '  buf[active][n++] = read_pressure();\n  if (n == 512) {\n    n = 0;\n    if (full[!active]) overruns++;\n    full[active] = 1;\n    active ^= 1;\n  }\n';
export async function edit() {
  if (!fs.existsSync('src/logger.c')) return;
  fs.writeFileSync('src/logger.c', fs.readFileSync('src/logger.c', 'utf8').replace(BEFORE, AFTER));
}
export const LOGGER = `// Logs pressure at 1 kHz to the SD card.\n#include "ff.h"\n#include "sensor.h"\n\nstatic FIL file;\nstatic UINT written;\n\nvoid TIM2_IRQHandler(void) {\n${BEFORE}}\n`;
/** What each tool says when it doesn't take the model it was started with. The world file names that model. */
export const refused = (id, args) => {
  const at = args.findIndex((a) => a === '--model' || a === '-m'), model = args[at + 1];
  return at >= 0 && world()[id]?.refuses === model && {
    claude: `There's an issue with the selected model (${model}). It may not exist or you may not have access to it. Run --model to pick a different model.`,
    chatgpt: `{"detail":"The '${model}' model is not supported when using Codex with a ChatGPT account."}`,
    gemini: `invalid model selection (--model "${model}" --effort ""): model ${model} is not recognized as a known model or custom model in settings\nAvailable models:\n  Gemini Neon (High)`,
    grok: `Couldn't set model '${model}': Invalid params: "unknown model id". Run \`grok models\` to see what you can use.`,
  }[id];
};
/** What each tool says when the plan is used up. */
export const outOf = (id) => world()[id]?.says || {
  claude: `You've hit your 5-hour limit · resets ${clock(backAt('claude')).replace(/ (AM|PM)/, (_, h) => h.toLowerCase())} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`,
  chatgpt: `You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at ${clock(backAt('chatgpt'))}.`,
  gemini: `You've reached your quota limit. Resets ${clock(backAt('gemini'))}.`,
  // The real tool passes on what the service said just like this.
  grok: `Internal error: ${JSON.stringify({ message: 'API error (status 402 Payment Required): You have run out of credits or need a subscription.', http_status: 402 }, null, 2)}`,
}[id];
