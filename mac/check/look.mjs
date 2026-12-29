// node look.mjs '#/chats' [picture.png] prints what the app shows there.
import { App, tree } from './app.mjs';
const a = await new App(Number(process.env.ACC_PORT) || 4871).start();
try {
  await a.go(await a.named(process.argv[2]) || '#/home'); await new Promise((r) => setTimeout(r, 1500));
  console.log(tree((await a.look()).seen)); if (process.argv[3]) console.log(await a.shot(process.argv[3]));
  console.log(JSON.stringify((await a.ask({ do: 'windows' })).windows));
} finally { await a.stop(); }
