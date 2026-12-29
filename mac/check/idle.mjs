// How much the app uses while nobody touches it, on each page: percent of one processor core, and memory.
//   node idle.mjs [seconds]
import { App, wait } from './app.mjs';
const secs = Number(process.argv[2]) || 6, a = await new App(4874).start();
for (const to of ['#/home', '#/chats', '#/chats/~Compare beam', '#/chats/~Fix the menu', '#/groups/~pressure logger', '#/usage', '#/projects', '#/settings/general']) {
  await a.go(await a.named(to)); await wait(1500); const x = await a.ask({ do: 'use' }), t = Date.now(); await wait(secs * 1000); const y = await a.ask({ do: 'use' });
  console.log(`${to}: ${((y.cpu - x.cpu) / ((Date.now() - t) / 1000) * 100).toFixed(1)} %, ${y.mb} MB`);
}
await a.stop();
