// node shots.mjs <folder> takes pictures of pages and windows that need a few steps first, light and dark, wide and narrow.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { App, wait } from './app.mjs';

const to = path.resolve(process.argv[2] || 'shots'), a = await new App(Number(process.env.ACC_PORT) || 4871).start(); mkdirSync(to, { recursive: true });
const size = (w, h) => a.ask({ do: 'size', w, h }), dark = (on) => a.ask({ do: 'dark', on }), open = async (page) => { await a.go(await a.named(`#/${page}`)); await wait(1200); };
/** window: the one with this in its title. Without it, the main one. */
const take = async (name, window) => { try { await a.shot(path.join(to, `${name}.png`), window); console.log(`ok ${name}`); } catch (e) { console.log(`FAIL ${name}: ${e.message}`); process.exitCode = 1; } };
const step = async (name, f) => { try { await f(); } catch (e) { console.log(`FAIL ${name}: ${e.message.slice(0, 300)}`); process.exitCode = 1; } };
const GIF = 'R0lGODlheABQAIEAAPDw9QpPwAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAeABQAAAI8gABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtOnEAFCjBnAKUqpVqVQ1Xt2KNWtFrmChen0aNuxYiGXTnm2Ytu1ahW3jvkUY1+3cgnXl3h2Y1+5eAH3V/g3sdy5hwXcPlx2sGCzjxlsfQ7YqeXLUv4AtX8aseXPlyZgFdg4tWjPp0pBP822smqDi1ngDwzbYdzZdxLYTRs7Nu7fv38CDCx9OvLjx48iTK1/OvLnz59CjS59O/WhAACH5BAEUAAIALAoAGQA1AB8AgfDw9QpPwAAAAAAAAAjBAAUIHEhQIICDCAEUXEgwgMOHARhKXJiwYsKJEDNCnMjQoseLDTWKfMhx4MeTBweOXOmwJMqXAljKnPgSpsyZFGueVHlzZUGdO0P2FEkQ6MeCQ0eaNGqRYVKiApg2XfhUo0GpIJFW3Yg1K9WtD7sixAjWodiUEsuaPUu27FmFadW+bQt2btyyUdl+xZtXrFO1V/3uBbtUME++gbtqRZwY62HCOf2qjSiRLWCOigVCdsl08dCSP2vS9Qm68tTSUDkGBAAh+QQBFAACACwgABkANQAfAIHw8PUKT8AAAAAAAAAIwQAFCBxIUCCAgwgBFFxIMIDDhwEYSlyYsGLCiRAzQpzI0KLHiw01inzIceDHkwcHjlzpsCTKlwJYypz4EqbMmRRrnlR5c2VBnTtD9hRJEOjHgkNHmjRqkWFSogKYNl34VKNBqSCRVt2INSvVrQ+7IsQI1qHYlBLLmj1LtuxZhWnVvm0Ldm7cslHZfsWbV6xTtVf97gW7VDBPvoG7akWcGOthwjn9qo0okS1gjooFQnbJdPHQkj9r0vUJuvLU0lA5BgQAIfkEARQAAgAsNgAZADUAHwCB8PD1Ck/AAAAAAAAACMEABQgcSFAggIMIARRcSDCAw4cBGEpcmLBiwokQM0KcyNCix4sNNYp8yHHgx5MHB45c6bAkypcCWMqc+BKmzJkUa55UeXNlQZ07Q/YUSRDox4JDR5o0apFhUqICmDZd+FSjQakgkVbdiDUr1a0PuyLECNah2JQSy5o9S7bsWYVp1b5tC3Zu3LJR2X7Fm1esU7VX/e4Fu1QwT76Bu2pFnBjrYcI5/aqNKJEtYI6KBUJ2yXTx0JI/a9L1Cbry1NJQOQYEADs=';
// Formulas aren't in the samples, so one chat gets an answer with some, the way Claude Code writes it.
const text = String.raw`The stress is $\sigma = \frac{F}{A}$, so for a beam with a load at its end:

$$\delta = \frac{F L^3}{3 E I}, \qquad I = \frac{b h^3}{12}$$

- With $L$ twice as long, it bends **eight times** as far
- With $h$ twice as high, only $\tfrac{1}{8}$ as far`;
{
  const root = path.join(path.dirname(path.dirname((await a.api('state')).projects.find((p) => p.path?.endsWith('robotics-site')).path)), 'claude', 'projects'), c = await a.until(async () => (await a.api('chats?limit=300')).chats.find((x) => x.title.includes('Explain the ring buffer')), 'the chat');
  const file = path.join(root, readdirSync(root, { recursive: true }).find((f) => f.endsWith(`${c.id.split(':')[1]}.jsonl`))), last = JSON.parse(readFileSync(file, 'utf8').trim().split('\n').findLast((l) => JSON.parse(l).type === 'assistant'));
  appendFileSync(file, `${JSON.stringify({ ...last, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { ...last.message, id: randomUUID(), content: [{ type: 'text', text }] } })}\n`);
}
try {
  for (const on of [false, true]) {
    const k = on ? 'dark' : 'light'; await dark(on); await size(1280, 820);
    for (const p of ['usage', 'usage/claude', 'usage/mac', 'groups/new', 'groups/scheduled', 'projects/~Robotics', 'settings/sync', 'settings/notifications']) { await open(p); await take(`${k}-${p.replace(/[/~]+/g, '-')}`); }
    await step('formulas', async () => { await open('chats/~Explain the ring buffer'); await wait(1500); await take(`${k}-formulas`); });
    await step('changes', async () => { await open('chats/~Rename the calibration'); await a.press('See what changed', { part: true }); await wait(1400); await take(`${k}-changes`, 'Sheet'); await a.press('Close'); });
    await step('draft', async () => { await open('chats/~Log the battery'); await a.type(/^Message /, 'Could you also'); await open('chats/~Compare beam'); await a.type('Search every message', 'battery'); await wait(900); await take(`${k}-draft`); await a.type('Search every message', ''); await open('chats/~Log the battery'); await a.type(/^Message /, ''); });
    await size(620, 760); for (const p of ['home', 'chats', 'chats/~Add retry', 'usage', 'projects', 'settings/sync', 'settings/general']) { await open(p); await take(`${k}-narrow-${p.replace(/[/~ ]+/g, '-')}`); }
  }
  // What came with 3.1.
  const JUMP = 'Jump to', course = async () => `projects/course:${(await a.api('courses'))[0].id}`, file = (p) => p.replace(/[/~: ?=]+/g, '-').slice(0, 40), NEW = ['home/today', 'groups/queue', 'groups/saved', 'chats/starred', 'chats/cards', 'usage/week', 'projects/files', 'settings/ais', 'settings/snippets', 'settings/iphone', 'settings/backup'];
  for (const on of [false, true]) {
    const k = on ? 'dark' : 'light', sheet = async (name) => { await wait(900); await take(`new-${k}-${name}`, 'Sheet'); }; await dark(on); await size(1280, 820); await a.api('phone', { on: true });
    for (const p of [...NEW, await course(), 'groups/new?queue=1', 'groups/new?save=1']) await step(p, async () => { await open(p); await wait(600); await take(`new-${k}-${file(p)}`); });
    await step('jump', async () => { await open('home'); await a.key('k', ['command']); await wait(700); await a.type(JUMP, 'log'); await wait(900); await take(`new-${k}-jump`); await a.key('escape'); });
    await step('class', async () => { await open(await course()); await a.press('Add a class or a lab'); await sheet('class-new'); await a.press('Cancel'); });
    await step('saved task', async () => { await open('groups/saved'); await a.press('Change'); await sheet('saved-change'); await a.press('Cancel'); await a.press('Start', { nth: 1 }); await sheet('saved-blanks'); await a.press('Cancel'); });
    await step('pair', async () => { await open('settings/iphone'); await a.press('Add your iPhone'); await sheet('pair'); await a.press('Cancel'); });
    await step('learn', async () => { await open('chats/cards'); await a.press('Learn', { role: 'Button' }); await wait(900); await take(`new-${k}-learn`); await a.press('Show answer'); await wait(900); await take(`new-${k}-learn-answer`); });
    await size(620, 760); for (const p of [...NEW, await course()]) await step(`narrow ${p}`, async () => { await open(p); await take(`new-${k}-narrow-${file(p)}`); });
  }
  await dark(false); await size(1280, 820);
  await step('own window', async () => { await open('chats/~Add retry'); await a.menu('File', 'Open Chat in a New Window'); await wait(1800); await take('own-window', 'Add retry'); await a.ask({ do: 'close', title: 'Add retry' }); });
  await step('quick question', async () => { await a.menu('File', 'Quick Question'); await wait(900); await take('quick-question', 'Quick question'); await a.key('escape', [], 'Quick question'); });
  // A moving picture and a still one, in the message box and then under the message. The second look at them comes half a second later.
  await step('pictures', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-check-')), files = [['moving.gif', GIF], ['still.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==']].map(([n, b]) => { const f = path.join(dir, n); writeFileSync(f, Buffer.from(b, 'base64')); return f; }), to = await a.named('#/chats/~Compare beam');
    await a.go(to); await a.ask({ do: 'attach', box: `chat-${decodeURIComponent(to.slice(8))}`, files }); await a.sees({ role: 'Button', label: 'Remove still.png' }); await a.type(/^Message /, 'What moves here?'); await a.press('Send'); await a.sees({ role: 'Button', label: 'Open moving.gif' }); await wait(6000); await take('pictures'); await wait(500); await take('pictures-later');
    await a.press('Open moving.gif'); await wait(1200); await take('picture-open', 'Sheet'); await a.press('Close');
  });
  await step('over a chat', async () => { await open('chats/~Add retry'); await a.ask({ do: 'drag', files: [process.argv[1]], x: 900, y: 300 }); await wait(500); await take('drop-a-file'); await a.ask({ do: 'drop', away: true }); });
  for (const w of [1181, 1440, 1700]) await step(`capsule ${w}`, async () => { await size(w, 760); await open('home'); await take(`capsule-${w}`); });
  await step('side by side', async () => { await size(1500, 900); const id = (await a.named('#/chats/~Tests for the CSV')).slice(8); await a.go(`${await a.named('#/chats/~Add retry')}?beside=${encodeURIComponent(`chats/${decodeURIComponent(id)}`)}`); await wait(1500); await take('side-by-side'); });
} finally { await a.stop(); }
// Your own pictures in place of the letters: a plain field in one color for each, and another for the dark look.
{
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-logos-')), crc = (b) => { const n = Buffer.alloc(4); n.writeUInt32BE(crc32(b)); return n; }, len = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const part = (kind, data) => { const b = Buffer.concat([Buffer.from(kind), data]); return Buffer.concat([len(data.length), b, crc(b)]); };
  const field = (rgb, w = 64, h = 64) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', Buffer.concat([len(w), len(h), Buffer.from([8, 2, 0, 0, 0])])), part('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), ...Array(w).fill(Buffer.from(rgb))]))))), part('IEND', Buffer.alloc(0))]);
  for (const [n, rgb] of Object.entries({ 'claude-icon': [200, 40, 40], 'claude-spark': [200, 40, 40], openai: [40, 160, 60], 'openai-dark': [250, 220, 60], gemini: [50, 90, 220], github: [120, 40, 160] })) writeFileSync(path.join(dir, `${n}.png`), field(rgb));
  writeFileSync(path.join(dir, 'claude-code.png'), field([20, 20, 20], 160, 24)); writeFileSync(path.join(dir, 'grok.png'), 'not a picture');
  process.env.ACC_LOGOS = dir; const b = await new App((Number(process.env.ACC_PORT) || 4871) + 1).start();
  try { for (const on of [false, true]) { await b.ask({ do: 'dark', on }); await b.ask({ do: 'size', w: 1280, h: 820 }); for (const p of ['home', 'usage', 'settings/ais']) { await b.go(await b.named(`#/${p}`)); await wait(1200); await b.shot(path.join(to, `own-${on ? 'dark' : 'light'}-${p.replace('/', '-')}.png`)); console.log(`ok own ${p}`); } } } catch (e) { console.log(`FAIL own pictures: ${e.message}`); process.exitCode = 1; } finally { await b.stop(); }
}
