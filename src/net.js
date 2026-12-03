// The ways a shared board's messages travel: the relay (a WebSocket, reconnecting by itself)
// and, between tabs of this browser, a BroadcastChannel. Both carry bytes; session.js knows
// what is in them.
//
// Browser only.

export class RelayTransport {
  /** @param {string} url  wss://…/room/<id> */
  constructor(url) {
    this.url = url;
    this.onmessage = null;
    /** called on every (re)connection: the session says hello again, and catches up */
    this.onopen = null;
    /** @type {((status: 'connecting'|'open'|'offline') => void) | null} */
    this.onstatus = null;
    this.status = 'connecting';
    this.closed = false;
    this.delay = 1000;
    this.#connect();
  }

  #set(status) { this.status = status; this.onstatus?.(status); }

  #connect() {
    if (this.closed) return;
    this.#set('connecting');
    let ws;
    try { ws = new WebSocket(this.url); } catch { this.#retry(); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => { this.delay = 1000; this.#set('open'); this.onopen?.(); };
    ws.onmessage = (e) => { if (e.data instanceof ArrayBuffer) this.onmessage?.(new Uint8Array(e.data)); };
    ws.onclose = () => { if (this.ws === ws) this.#retry(); };
  }

  #retry() {
    if (this.closed) return;
    this.#set('offline');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#connect(), this.delay * (0.75 + Math.random() / 2));
    this.delay = Math.min(this.delay * 2, 30000);
  }

  /** Messages sent while offline are dropped: on reconnecting, everyone catches up anyway. */
  send(bytes) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(bytes); }

  /** Try again now (the network came back). */
  retryNow() { if (this.status === 'offline') { this.delay = 1000; clearTimeout(this.timer); this.#connect(); } }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    try { this.ws?.close(1000); } catch { /* closed */ }
  }
}

export class TabTransport {
  constructor(name) {
    this.onmessage = null;
    this.bc = new BroadcastChannel(name);
    this.bc.onmessage = (e) => { if (e.data instanceof Uint8Array) this.onmessage?.(e.data); };
  }
  send(bytes) { this.bc.postMessage(bytes); }
  close() { this.bc.close(); }
}

/** One transport over both: sends on each, receives from each. */
export function both(tab, relay) {
  const t = {
    onmessage: null,
    send(bytes) { tab.send(bytes); relay?.send(bytes); },
    close() { tab.close(); relay?.close(); },
  };
  tab.onmessage = (m) => t.onmessage?.(m);
  if (relay) relay.onmessage = (m) => t.onmessage?.(m);
  return t;
}
