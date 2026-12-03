import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hsvToHex, hexToHsv, normalHex, wheelAt, wheelPoint, remember } from '../src/colorwheel.js';

test('hsv to hex: the six pure colours, white, black, grey', () => {
  assert.equal(hsvToHex(0, 1, 1), '#ff0000');
  assert.equal(hsvToHex(60, 1, 1), '#ffff00');
  assert.equal(hsvToHex(120, 1, 1), '#00ff00');
  assert.equal(hsvToHex(180, 1, 1), '#00ffff');
  assert.equal(hsvToHex(240, 1, 1), '#0000ff');
  assert.equal(hsvToHex(300, 1, 1), '#ff00ff');
  assert.equal(hsvToHex(360, 1, 1), '#ff0000');
  assert.equal(hsvToHex(123, 0, 1), '#ffffff');
  assert.equal(hsvToHex(123, 1, 0), '#000000');
  assert.equal(hsvToHex(0, 0, 0.5), '#808080');
});

test('hex to hsv and back', () => {
  for (const c of ['#1b1f24', '#1f5fbf', '#c62f2f', '#1f7a4d', '#7a4bc2', '#d9730d', '#ffd43b', '#ffffff', '#000000']) {
    const { h, s, v } = hexToHsv(c);
    assert.equal(hsvToHex(h, s, v), c);
  }
  assert.deepEqual(hexToHsv('#ff0000'), { h: 0, s: 1, v: 1 });
  assert.deepEqual(hexToHsv('#0000ff'), { h: 240, s: 1, v: 1 });
});

test('hex is normalised, and nonsense refused', () => {
  assert.equal(normalHex('#ABC'), '#aabbcc');
  assert.equal(normalHex(' 1f5fbf '), '#1f5fbf');
  assert.equal(normalHex('#12345'), null);
  assert.equal(normalHex('red'), null);
  assert.equal(normalHex('#1f5fbg'), null);
});

test('the wheel: red at the top, clockwise; white in the middle; the rim beyond it', () => {
  assert.deepEqual(wheelAt(0, -100, 100), { h: 0, s: 1 });
  assert.deepEqual(wheelAt(100, 0, 100), { h: 90, s: 1 });
  assert.deepEqual(wheelAt(0, 50, 100), { h: 180, s: 0.5 });
  assert.deepEqual(wheelAt(-300, 0, 100), { h: 270, s: 1 });
  assert.deepEqual(wheelAt(0, 0, 100), { h: 0, s: 0 });
  for (const [h, s] of [[0, 1], [45, 0.3], [200, 0.8], [330, 0.05]]) {
    const p = wheelPoint(h, s, 90);
    const back = wheelAt(p.x, p.y, 90);
    assert.ok(Math.abs(back.h - h) < 1e-9 && Math.abs(back.s - s) < 1e-9, `${h} ${s}`);
  }
});

test('recent colours: newest first, no repeats, a few', () => {
  let r = [];
  for (const c of ['#111111', '#222222', '#111111', 'nonsense', '#ABC']) r = remember(r, c, 3);
  assert.deepEqual(r, ['#aabbcc', '#111111', '#222222']);
  r = remember(r, '#333333', 3);
  assert.deepEqual(r, ['#333333', '#aabbcc', '#111111']);
});
