import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge3, fingerprint, itemHash } from '../src/merge.js';
import { makeStroke, makeText, transformItem } from '../src/board.js';

const pen = (id, x, z = 1) => makeStroke({ id, tool: 'pen', color: '#000000', size: 2, pts: [x, 0, 0.5, x + 10, 0, 0.5], z });
const ids = (items) => items.map((it) => it.id).sort();

test('the hash is of the item as stored: same item, same hash; a move changes it', () => {
  const a = pen('a', 0);
  assert.equal(itemHash(a), itemHash(pen('a', 0)));
  assert.notEqual(itemHash(a), itemHash(transformItem(a, 1, 5, 0)));
  assert.match(itemHash(a), /^[0-9a-z]{4,}$/);
});

test('nothing changed on either side: nothing to do', () => {
  const items = [pen('a', 0), pen('b', 50, 2)];
  const m = merge3(fingerprint(items), items, items);
  assert.deepEqual(m.remove, []);
  assert.deepEqual(m.add, []);
  assert.equal(m.differs, false);
  assert.equal(m.conflicts, 0);
});

test('each side keeps its own changes: added, moved, deleted', () => {
  const a = pen('a', 0), b = pen('b', 50), c = pen('c', 100), d = pen('d', 150);
  const base = fingerprint([a, b, c, d]);
  const aHere = transformItem(a, 1, 0, 30);          // moved here
  const bThere = transformItem(b, 1, 0, 40);         // moved there
  const here = [aHere, b, d, pen('new-here', 300)];  // c deleted here
  const there = [a, bThere, c, pen('new-there', 400)]; // d deleted there
  const m = merge3(base, here, there);
  assert.deepEqual(ids(m.items), ['a', 'b', 'new-here', 'new-there']);
  assert.equal(m.items.find((it) => it.id === 'a'), aHere);
  assert.equal(m.items.find((it) => it.id === 'b'), bThere);
  assert.equal(m.conflicts, 0);
  // what the board here must do to become the merge
  assert.deepEqual(m.remove.sort(), ['b', 'd']);
  assert.deepEqual(ids(m.add), ['b', 'new-there']);
  assert.equal(m.differs, true, 'the file lacks what was done here');
});

test('only the file changed: the board takes it, and the file needs no commit', () => {
  const a = pen('a', 0), b = pen('b', 50);
  const base = fingerprint([a, b]);
  const there = [transformItem(a, 1, 9, 9), pen('n', 200)];
  const m = merge3(base, [a, b], there);
  assert.deepEqual(ids(m.items), ['a', 'n']);
  assert.equal(m.differs, false);
  assert.deepEqual(m.remove.sort(), ['a', 'b']);
});

test('changed on both sides: here wins, counted; a deletion loses to a change', () => {
  const a = pen('a', 0), b = pen('b', 50);
  const base = fingerprint([a, b]);
  const aHere = transformItem(a, 1, 1, 0), aThere = transformItem(a, 1, 2, 0);
  const bThere = transformItem(b, 1, 0, 5);
  const m = merge3(base, [aHere], [aThere, bThere]); // b deleted here, changed there
  assert.equal(m.items.find((it) => it.id === 'a'), aHere);
  assert.equal(m.items.find((it) => it.id === 'b'), bThere);
  assert.equal(m.conflicts, 2);
});

test('the same change on both sides is no conflict', () => {
  const a = pen('a', 0);
  const moved = transformItem(a, 1, 3, 3);
  const m = merge3(fingerprint([a]), [moved], [transformItem(a, 1, 3, 3)]);
  assert.equal(m.conflicts, 0);
  assert.equal(m.differs, false);
  assert.deepEqual(m.add, []);
});

test('never agreed (no base): everything from both, here wins where both have an item', () => {
  const t = makeText({ id: 't', x: 0, y: 0, text: 'here', size: 20, color: '#000000', z: 1 });
  const t2 = makeText({ id: 't', x: 0, y: 0, text: 'there', size: 20, color: '#000000', z: 1 });
  const m = merge3(null, [t, pen('x', 5)], [t2, pen('y', 9)]);
  assert.deepEqual(ids(m.items), ['t', 'x', 'y']);
  assert.equal(m.items.find((it) => it.id === 't').text, 'here');
  assert.equal(m.conflicts, 1);
  assert.equal(m.differs, true);
});

test('the merge comes bottom to top', () => {
  const m = merge3(null, [pen('a', 0, 5)], [pen('b', 0, 2), pen('c', 0, 9)]);
  assert.deepEqual(m.items.map((it) => it.z), [2, 5, 9]);
});

test('an item written to a file and read back (keeping ids) hashes the same', async () => {
  const { toSVG, fromSVG } = await import('../src/svgfile.js');
  const { makeImage } = await import('../src/board.js');
  const items = [
    makeStroke({ id: 's1', tool: 'highlighter', color: '#ffd43b', size: 14, pts: [0.13, 1.27, 0.5, 30.5, 2.25, 0.61, 60, 4, 0.33], z: 3 }),
    makeText({ id: 't1', x: 10.5, y: -3.25, text: 'Hi $x^2$ <b> & "q"', size: 20, color: '#1f5fbf', w: 120.33, h: 28, z: 7 }),
    makeImage({ id: 'i1', x: 5, y: 5, w: 100, h: 50, asset: 'a'.repeat(64), z: 9 }),
  ];
  const assets = new Map([['a'.repeat(64), 'data:image/png;base64,iVBORw0KGgo=']]);
  const back = fromSVG(toSVG(items, {}, assets), { keep: true }).items;
  assert.deepEqual(fingerprint(back), fingerprint(items));
});
