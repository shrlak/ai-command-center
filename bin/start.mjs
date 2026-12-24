#!/usr/bin/env node
import http from 'node:http';
import { spawn } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 15)) {
  console.error(`AI Command Center needs Node.js 22.15 or newer. This computer has ${process.versions.node}. Get the current version at https://nodejs.org`);
  process.exit(1);
}
// SQLite is built into Node. Its "experimental" notice means nothing to the person starting the app.
const warn = process.emitWarning;
process.emitWarning = (w, ...a) => { if (!/SQLite/i.test(String(w?.message || w))) warn.call(process, w, ...a); };

if (process.argv.includes('--demo')) await (await import('../demo/setup.mjs')).prepare();
const { createServer, startBackground } = await import('../server/index.mjs');

const open = (url) => {
  if (process.env.ACC_NO_OPEN || process.argv.includes('--no-open')) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};
const isOurs = (port) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port, path: '/', headers: { host: `localhost:${port}` }, timeout: 1500 }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => resolve(b.includes('<title>AI Command Center'))); }).on('error', () => resolve(false)).on('timeout', function () { this.destroy(); resolve(false); });
});

const first = Number(process.env.PORT) || (process.env.ACC_DEMO ? 4830 : 4820);
for (let port = first; ; port++) {
  const server = createServer(port);
  const err = await new Promise((resolve) => { server.once('error', resolve); server.listen(port, '127.0.0.1', () => resolve(null)); });
  if (!err) { console.log(`\n  AI Command Center${process.env.ACC_DEMO ? ' (sample data)' : ''} is running at http://localhost:${port}\n  Keep this window open. Press Ctrl+C to stop.\n`); startBackground(); open(`http://localhost:${port}`); break; }
  if (err.code !== 'EADDRINUSE') throw err;
  if (await isOurs(port)) { console.log(`Already running at http://localhost:${port}`); open(`http://localhost:${port}`); process.exit(0); }
  if (port > first + 20) { console.error('No free port found. Set one with PORT=5000 npm start'); process.exit(1); }
}
