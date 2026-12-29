// For finding out what something is called.
import { App, tree, wait } from './app.mjs';
const a = await new App(4879).start(), near = async (re) => console.log(tree((await a.look()).seen.filter((s) => re.test(s.label + s.value))));
await a.ask({ do: 'size', w: 1600, h: 900 }); const one = (await a.api('chats?limit=300')).chats, id = (t) => one.find((c) => c.title.includes(t)).id;
await a.go(`#/chats/${encodeURIComponent(id('Tests for the CSV'))}?beside=${encodeURIComponent(`chats/${id('Add retry')}`)}`); await wait(800); await near(/Width/);
for (let i = 0; i < 4; i++) { console.log(JSON.stringify(await a.ask({ do: 'adjust', label: 'Width of the two sides', up: true }))); await wait(200); await near(/Width/); }
await a.go('#/groups/new'); await a.press('Choose what they can open'); await wait(900); await near(/upload-api|Sensor logger/); await a.press('Cancel'); await wait(500);
await a.go(await a.named('#/groups/~pressure logger')); await a.press('Create issue', { last: true }); await wait(1200); await near(/Repository|Title|issue/);
await a.stop();
