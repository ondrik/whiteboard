// A relay to try shared boards on this computer: the same as relay.js (what one sends, the
// others in the room get), as a plain Node server with no dependencies.
//
//   node worker/dev-relay.mjs          # ws://localhost:8787/room/<id>
//
// The page uses it when it is served from localhost (src/config.js). It speaks just enough
// WebSocket (RFC 6455) for that: binary and text messages, ping, close.

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const PORT = Number(process.env.PORT ?? 8787);
const MAX_MESSAGE = 1024 * 1024;
const rooms = new Map();

function frame(opcode, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n])
    : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
    : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  return Buffer.concat([head, payload]);
}

const server = createServer((req, res) => { res.writeHead(426); res.end('expected a WebSocket'); });
server.on('upgrade', (req, socket) => {
  const m = /^\/room\/([a-z0-9]{1,40})$/.exec(req.url ?? '');
  const key = req.headers['sec-websocket-key'];
  if (!m || !key) { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const room = rooms.get(m[1]) ?? new Set();
  rooms.set(m[1], room);
  room.add(socket);
  let buf = Buffer.alloc(0);
  let parts = [], partOp = 0;
  const leave = () => { room.delete(socket); if (!room.size) rooms.delete(m[1]); };
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > MAX_MESSAGE) { socket.destroy(); return; }
      const mask = masked ? buf.subarray(off, off + 4) : null;
      off += masked ? 4 : 0;
      if (buf.length < off + len) return;
      const data = Buffer.from(buf.subarray(off, off + len));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + len);
      if (op === 8) { socket.end(frame(8, Buffer.alloc(0))); leave(); return; }
      if (op === 9) { socket.write(frame(10, data)); continue; }
      if (op === 10) continue;
      if (op !== 0) { partOp = op; parts = []; }
      parts.push(data);
      if (!fin) continue;
      const msg = frame(partOp, Buffer.concat(parts));
      parts = [];
      for (const other of room) if (other !== socket) other.write(msg);
    }
  });
  socket.on('close', leave);
  socket.on('error', leave);
});
server.listen(PORT, '127.0.0.1', () => console.log(`whiteboard dev relay on ws://localhost:${PORT}/room/<id>`));
