// The relay for whiteboard's shared boards: a Cloudflare Worker with one Durable Object per
// board ("room").
//
// Browsers on a shared board connect here with a WebSocket, to /room/<id>; whatever one sends,
// the others in the room get. That is all: the messages are encrypted with a key the relay
// never sees (it is in the share link's #fragment), and nothing is stored. A room holds at
// most MAX_PEERS connections and passes on messages of at most MAX_MESSAGE bytes.
//
// Configuration (wrangler.toml): ALLOWED_ORIGINS, the pages that may connect, comma-separated.

export const MAX_PEERS = 64;
export const MAX_MESSAGE = 1024 * 1024;
const ROOM = /^[a-z0-9]{1,40}$/;

/** The Worker: checks the request and hands the connection to the board's room. */
export async function handle(request, env) {
  const url = new URL(request.url);
  const m = /^\/room\/([^/]+)$/.exec(url.pathname);
  if (!m || !ROOM.test(m[1])) return new Response('not found', { status: 404 });
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return new Response('origin not allowed', { status: 403 });
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
  const room = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
  return room.fetch(request);
}

/** A board's room: the connections, and passing on what they send. */
export class Room {
  /** @param {DurableObjectState} ctx */
  constructor(ctx) { this.ctx = ctx; }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_PEERS) return new Response('room full', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    // hibernatable: the room sleeps (and costs nothing) between messages
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    const size = typeof message === 'string' ? message.length : message.byteLength;
    if (size > MAX_MESSAGE) { ws.close(1009, 'message too big'); return; }
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      try { other.send(message); } catch { /* gone: its close comes */ }
    }
  }

  webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* already closed */ }
  }

  webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch { /* already closed */ }
  }
}

export default { fetch: handle };
