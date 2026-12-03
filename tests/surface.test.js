import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inkOn, contrast, LOOK } from '../src/surface.js';
import { PEN_COLORS, HIGHLIGHTER_COLORS } from '../src/editor.js';

test('on paper, the pens show as they are', () => {
  for (const c of PEN_COLORS) assert.equal(inkOn(c, 'paper'), c);
  for (const c of HIGHLIGHTER_COLORS) assert.equal(inkOn(c, 'paper'), c);
});

test('on the blackboard, every pen reads: black becomes white chalk', () => {
  const white = inkOn('#1b1f24', 'blackboard');
  assert.ok(contrast(white, LOOK.blackboard.fill) > 10, white);
  for (const c of PEN_COLORS) {
    const shown = inkOn(c, 'blackboard');
    assert.ok(contrast(shown, LOOK.blackboard.fill) >= 3, `${c} → ${shown}`);
  }
});

test('the hue is kept: blue stays blue, red stays red', () => {
  const blue = inkOn('#1f5fbf', 'blackboard');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(blue.slice(i, i + 2), 16));
  assert.ok(b > r && b > g, blue);
  const red = inkOn('#7a1010', 'blackboard');
  const [r2, g2, b2] = [1, 3, 5].map((i) => parseInt(red.slice(i, i + 2), 16));
  assert.ok(r2 > g2 && r2 > b2, red);
});

test('a light colour on the blackboard is kept; white chalk on paper becomes dark', () => {
  assert.equal(inkOn('#ffd43b', 'blackboard'), '#ffd43b');
  assert.equal(inkOn('#ffffff', 'blackboard'), '#ffffff');
  const onPaper = inkOn('#f4f4f4', 'paper');
  assert.ok(contrast(onPaper, LOOK.paper.fill) >= 3, onPaper);
  // a light yellow pen on paper is the user's choice: kept
  assert.equal(inkOn('#ffd43b', 'paper'), '#ffd43b');
});

test('there and back: black ink drawn, shown on the blackboard, is still black on paper', () => {
  assert.equal(inkOn('#000000', 'paper'), '#000000');
  assert.notEqual(inkOn('#000000', 'blackboard'), '#000000');
});

test('anything that is not a #rrggbb colour is left alone', () => {
  assert.equal(inkOn('red', 'blackboard'), 'red');
  assert.equal(inkOn(undefined, 'blackboard'), undefined);
});
