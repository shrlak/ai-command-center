// Runs the local server in a process of its own, so a long import never makes the windows stutter.
// Electron has a port for messages. The native app writes and reads lines of JSON, and when it's gone, this process ends too.
const port = process.parentPort || await lines();
async function lines() {
  const { createInterface } = await import('node:readline');
  const input = createInterface({ input: process.stdin }).on('close', () => process.exit(0));
  return { postMessage: (m) => process.stdout.write(`${JSON.stringify(m)}\n`), on: (_, fn) => input.on('line', (l) => { let data; try { data = JSON.parse(l); } catch { return; } fn({ data }); }) };
}
const warn = process.emitWarning;
process.emitWarning = (w, ...a) => { if (!/SQLite/i.test(String(w?.message || w))) warn.call(process, w, ...a); };

if (process.env.ACC_DEMO_APP) await (await import('../demo/setup.mjs')).prepare();
const { applySettings, createServer, live, pendingInstall, restartToUpdate, startBackground, updateWhileAway, wake } = await import('../server/index.mjs');
const { listen } = await import('../server/events.mjs'), { shown } = await import('../server/notices.mjs');

const first = Number(process.env.ACC_PORT) || 4820;
let at = null;
for (let n = first; n < first + 30 && !at; n++) {
  const server = createServer(n);
  const err = await new Promise((done) => { server.once('error', done); server.listen(n, '127.0.0.1', () => done(null)); });
  if (!err) at = n; else if (err.code !== 'EADDRINUSE') throw err;
}
if (!at) throw new Error('No free port between 4820 and 4849');

let timer = null;
const send = () => { timer = null; port.postMessage({ live: live(), update: pendingInstall() }); };
const soon = () => { timer ??= setTimeout(send, 250); };
listen((type, data) => { if (type === 'restart') { send(); port.postMessage({ restart: { quiet: !!data.quiet } }); } else if (type === 'notice') port.postMessage({ notice: data }); else if (type !== 'room-delta' && type !== 'chat-delta') soon(); });
setInterval(soon, 30_000);

let started = false;
const start = () => { if (!started) { started = true; startBackground(); soon(); } };
port.on('message', ({ data }) => {
  // The tools are often installed in a folder that only the Terminal's PATH names.
  if (data.path !== undefined) { if (data.path) process.env.PATH = data.path; start(); }
  if (data.settings) { applySettings(data.settings); soon(); }
  if (data.wake) wake();
  if (data.restart) restartToUpdate(true);
  if (data.away) updateWhileAway(data.away);
  if (data.noticed !== undefined) shown(data.noticed);
});
port.postMessage({ port: at });
send();
setTimeout(start, 6000);
