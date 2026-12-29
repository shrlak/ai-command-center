// The app with thousands of chats, a chat with 1,500 messages, and difficult text.   node many.mjs [chats]
import { App, wait } from './app.mjs';
process.env.ACC_DEMO_MANY ||= process.argv[2] || '3200';
const a = new App(4875), began = Date.now(); let bad = 0; await a.start(); console.log(`started in ${((Date.now() - began) / 1000).toFixed(1)} s`);
const use = () => a.ask({ do: 'use' }), row = { role: 'Button', label: /question \d+/ };
const step = async (name, f) => { const t = Date.now(), x = await use(); try { const said = await f(), y = await use(); console.log(`ok   ${name}: ${Date.now() - t} ms, ${((y.cpu - x.cpu) * 1000).toFixed(0)} ms of processor time, ${y.mb} MB${said ? `, ${said}` : ''}`); } catch (e) { bad++; console.log(`FAIL ${name}: ${e.message.slice(0, 400)}`); } };
await step('the list', async () => { await a.go('#/chats'); await a.sees({ role: 'Button', label: /^Tests for the CSV/ }); });
await step('by time', async () => { await a.pick('Arrange chats', 'Newest'); await a.sees({ role: 'Button', label: /^Tests for the CSV/ }); });
await step('down to the very last chat', async () => {
  const { counts: { all } } = await a.api('chats?limit=1'); let last = 0, n = 0;
  for (; n < 200; n++) { const s = await a.ask({ do: 'scroll', x: 200, y: 600, to: 'end' }); await wait(120); if ((await a.all({ role: 'Button', label: new RegExp(`question ${Number(process.env.ACC_DEMO_MANY) - 1}\\b`) })).length) return `${n + 1} times to the end, ${all} chats, ${Math.round(s.tall)} points tall`; last = s.tall; }
  throw new Error(`not there after ${n} times, ${Math.round(last)} points tall`);
});
await step('a search in all messages', async () => { await a.ask({ do: 'scroll', x: 200, y: 600, to: 'start' }); await a.type('Search every message', 'question 2718'); await a.sees({ role: 'Button', label: /question 2718/ }); });
await step('the search away again', async () => { await a.press('Clear search'); await a.sees({ role: 'Button', label: /^Tests for the CSV/ }); });
await step('a chat with 1,500 messages', async () => { await a.go('#/chats/chatgpt-export%3Along'); await a.sees({ text: /This was answer 750/ }); });
await step('its first message', async () => { for (let n = 0; n < 200; n++) { await a.ask({ do: 'scroll', x: 800, y: 400, to: 'start' }); await wait(120); if ((await a.all({ text: /^Question 1$/ })).length) return `${n} times “Show earlier messages”`; await a.press('Show earlier messages').catch(() => {}); if (process.env.TELL) console.log(`     ${n + 1}: ${Date.now() - began} ms, ${(await use()).mb} MB`); } throw new Error('not there after 200 times'); });
await step('formulas', async () => { await a.go('#/chats/chatgpt-export%3Amath'); await a.sees({ text: /The stress is/ }); await a.sees({ text: /\$5 to \$10, or \$20\/month/ }); const u = await a.until(async () => { const u = await use(); return u.odd > 0 && u; }, 'the formulas drawn'); await wait(400); if (u.odd !== 1) throw new Error(`${u.odd} formulas couldn't be read`); if (process.env.SHOTS) await a.shot(`${process.env.SHOTS}/math.png`); });
await step('wide things', async () => { await a.go('#/chats/chatgpt-export%3Awide'); await a.sees({ text: /6061-T6/ }); if (process.env.SHOTS) await a.shot(`${process.env.SHOTS}/wide.png`); });
await step('a long title and odd signs', async () => { await a.go('#/chats/chatgpt-export%3Anames'); await a.sees({ text: /First point/ }); if (process.env.SHOTS) await a.shot(`${process.env.SHOTS}/names.png`); });
await step('idle for five seconds', async () => { await a.go('#/chats'); await wait(5000); });
await a.stop(); console.log(bad ? `${bad} failed` : 'all right'); process.exit(bad ? 1 : 0);
