import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/spatial.js';

test('finds what meets a rectangle, once', () => {
  const g = new Grid(100);
  g.insert('a', [0, 0, 10, 10]);
  g.insert('b', [50, 50, 250, 60]); // spans three cells
  g.insert('c', [1000, 1000, 1010, 1010]);
  assert.deepEqual(g.query([0, 0, 300, 300]).sort(), ['a', 'b']);
  assert.deepEqual(g.query([200, 55, 201, 56]), ['b']);
  assert.deepEqual(g.query([20, 20, 40, 40]), []); // same cell as a, but not its box
  assert.deepEqual(g.query([-1e6, -1e6, 1e6, 1e6]).sort(), ['a', 'b', 'c']); // too many cells: every box
});

test('remove and re-insert', () => {
  const g = new Grid(100);
  g.insert('a', [0, 0, 10, 10]);
  g.remove('a');
  assert.deepEqual(g.query([0, 0, 10, 10]), []);
  assert.equal(g.cells.size, 0);
  g.insert('a', [500, 500, 510, 510]);
  g.insert('a', [0, 0, 10, 10]); // moved
  assert.deepEqual(g.query([500, 500, 510, 510]), []);
  assert.deepEqual(g.query([0, 0, 10, 10]), ['a']);
  g.remove('nothing');
});

test('negative coordinates', () => {
  const g = new Grid(100);
  g.insert('a', [-150, -150, -140, -140]);
  assert.deepEqual(g.query([-200, -200, -100, -100]), ['a']);
  assert.deepEqual(g.query([0, 0, 100, 100]), []);
});

test('very large items are kept apart and still found', () => {
  const g = new Grid(10, 4);
  g.insert('huge', [0, 0, 1000, 1000]);
  assert.ok(g.big.has('huge'));
  assert.equal(g.cells.size, 0);
  assert.deepEqual(g.query([500, 500, 501, 501]), ['huge']);
  assert.deepEqual(g.query([2000, 2000, 2001, 2001]), []);
  g.remove('huge');
  assert.equal(g.big.size, 0);
});
