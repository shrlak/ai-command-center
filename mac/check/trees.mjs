// node trees.mjs '#/usage' '#/chats/~Compare beam' … prints what the app shows on each page, without the header.
import { App } from './app.mjs';
const a = await new App(Number(process.env.ACC_PORT) || 4872).start();
if (process.env.ABOUT) { await a.go(await a.named(process.argv[2])); await new Promise((r) => setTimeout(r, 900)); console.log((await a.ask({ do: 'about', role: process.env.ABOUT })).about.join('\n\n')); await a.stop(); process.exit(); }
try {
  for (let to of process.argv.slice(2)) {
    to = await a.named(to); await a.go(to); await new Promise((r) => setTimeout(r, 900));
    const { seen } = await a.look(), n = seen.findIndex((s) => s.label.startsWith('Status:'));
    console.log(`\n==== ${to} ${(await a.look()).ms} ms`);
    for (const s of seen.slice(n + 1)) if (s.role !== 'Window' && (s.label || s.value || !['Group', 'Button', 'OpaqueProviderGroup', 'ScrollArea'].includes(s.role))) console.log(`${' '.repeat(Math.max(0, s.depth - 2))}${s.role} “${s.label.slice(0, 95)}”${s.value ? ` = “${s.value.slice(0, 80)}”` : ''}${s.chosen ? ' *' : ''}${s.on ? '' : ' off'}`);
  }
} finally { await a.stop(); }
