import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../src/editor.js';
import { Board, makeStroke } from '../src/board.js';

function setup(items = []) {
  const ed = new Editor(new Board(items));
  ed.setViewport(1000, 800);
  ed.setCamera({ x: 0, y: 0, zoom: 1 });
  return ed;
}

/** drag the pointer through screen points */
function drag(ed, pts, extra = {}) {
  let t = 0;
  ed.pointerDown({ x: pts[0][0], y: pts[0][1], pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1, time: t, ...extra });
  for (const [x, y] of pts.slice(1)) ed.pointerMove({ x, y, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16), ...extra });
  const [x, y] = pts[pts.length - 1];
  ed.pointerUp({ x, y, pressure: 0, pointerType: 'mouse', button: 0, buttons: 0, time: t + 16, ...extra });
}

const line = (x0, y0, x1, y1, n = 20) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
const pen = (x, y, w = 10) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, y, 0.5, x + w, y, 0.5], z: 1 });

test('drawing with the pen makes one stroke, in world coordinates, ending where the pointer ended', () => {
  const ed = setup();
  ed.setCamera({ x: 100, y: 50, zoom: 2 });
  drag(ed, line(0, 0, 200, 100));
  const [s] = ed.board.all();
  assert.equal(ed.board.size, 1);
  assert.equal(s.tool, 'pen');
  assert.deepEqual(s.pts.slice(0, 2), [100, 50]);
  assert.deepEqual(s.pts.slice(-3, -1), [200, 100]);
  assert.ok(ed.board.canUndo);
});

test('a click makes a dot', () => {
  const ed = setup();
  drag(ed, [[10, 10]]);
  assert.equal(ed.board.all()[0].pts.length, 3);
});

test('points closer than a pixel are dropped', () => {
  const ed = setup();
  drag(ed, line(0, 0, 5, 0, 50));
  assert.ok(ed.board.all()[0].pts.length / 3 <= 8);
});

test('a pen\'s pressure is kept; a mouse\'s is made up and stays moderate', () => {
  const ed = setup();
  let t = 0;
  ed.pointerDown({ x: 0, y: 0, pressure: 0.9, pointerType: 'pen', button: 0, buttons: 1, time: 0 });
  for (let i = 1; i < 20; i++) ed.pointerMove({ x: i * 5, y: 0, pressure: 0.9, pointerType: 'pen', buttons: 1, time: (t += 8) });
  ed.pointerUp({ x: 100, y: 0, pressure: 0.9, pointerType: 'pen', button: 0, time: t + 8 });
  const p = ed.board.all()[0].pts;
  assert.ok(p[p.length - 1] > 0.8);
  ed.setTool('highlighter');
  ed.setTool('pen');
  drag(ed, line(0, 50, 400, 50, 10)); // fast
  const q = ed.board.all()[1].pts;
  for (let i = 2; i < q.length; i += 3) assert.ok(q[i] >= 0.3 && q[i] <= 0.62);
});

test('the highlighter uses its own colour and width', () => {
  const ed = setup();
  ed.setTool('highlighter');
  ed.setStyle('highlighter', { color: '#8ce99a' });
  drag(ed, line(0, 0, 100, 0));
  const s = ed.board.all()[0];
  assert.equal(s.tool, 'highlighter');
  assert.equal(s.color, '#8ce99a');
  assert.equal(s.size, ed.styles.highlighter.size);
});

test('the eraser takes the strokes it touches, undone as one step', () => {
  const ed = setup([pen(0, 0), pen(0, 100), pen(0, 500)]);
  ed.setTool('eraser');
  drag(ed, line(5, -20, 5, 120));
  assert.deepEqual(ed.board.all().map((s) => s.pts[1]), [500]);
  ed.undo();
  assert.equal(ed.board.size, 3);
});

test('a pen\'s eraser end erases whatever the tool', () => {
  const ed = setup([pen(0, 0)]);
  drag(ed, line(5, -20, 5, 20), { pointerType: 'pen', button: 5, buttons: 32 });
  assert.equal(ed.board.size, 0);
});

test('the lasso selects, a drag inside moves, undo moves back', () => {
  const a = pen(10, 10), b = pen(300, 300);
  const ed = setup([a, b]);
  ed.setTool('lasso');
  drag(ed, [[0, 0], [50, 0], [50, 50], [0, 50], [0, 0]]);
  assert.deepEqual([...ed.selection], [a.id]);
  drag(ed, line(15, 10, 115, 60));
  assert.deepEqual(ed.board.get(a.id).pts.slice(0, 2), [110, 60]);
  assert.deepEqual(ed.board.get(b.id).pts.slice(0, 2), [300, 300]);
  assert.deepEqual([...ed.selection], [a.id], 'still selected after the move');
  assert.equal(ed.hidden.size, 0);
  ed.undo();
  assert.deepEqual(ed.board.get(a.id).pts.slice(0, 2), [10, 10]);
});

test('during a move the selection is hidden from the board and drawn live', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.setTool('lasso');
  ed.setSelection([a.id]);
  const boxes = [];
  ed.on((k, d) => { if (k === 'hidden') boxes.push(d); });
  ed.pointerDown({ x: 15, y: 10, button: 0 });
  ed.pointerMove({ x: 45, y: 10 });
  assert.ok(ed.hidden.has(a.id));
  const live = ed.live();
  assert.equal(live.moving.dx, 30);
  assert.equal(live.selection[0], a.bbox[0] + 30);
  ed.pointerUp({ x: 45, y: 10 });
  assert.equal(boxes.length, 2);
});

test('a lasso around nothing clears the selection; a click outside it too', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.setTool('lasso');
  ed.setSelection([a.id]);
  drag(ed, [[500, 500], [600, 500], [600, 600]]);
  assert.equal(ed.selection.size, 0);
});

test('delete, copy and paste, cut, duplicate, select all, recolour', () => {
  const a = pen(10, 10), b = pen(10, 40);
  const ed = setup([a, b]);
  ed.selectAll();
  assert.equal(ed.tool, 'lasso');
  assert.equal(ed.selection.size, 2);
  ed.recolorSelection('#c62f2f');
  assert.ok(ed.board.all().every((s) => s.color === '#c62f2f'));
  ed.copy();
  ed.paste();
  assert.equal(ed.board.size, 4);
  assert.equal(ed.selection.size, 2, 'the copies are selected');
  assert.ok(![...ed.selection].includes(a.id));
  ed.duplicate();
  assert.equal(ed.board.size, 6);
  ed.deleteSelection();
  assert.equal(ed.board.size, 4);
  ed.setSelection([a.id]);
  ed.cut();
  assert.equal(ed.board.size, 3);
  ed.paste();
  const back = ed.board.get([...ed.selection][0]);
  assert.deepEqual(back.pts.slice(0, 2), [10, 10], 'a cut pastes back in place');
});

test('undo takes away what was selected from the selection', () => {
  const ed = setup();
  drag(ed, line(0, 0, 50, 0));
  ed.selectAll();
  ed.undo();
  assert.equal(ed.selection.size, 0);
});

test('switching to a drawing tool drops the selection', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.selectAll();
  ed.setTool('pen');
  assert.equal(ed.selection.size, 0);
});

test('panning: the hand, the middle button, Space', () => {
  const ed = setup();
  ed.setTool('pan');
  drag(ed, [[100, 100], [150, 130]]);
  assert.deepEqual([ed.camera.x, ed.camera.y], [-50, -30]);
  ed.setTool('pen');
  drag(ed, [[100, 100], [100, 200]], { button: 1 });
  assert.equal(ed.camera.y, -130);
  ed.spacePan = true;
  drag(ed, [[0, 0], [10, 0]]);
  assert.equal(ed.camera.x, -60);
  assert.equal(ed.board.size, 0, 'nothing drawn while panning');
});

test('the wheel pans; with Ctrl it zooms around the pointer', () => {
  const ed = setup();
  ed.wheel({ x: 0, y: 0, dx: 0, dy: 100 });
  assert.equal(ed.camera.y, 100);
  ed.wheel({ x: 0, y: 0, dy: 50, shift: true });
  assert.equal(ed.camera.x, 50);
  ed.wheel({ x: 500, y: 400, dy: -100, ctrl: true });
  assert.ok(ed.camera.zoom > 1);
});

test('zoom to fit shows the board, or the selection', () => {
  const ed = setup([pen(0, 0), pen(5000, 5000)]);
  ed.zoomToFit();
  assert.ok(ed.camera.zoom < 0.2);
  ed.setSelection([ed.board.all()[0].id]);
  ed.zoomToFit();
  assert.equal(ed.camera.zoom, 1);
  ed.zoomTo(2);
  assert.equal(ed.camera.zoom, 2);
});

test('a right click does nothing', () => {
  const ed = setup();
  drag(ed, line(0, 0, 50, 0), { button: 2 });
  assert.equal(ed.board.size, 0);
});

test('the eraser\'s ring follows the pointer', () => {
  const ed = setup();
  ed.setTool('eraser');
  ed.pointerMove({ x: 30, y: 40 });
  assert.deepEqual(ed.live().eraser.slice(0, 2), [30, 40]);
});
