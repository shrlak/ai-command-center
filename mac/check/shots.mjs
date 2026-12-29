// node shots.mjs <folder> takes pictures of pages and windows that need a few steps first, light and dark, wide and narrow.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { App, wait } from './app.mjs';

const to = path.resolve(process.argv[2] || 'shots'), a = await new App(Number(process.env.ACC_PORT) || 4871).start(); mkdirSync(to, { recursive: true });
const size = (w, h) => a.ask({ do: 'size', w, h }), dark = (on) => a.ask({ do: 'dark', on }), open = async (page) => { await a.go(await a.named(`#/${page}`)); await wait(1200); };
/** window: the one with this in its title. Without it, the main one. */
const take = async (name, window) => { try { await a.shot(path.join(to, `${name}.png`), window); console.log(`ok ${name}`); } catch (e) { console.log(`FAIL ${name}: ${e.message}`); process.exitCode = 1; } };
const step = async (name, f) => { try { await f(); } catch (e) { console.log(`FAIL ${name}: ${e.message.slice(0, 300)}`); process.exitCode = 1; } };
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
  await dark(false); await size(1280, 820);
  await step('own window', async () => { await open('chats/~Add retry'); await a.menu('File', 'Open Chat in a New Window'); await wait(1800); await take('own-window', 'Add retry'); await a.ask({ do: 'close', title: 'Add retry' }); });
  await step('quick question', async () => { await a.menu('File', 'Quick Question'); await wait(900); await take('quick-question', 'Quick question'); await a.key('escape', [], 'Quick question'); });
  await step('side by side', async () => { await size(1500, 900); const id = (await a.named('#/chats/~Tests for the CSV')).slice(8); await a.go(`${await a.named('#/chats/~Add retry')}?beside=${encodeURIComponent(`chats/${decodeURIComponent(id)}`)}`); await wait(1500); await take('side-by-side'); });
} finally { await a.stop(); }
