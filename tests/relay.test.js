import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, Room, MAX_PEERS, MAX_MESSAGE } from '../worker/relay.js';

const env = (room) => ({
  ALLOWED_ORIGINS: 'https://whiteboard-app.github.io, http://localhost:8000',
  ROOMS: { idFromName: (n) => n, get: (id) => ({ fetch: async () => new Response(`room ${id}`) }) },
  ...room,
});
const req = (path, headers = {}) => new Request(`https://relay.example${path}`, { headers: { Origin: 'https://whiteboard-app.github.io', Upgrade: 'websocket', ...headers } });

test('connections go to their board\'s room', async () => {
  const r = await handle(req('/room/abc123'), env());
  assert.equal(await r.text(), 'room abc123');
});

test('refused: other pages, other paths, bad room names, plain requests', async () => {
  assert.equal((await handle(req('/room/abc', { Origin: 'https://evil.example' }), env())).status, 403);
  assert.equal((await handle(req('/room/abc', { Origin: '' }), env())).status, 403);
  assert.equal((await handle(req('/rooms/abc'), env())).status, 404);
  assert.equal((await handle(req('/room/ABC'), env())).status, 404);
  assert.equal((await handle(req('/room/a/b'), env())).status, 404);
  assert.equal((await handle(req('/room/abc', { Upgrade: '' }), env())).status, 426);
});

/** A room with fake sockets. */
function room(n) {
  const sockets = Array.from({ length: n }, (_, i) => ({ i, got: [], closed: null, send(m) { this.got.push(m); }, close(code) { this.closed = code; } }));
  return { sockets, room: new Room({ getWebSockets: () => sockets, acceptWebSocket: () => {} }) };
}

test('what one sends, the others get, not itself', () => {
  const { sockets, room: r } = room(3);
  const msg = new Uint8Array([1, 2, 3]).buffer;
  r.webSocketMessage(sockets[0], msg);
  assert.deepEqual(sockets.map((s) => s.got.length), [0, 1, 1]);
  assert.equal(sockets[1].got[0], msg);
});

test('a message too big closes its sender; one that fails to send does not stop the rest', () => {
  const { sockets, room: r } = room(3);
  r.webSocketMessage(sockets[0], new Uint8Array(MAX_MESSAGE + 1).buffer);
  assert.equal(sockets[0].closed, 1009);
  assert.deepEqual(sockets.map((s) => s.got.length), [0, 0, 0]);
  sockets[1].send = () => { throw new Error('gone'); };
  r.webSocketMessage(sockets[0], new Uint8Array(4).buffer);
  assert.equal(sockets[2].got.length, 1);
});

test('a full room takes no one else', async () => {
  const { room: r } = room(MAX_PEERS);
  assert.equal((await r.fetch()).status, 503);
});

test('the pages allowed are the site and local development, in wrangler.toml', async () => {
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /ALLOWED_ORIGINS = "https:\/\/whiteboard-app\.github\.io,http:\/\/localhost:8000/);
  assert.match(toml, /new_sqlite_classes = \["Room"\]/);
});
