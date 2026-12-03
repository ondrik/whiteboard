import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toScreen, toWorld, zoomAt, panBy, viewRect, fit, wheelZoomFactor, MIN_ZOOM, MAX_ZOOM } from '../src/camera.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≉ ${b}`);

test('screen and world are inverse', () => {
  const c = { x: -100, y: 50, zoom: 2.5 };
  const [sx, sy] = toScreen(c, 13, -7);
  const [wx, wy] = toWorld(c, sx, sy);
  near(wx, 13); near(wy, -7);
});

test('zooming keeps the point under the pointer still', () => {
  const c = { x: 10, y: 20, zoom: 1 };
  const before = toWorld(c, 300, 200);
  const z = zoomAt(c, 300, 200, 3);
  assert.equal(z.zoom, 3);
  const after = toWorld(z, 300, 200);
  near(after[0], before[0]); near(after[1], before[1]);
});

test('zoom stays within its limits', () => {
  assert.equal(zoomAt({ x: 0, y: 0, zoom: 1 }, 0, 0, 1e9).zoom, MAX_ZOOM);
  assert.equal(zoomAt({ x: 0, y: 0, zoom: 1 }, 0, 0, 1e-9).zoom, MIN_ZOOM);
});

test('panning moves the board with the pointer', () => {
  const c = { x: 0, y: 0, zoom: 2 };
  const p = panBy(c, 20, -10);
  assert.deepEqual(toScreen(p, 0, 0), [20, -10]);
});

test('the view rectangle', () => {
  assert.deepEqual(viewRect({ x: 10, y: 20, zoom: 2 }, 800, 600), [10, 20, 410, 320]);
});

test('fit shows a rectangle whole, centred, never above 100 %', () => {
  const c = fit([0, 0, 2000, 1000], 1000, 600, 50);
  assert.ok(c.zoom <= 0.5);
  const [x0, y0] = toScreen(c, 0, 0), [x1, y1] = toScreen(c, 2000, 1000);
  assert.ok(x0 >= 49.99 && x1 <= 950.01 && y0 >= 49.99 && y1 <= 550.01);
  near((x0 + x1) / 2, 500); near((y0 + y1) / 2, 300);
  assert.equal(fit([0, 0, 10, 10], 1000, 600).zoom, 1);
});

test('a wheel notch and a pinch both zoom a sensible amount', () => {
  const notch = wheelZoomFactor(-100);
  assert.ok(notch > 1.1 && notch < 1.4);
  assert.ok(wheelZoomFactor(100) < 1);
  const pinch = wheelZoomFactor(-3);
  assert.ok(pinch > 1 && pinch < 1.1);
  assert.ok(wheelZoomFactor(-3, 1) > 1); // lines
});
