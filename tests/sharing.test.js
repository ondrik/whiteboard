import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSecrets, linkKey, passwordKey, passwordCheck, signingKey, verifyingKey, encrypt, decrypt, sign, verify, b64u, unb64u, exportKey } from '../src/crypto.js';
import { parseHash, shareHash } from '../src/nav.js';
import { Replica, cmp, checkItem } from '../src/sync.js';
import { Session } from '../src/session.js';
import { Board, makeStroke, makeText, plain } from '../src/board.js';

const stroke = (x, z = 1) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, 0, 0.5, x + 10, 0, 0.5], z });

// ---- crypto ------------------------------------------------------------------------

test('base64url', () => {
  const b = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(unb64u(b64u(b)), b);
  assert.doesNotMatch(b64u(b), /[+/=]/);
  assert.throws(() => unb64u('a+b'));
});

test('encrypt, decrypt; a wrong key or a changed byte fails', async () => {
  const s = await newSecrets();
  const key = await linkKey(s.key);
  const ct = await encrypt(key, new TextEncoder().encode('hello'));
  assert.equal(new TextDecoder().decode(await decrypt(key, ct)), 'hello');
  const other = await linkKey((await newSecrets()).key);
  await assert.rejects(decrypt(other, ct));
  ct[20] ^= 1;
  await assert.rejects(decrypt(key, ct));
  await assert.rejects(linkKey(b64u(new Uint8Array(16))));
});

test('a password gives the same key for the same board, another for another', async () => {
  const a = await exportKey(await passwordKey('sesame', 'room1', 1000));
  assert.equal(await exportKey(await passwordKey('sesame', 'room1', 1000)), a);
  assert.notEqual(await exportKey(await passwordKey('sesame', 'room2', 1000)), a);
  assert.notEqual(await exportKey(await passwordKey('sesam', 'room1', 1000)), a);
});

test('signatures: the board\'s key signs, its public key checks', async () => {
  const s = await newSecrets();
  const data = new TextEncoder().encode('ops');
  const sig = await sign(await signingKey(s.d, s.pub), data);
  const v = await verifyingKey(s.pub);
  assert.ok(await verify(v, sig, data));
  assert.ok(!(await verify(v, sig, new TextEncoder().encode('opz'))));
  const other = await newSecrets();
  assert.ok(!(await verify(await verifyingKey(other.pub), sig, data)));
});

// ---- links ---------------------------------------------------------------------------

test('share links carry what they should, and only that', async () => {
  const s = await newSecrets();
  const edit = parseHash(shareHash('room1', s, true));
  assert.deepEqual(edit, { id: 'room1', share: { pub: s.pub, password: false, key: s.key, edit: s.d } });
  const view = parseHash(shareHash('room1', s, false));
  assert.equal(view.share.edit, undefined);
  assert.equal(view.share.key, s.key);
  const check = await passwordCheck(await exportKey(await passwordKey('sesame', 'room1', 1000)));
  const pw = parseHash(shareHash('room1', { ...s, password: true, check }, true));
  assert.equal(pw.share.key, undefined);
  assert.equal(pw.share.password, true);
  assert.equal(pw.share.check, check);
  assert.equal(await passwordCheck(await exportKey(await passwordKey('sesame', 'room1', 1000))), check, 'the same password passes');
  assert.notEqual(await passwordCheck(await exportKey(await passwordKey('sesam', 'room1', 1000))), check, 'another does not');
  assert.ok(!shareHash('room1', { ...s, password: true }, true).includes(s.key), 'a password board\'s link has no key');
  assert.deepEqual(parseHash('#board=abc'), { id: 'abc', share: null });
  assert.deepEqual(parseHash('#board=abc&pub=x.y&key=k'), { id: 'abc', share: null }, 'malformed secrets are no share');
  assert.equal(parseHash('#nothing'), null);
});

// ---- merging -------------------------------------------------------------------------

test('versions: the later wins, the peer breaks ties', () => {
  assert.ok(cmp([2, 'a'], [1, 'z']) > 0);
  assert.ok(cmp([1, 'b'], [1, 'a']) > 0);
  assert.equal(cmp([1, 'a'], [1, 'a']), 0);
});

test('two replicas converge whatever the order changes arrive in', () => {
  const a = new Replica('a'), b = new Replica('b');
  const s = stroke(0);
  const add = a.local({ removed: [], added: [s] });
  const moved = makeStroke({ ...s, pts: [5, 5, 0.5, 15, 5, 0.5] });
  const move = a.local({ removed: [s], added: [moved] });
  const del = b.remote([...move, ...add]); // the move arrives first
  assert.deepEqual(del.added.map((i) => i.pts[0]), [5], 'the older add loses to the move');
  const later = b.local({ removed: [moved], added: [] });
  const r = a.remote(later);
  assert.deepEqual(r.removed, [s.id]);
  assert.deepEqual(a.remote(add).added, [], 'an old add cannot bring back what was deleted later');
  assert.ok(a.tombs.has(s.id) && b.tombs.has(s.id));
});

test('concurrent edits of one item: everyone keeps the same one', () => {
  const a = new Replica('a'), b = new Replica('b');
  const t = makeText({ x: 0, y: 0, text: 'x', size: 20, color: '#000000', w: 5, h: 5, z: 1 });
  const base = a.local({ removed: [], added: [t] });
  b.remote(base);
  const ea = a.local({ removed: [t], added: [makeText({ ...t, text: 'from a' })] });
  const eb = b.local({ removed: [t], added: [makeText({ ...t, text: 'from b' })] });
  const ra = a.remote(eb), rb = b.remote(ea);
  // same counter: peer 'b' > 'a', so b's edit wins on both sides
  assert.equal(ra.added[0]?.text, 'from b');
  assert.equal(rb.added.length, 0);
});

test('entries from elsewhere are checked like a file', () => {
  const r = new Replica('a');
  const ok = { id: 'abc', v: [1, 'b'], item: { ...plain(stroke(0)), id: 'abc' } };
  const bad = [
    null, { id: 'ABC!', v: [1, 'b'], item: null }, { id: 'abc', v: [1], item: null }, { id: 'abc', v: [-1, 'b'], item: null },
    { id: 'abc', v: [1, 'b'], item: { ...ok.item, color: 'javascript:' } }, { id: 'abc', v: [1, 'b'], item: { ...ok.item, z: 'top' } },
  ];
  assert.deepEqual(r.remote(bad), { removed: [], added: [] });
  assert.deepEqual(r.remote('nonsense'), { removed: [], added: [] });
  assert.equal(r.remote([ok]).added[0].id, 'abc');
  assert.equal(checkItem({ kind: 'text', x: 0, y: 0, text: 'a', size: 2, color: '#000000', w: 1, h: 1, z: 3 }, 'q').id, 'q');
});

test('the clock goes on from what was seen, so new changes win over old ones', () => {
  const r = new Replica('a', { versions: new Map([['x', [41, 'b']]]) });
  assert.deepEqual(r.tick(), [42, 'a']);
  r.remote([{ id: 'y', v: [100, 'c'], item: null }]);
  assert.deepEqual(r.tick(), [101, 'a']);
});

// ---- sessions over a relay made of arrays -------------------------------------------------

/** A relay: what one sends, the others get (asynchronously, like a network). */
function relay() {
  const ends = new Set();
  return {
    join() {
      const end = {
        onmessage: null,
        send(bytes) { for (const o of ends) if (o !== end && !o.cut) queueMicrotask(() => o.onmessage?.(bytes.slice())); },
      };
      ends.add(end);
      return end;
    },
  };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 1)); };

/** A browser: a board, its replica, its session. */
function browser(name, net, keys, items = []) {
  const board = new Board(items);
  const replica = new Replica(name);
  const assets = new Map();
  const seen = [];
  const session = new Session({
    peer: name, name, transport: net.join(), ...keys,
    snapshot: () => replica.snapshot(board.all()),
    apply: (entries) => { const { removed, added } = replica.remote(entries); board.applyRemote(removed, added); },
    getAsset: async (id) => assets.get(id) ?? null,
    putAsset: async (id, type, bytes) => { assets.set(id, { type, bytes }); },
    onAwareness: (peer, aw) => seen.push([peer, aw]),
  });
  board.onChange((c) => { if (!c.remote) session.changed(replica.local(c)); });
  return { board, replica, session, assets, seen };
}

async function keysFor(s, { edit = true, password = null } = {}) {
  return {
    key: password ? await passwordKey(password, 'room', 1000) : await linkKey(s.key),
    signer: edit ? await signingKey(s.d, s.pub) : null,
    verifier: await verifyingKey(s.pub),
  };
}

test('two browsers: what one has the other gets on joining; then every change, both ways', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const b = browser('b', net, await keysFor(s), [stroke(100)]);
  await b.session.start();
  await settle();
  assert.equal(a.board.size, 2);
  assert.equal(b.board.size, 2);
  a.board.commit([], [stroke(200)]);
  await settle();
  assert.equal(b.board.size, 3);
  const victim = b.board.all()[0];
  b.board.commit([victim], []);
  await settle();
  assert.ok(!a.board.has(victim.id));
  assert.ok(!a.board.canUndo || a.board.undoStack.length === 1, 'remote changes are not in the history');
  assert.deepEqual(a.session.peers.get('b')?.name, 'b');
});

test('a view link sees everything and changes nothing; awareness still goes both ways', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const v = browser('v', net, await keysFor(s, { edit: false }));
  assert.equal(v.session.canWrite, false);
  await v.session.start();
  await settle();
  assert.equal(v.board.size, 1, 'the viewer got the board');
  // a viewer that tries anyway (its board is not read-only here): its changes are ignored
  v.board.commit([], [stroke(500)]);
  await settle();
  assert.equal(a.board.size, 1);
  await v.session.aware({ cursor: [1, 2] });
  await settle();
  assert.deepEqual(a.seen.at(-1), ['v', { cursor: [1, 2] }]);
});

test('a wrong key reads nothing and says so; a forged signature is ignored', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const troubles = [];
  const wrong = browser('w', net, { ...(await keysFor(s)), key: await linkKey((await newSecrets()).key) });
  wrong.session.o.onTrouble = (t) => troubles.push(t);
  // someone with the encryption key but a signing key of their own
  const forger = await newSecrets();
  const f = browser('f', net, { ...(await keysFor(s)), signer: await signingKey(forger.d, forger.pub) });
  await wrong.session.start();
  await f.session.start();
  await settle();
  assert.equal(wrong.board.size, 0);
  assert.deepEqual(troubles, ['unreadable'], 'said once, as soon as the answer to its hello cannot be read');
  f.board.commit([], [stroke(900)]);
  await settle();
  assert.equal(a.board.size, 1, 'unsigned (or wrongly signed) changes are not taken');
  assert.equal(f.board.size, 2, 'the forger still reads the board (it has the key), and has its own stroke');
});

test('a password board: the same password joins', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s, { password: 'open sesame' }), [stroke(0)]);
  await a.session.start();
  const b = browser('b', net, await keysFor(s, { password: 'open sesame' }));
  await b.session.start();
  await settle();
  assert.equal(b.board.size, 1);
});

test('large messages travel in pieces', async () => {
  const s = await newSecrets();
  const net = relay();
  const big = [];
  for (let k = 0; k < 400; k++) {
    const pts = [];
    for (let i = 0; i < 300; i++) pts.push(k + i * 0.37, i * 1.13, 0.5);
    big.push(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts, z: k + 1 }));
  }
  const a = browser('a', net, await keysFor(s), big);
  await a.session.start();
  const b = browser('b', net, await keysFor(s));
  await b.session.start();
  await settle();
  await new Promise((r) => setTimeout(r, 200));
  await settle();
  assert.equal(b.board.size, 400);
});

test('pictures: asked for, sent, checked against their hash', async () => {
  const { sha256 } = await import('../src/crypto.js');
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s));
  const b = browser('b', net, await keysFor(s));
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const id = await sha256(bytes);
  a.assets.set(id, { type: 'image/png', bytes });
  await a.session.start();
  await b.session.start();
  await b.session.want([id]);
  await settle();
  assert.deepEqual(b.assets.get(id)?.bytes, bytes);
  // a picture that does not match its name is refused
  const fake = 'f'.repeat(64);
  a.assets.set(fake, { type: 'image/png', bytes });
  await b.session.want([fake]);
  await settle();
  assert.ok(!b.assets.has(fake));
});

test('a peer that says bye, or goes quiet, is gone', async () => {
  const s = await newSecrets();
  const net = relay();
  let t = 0;
  const a = browser('a', net, await keysFor(s));
  a.session.o.now = () => t;
  const b = browser('b', net, await keysFor(s));
  const c = browser('c', net, await keysFor(s));
  await a.session.start(); await b.session.start(); await c.session.start();
  await settle();
  assert.equal(a.session.peers.size, 2);
  await b.session.close();
  await settle();
  assert.deepEqual([...a.session.peers.keys()], ['c']);
  t = 60000;
  a.session.tick();
  assert.equal(a.session.peers.size, 0);
});

test('without keys (tabs of one unshared board) everything is taken as it is', async () => {
  const net = relay();
  const a = browser('a', net, {}, [stroke(0)]);
  const b = browser('b', net, {});
  await a.session.start(); await b.session.start();
  await settle();
  assert.equal(b.board.size, 1);
});

test('the board\'s name travels, the later one wins', async () => {
  const s = await newSecrets();
  const net = relay();
  const titles = { a: ['Algebra', [5, 'a']], b: ['Untitled', [1, 'b']] };
  const mk = async (n) => {
    const x = browser(n, net, await keysFor(s));
    x.session.o.title = () => titles[n];
    x.session.o.onTitle = (t) => { const { cmp } = { cmp: (p, q) => p[0] - q[0] || (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0) }; if (cmp(t[1], titles[n][1]) > 0) titles[n] = t; };
    return x;
  };
  const a = await mk('a'), b = await mk('b');
  await a.session.start(); await b.session.start();
  await settle();
  assert.equal(titles.b[0], 'Algebra');
  titles.b = ['Linear algebra', [9, 'b']];
  await b.session.renamed();
  await settle();
  assert.equal(titles.a[0], 'Linear algebra');
});
