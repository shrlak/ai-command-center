// What the app is doing after a menu was opened, for finding out why it stays open.
import { App, wait } from './app.mjs';
const a = await new App(4877).start(); await a.go(await a.named('#/chats/~Rename the calibration')); await wait(800);
const b = (await a.all({ role: 'MenuButton' })).concat(await a.all({ role: 'PopUpButton' })); console.log(b.map((x) => `${x.role} ${x.label}`).join(' | '));
for (const x of b.slice(0, 3)) { const r = await a.ask({ do: 'items', role: x.role, label: x.label }); console.log(x.label, r.ok, r.items?.length, (await a.ask({ do: 'use' })).mode); if ((await a.ask({ do: 'use' })).mode !== 'kCFRunLoopDefaultMode') { console.log(a.busy().split('\n').slice(0, 60).map((l) => l.replace(/\s+\(in [^)]*\).*/, '').slice(0, 170)).join('\n')); break; } }
await a.stop();
