// Where the time goes while older messages of a very long chat are put in.   node slow.mjs [depth]
import { execFile } from 'node:child_process';
import { App, wait } from './app.mjs';
process.env.ACC_DEMO_MANY ||= '50';
const a = await new App(4878).start(); await a.go('#/chats/chatgpt-export%3Along'); await a.sees({ text: /This was answer 750/ }); await wait(1000);
const use = async () => (await a.ask({ do: 'use' })).cpu;
const looks = async () => { const x = await use(); await a.all({ text: /^Question 1$/ }); return Math.round((await use() - x) * 1000); };
console.log(`reading the page for the check: ${await looks()} ms`);
const traced = new Promise((yes) => execFile('sample', [String(a.pid), '6', '-mayDie'], { encoding: 'utf8', maxBuffer: 1e9 }, (e, out) => yes(out || e.message)));
await wait(300);
for (let n = 0; n < 4; n++) { const x = await use(); await a.ask({ do: 'scroll', x: 800, y: 400, to: 'start' }); const y = await use(); await wait(100); const z = await use(); await a.press('Show earlier messages'); const p = await use(); await wait(500); console.log(`scroll ${Math.round((y - x) * 1000)}, after ${Math.round((z - y) * 1000)}, press ${Math.round((p - z) * 1000)}, after ${Math.round((await use() - p) * 1000)} ms`); }
console.log(`reading the page for the check: ${await looks()} ms`);
const depth = Number(process.argv[2]) || 40, text = await traced, lines = text.slice(text.indexOf('Call graph'), text.indexOf('Total number')).split('\n');
// How long each function was busy, itself and everything it calls. Counted once where it calls itself.
const sum = new Map(), open = [];
for (const l of lines) { const m = l.match(/^([\s+!:|]*)(\d+)\s+(.+?)\s+\(in ([^)]*)\)/); if (!m) continue; const at = m[1].length; while (open.length && open.at(-1).at >= at) open.pop(); const name = `${m[3].slice(0, 110)}  (${m[4]})`; if (!open.some((o) => o.name === name)) sum.set(name, (sum.get(name) || 0) + Number(m[2])); open.push({ at, name }); }
const top = [...sum].sort((p, q) => q[1] - p[1]);
console.log('— in the app itself'); for (const [n, c] of top.filter(([n]) => n.includes('(AI Command Center')).slice(0, depth)) console.log(String(c).padStart(6), n);
console.log('— in the system'); for (const [n, c] of top.filter(([n]) => !n.includes('(AI Command Center')).slice(0, depth * 2)) console.log(String(c).padStart(6), n);
await a.stop();
