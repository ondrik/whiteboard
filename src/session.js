// Taking part in a shared board: the messages browsers send each other through the relay (or
// between tabs), encrypted, signed, cut into pieces when large.
//
// Messages (JSON, then encrypted with the board's key):
//   hello  {name, entries, title}      I have come: here is all I have (nothing if I may
//                                      not edit)
//   state  {to, name, entries, title}  the answer to a hello: all I have
//   ops    {entries, title?}           I changed this
// (`title`: the board's name, [name, version], merged like an item)
//   aw     {name, aw}           where I am and what I point at (cursor, laser)
//   bye                         I am going
//   need   {ids}                who has these pictures?
//   asset  {id, type, data}     a picture (base64); checked against its id, the SHA-256
//
// On the wire a message is one frame: [0] + encrypted, or [1] + 64-byte signature + encrypted
// (signed with the board's private key: hello, state and ops from someone who may edit), or a
// piece of a larger frame: [2] + 8-byte id + index (2 bytes) + count (2 bytes) + bytes. Entries
// are taken only from signed frames, when the board has a public key: a view link cannot edit.
//
// Pure apart from Web Crypto, tested headless with a relay made of arrays.

import { encrypt, decrypt, sign, verify, sha256 } from './crypto.js';
import { IMAGE_TYPES } from './svgfile.js';

const PIECE = 192 * 1024;
const MAX_FRAME = 64 * 1024 * 1024;
const QUIET_MS = 30000; // a peer not heard from for this long has gone
const te = new TextEncoder(), td = new TextDecoder();

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * @typedef {{send(bytes: Uint8Array): void, onmessage: ((bytes: Uint8Array) => void) | null}} Transport
 * @typedef {{name: string, seen: number}} Peer
 */

export class Session {
  /**
   * @param {{
   *   peer: string, name: string, transport: Transport,
   *   key?: CryptoKey | null, signer?: CryptoKey | null, verifier?: CryptoKey | null,
   *   snapshot: () => import('./sync.js').Entry[],
   *   apply: (entries: import('./sync.js').Entry[]) => void,
   *   title?: () => [string, import('./sync.js').Version] | null,
   *   onTitle?: (title: [string, import('./sync.js').Version]) => void,
   *   getAsset?: (id: string) => Promise<{type: string, bytes: Uint8Array} | null>,
   *   putAsset?: (id: string, type: string, bytes: Uint8Array) => Promise<void>,
   *   onPeers?: (peers: Map<string, Peer>) => void,
   *   onAwareness?: (peer: string, aw: any) => void,
   *   onTrouble?: (what: string) => void,
   *   now?: () => number,
   * }} o
   */
  constructor(o) {
    this.o = o;
    this.peer = o.peer;
    this.name = o.name;
    /** @type {Map<string, Peer>} */
    this.peers = new Map();
    this.pieces = new Map();
    this.wanted = new Set();
    this.out = Promise.resolve();
    this.in = Promise.resolve();
    this.readable = 0; // messages read: if none ever is, the key (password) is wrong
    this.unreadable = 0;
    this.closed = false;
    o.transport.onmessage = (bytes) => { this.in = this.in.then(() => this.#receive(bytes)).catch((e) => this.o.onTrouble?.(`receive: ${e?.message ?? e}`)); };
  }

  /** May this browser change the board? (Not with a view link.) */
  get canWrite() { return !this.o.verifier || !!this.o.signer; }
  now() { return this.o.now?.() ?? Date.now(); }

  /** Say hello (again, after the relay connection came back): everyone answers with all they have. */
  start() { return this.#send({ t: 'hello', name: this.name, ...this.#all() }, true); }

  /** All this browser has, if it may edit. */
  #all() { return this.canWrite ? { entries: this.o.snapshot(), title: this.o.title?.() ?? null } : { entries: [] }; }

  /** Changes made here. */
  changed(entries) { if (entries.length && this.canWrite) return this.#send({ t: 'ops', entries }, true); }

  /** The board was renamed here. */
  renamed() { if (this.canWrite) return this.#send({ t: 'ops', entries: [], title: this.o.title?.() ?? null }, true); }

  /** Someone's name changed (this browser's). */
  setName(name) { this.name = name; return this.aware(null); }

  #take(msg, trusted) {
    if (!trusted) return;
    if (Array.isArray(msg.entries) && msg.entries.length) this.o.apply(msg.entries);
    const t = msg.title;
    if (Array.isArray(t) && typeof t[0] === 'string' && t[0].trim() && Array.isArray(t[1])) this.o.onTitle?.([t[0].slice(0, 200), t[1]]);
  }

  /** Where this browser's pointer is, what it points at. */
  aware(aw) { return this.#send({ t: 'aw', name: this.name, aw }, false); }

  /** Ask for pictures this browser does not have. */
  want(ids) {
    const fresh = ids.filter((id) => !this.wanted.has(id));
    for (const id of fresh) this.wanted.add(id);
    if (fresh.length) return this.#send({ t: 'need', ids: fresh }, false);
  }

  /** Forget peers that have gone quiet. */
  tick() {
    const t = this.now();
    let gone = false;
    for (const [id, p] of this.peers) if (t - p.seen > QUIET_MS) { this.peers.delete(id); gone = true; }
    if (gone) this.o.onPeers?.(this.peers);
  }

  async close() {
    if (this.closed) return;
    await this.#send({ t: 'bye' }, false);
    await this.out;
    this.closed = true;
  }

  // ---- sending -------------------------------------------------------------------

  #send(msg, signed) {
    if (this.closed) return this.out;
    this.out = this.out.then(async () => {
      const plain = te.encode(JSON.stringify({ ...msg, from: this.peer }));
      const payload = this.o.key ? await encrypt(this.o.key, plain) : plain;
      const frame = signed && this.o.signer
        ? concat([1], await sign(this.o.signer, payload), payload)
        : concat([0], payload);
      if (frame.length <= PIECE) { this.o.transport.send(frame); return; }
      const id = globalThis.crypto.getRandomValues(new Uint8Array(8));
      const n = Math.ceil(frame.length / PIECE);
      for (let i = 0; i < n; i++) {
        this.o.transport.send(concat([2], id, [i >> 8, i & 255], [n >> 8, n & 255], frame.subarray(i * PIECE, (i + 1) * PIECE)));
      }
    }).catch((e) => this.o.onTrouble?.(`send: ${e?.message ?? e}`));
    return this.out;
  }

  // ---- receiving -----------------------------------------------------------------

  async #receive(frame) {
    if (this.closed || !(frame instanceof Uint8Array) || !frame.length) return;
    if (frame[0] === 2) {
      if (frame.length < 13) return;
      const id = hex(frame.subarray(1, 9));
      const i = (frame[9] << 8) | frame[10], n = (frame[11] << 8) | frame[12];
      if (!n || i >= n || n * PIECE > MAX_FRAME) return;
      let p = this.pieces.get(id);
      if (!p) { p = { n, got: 0, parts: new Array(n), t: this.now() }; this.pieces.set(id, p); }
      if (p.n !== n || p.parts[i]) return;
      p.parts[i] = frame.slice(13);
      if (++p.got < n) return;
      this.pieces.delete(id);
      // pieces of a frame that never completes are dropped after a while
      for (const [k, q] of this.pieces) if (this.now() - q.t > 120000) this.pieces.delete(k);
      return this.#receive(concat(...p.parts));
    }
    if (frame[0] !== 0 && frame[0] !== 1) return;
    const signed = frame[0] === 1;
    if (signed && frame.length < 65) return;
    const payload = frame.subarray(signed ? 65 : 1);
    const trusted = !this.o.verifier || (signed && await verify(this.o.verifier, frame.subarray(1, 65), payload));
    let msg;
    try {
      const plain = this.o.key ? await decrypt(this.o.key, payload) : payload;
      msg = JSON.parse(td.decode(plain));
    } catch {
      // the first answer to our hello cannot be read, and none ever could: the key (or the
      // password) is not this board's
      if (!this.readable && ++this.unreadable === 1) this.o.onTrouble?.('unreadable');
      return;
    }
    this.readable++;
    if (!msg || typeof msg !== 'object' || typeof msg.from !== 'string' || msg.from === this.peer) return;
    const from = msg.from.slice(0, 40);
    const name = typeof msg.name === 'string' ? msg.name.slice(0, 60) : this.peers.get(from)?.name ?? '';
    if (msg.t !== 'bye') {
      const known = this.peers.has(from);
      this.peers.set(from, { name, seen: this.now() });
      if (!known || msg.t === 'hello') this.o.onPeers?.(this.peers);
    }
    switch (msg.t) {
      case 'hello':
        this.#take(msg, trusted);
        await this.#send({ t: 'state', to: from, name: this.name, ...this.#all() }, true);
        break;
      case 'state':
        if (msg.to === this.peer) this.#take(msg, trusted);
        break;
      case 'ops':
        this.#take(msg, trusted);
        break;
      case 'aw':
        if (msg.aw !== null) this.o.onAwareness?.(from, msg.aw);
        else this.o.onPeers?.(this.peers); // a new name
        break;
      case 'bye':
        if (this.peers.delete(from)) this.o.onPeers?.(this.peers);
        this.o.onAwareness?.(from, null);
        break;
      case 'need':
        for (const id of Array.isArray(msg.ids) ? msg.ids.slice(0, 100) : []) {
          const a = typeof id === 'string' && /^[0-9a-f]{64}$/.test(id) ? await this.o.getAsset?.(id) : null;
          if (a) await this.#send({ t: 'asset', id, type: a.type, data: toBase64(a.bytes) }, false);
        }
        break;
      case 'asset': {
        if (!this.wanted.has(msg.id) || !IMAGE_TYPES.includes(msg.type) || typeof msg.data !== 'string') break;
        let bytes;
        try { bytes = fromBase64(msg.data); } catch { break; }
        // a picture is named by its hash: anyone may send it, no one can send a false one
        if ((await sha256(bytes)) !== msg.id) break;
        this.wanted.delete(msg.id);
        await this.o.putAsset?.(msg.id, msg.type, bytes);
        break;
      }
    }
  }
}
