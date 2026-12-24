// Stands in for the mailbox on Cloudflare in the demo and the tests: same address, same key check, same messages.
import { createHash } from 'node:crypto';
import http from 'node:http';

function frame(text) {
  const b = Buffer.from(text), n = b.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127]), (() => { const l = Buffer.alloc(8); l.writeBigUInt64BE(BigInt(n)); return l; })()]);
  return Buffer.concat([head, b]);
}
export function startFakeMailbox(key = 'sample', port = 0) {
  const open = new Set(), notes = [];
  let n = 0;
  const send = (list) => { for (const s of open) s.write(frame(JSON.stringify({ notes: list }))); };
  const server = http.createServer((req, res) => {
    if (req.url === '/') return res.end('AI Command Center mailbox');
    res.writeHead(req.headers.authorization === `Bearer ${key}` ? 426 : 403); res.end();
  });
  server.on('upgrade', (req, sock) => {
    if (req.headers.authorization !== `Bearer ${key}`) return sock.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
    open.add(sock);
    sock.on('close', () => open.delete(sock)).on('error', () => open.delete(sock));
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        const small = buf[1] & 127, head = small === 126 ? 4 : 2, len = small === 126 ? buf.readUInt16BE(2) : small;
        if (buf.length < head + 4 + len) return;
        const mask = buf.subarray(head, head + 4), text = Buffer.from(buf.subarray(head + 4, head + 4 + len).map((x, i) => x ^ mask[i % 4])).toString();
        const kind = buf[0] & 15; buf = buf.subarray(head + 4 + len);
        if (kind === 8) return sock.end();
        if (text === 'ping') sock.write(frame('pong'));
        else try { const m = JSON.parse(text); if (m.got) while (notes[0]?.n <= m.got) notes.shift(); if (m.empty) notes.length = 0; } catch { /* not ours */ }
      }
    });
    sock.write(frame(JSON.stringify({ notes })));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    server.unref();
    resolve({
      url: `http://127.0.0.1:${server.address().port}`, notes, open,
      /** What an AI does after a reply. */
      note: (o) => { const it = { n: ++n, you: '', status: 'waiting', done: null, total: null, at: Date.now(), ...o }; notes.push(it); send([it]); },
      cut: () => { for (const s of open) s.destroy(); },
      close: () => { for (const s of open) s.destroy(); server.close(); },
    });
  }));
}
