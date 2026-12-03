// The editor: tools, gestures, the selection and the camera, on top of a Board.
//
// It is told about the pointer in screen (CSS pixel) coordinates and turns that into strokes,
// erasing, lasso selections, moves and panning. It knows nothing of the DOM or the canvas:
// ui.js feeds it events, render.js draws what `live()` describes, and both listen to it.
//
// Pure, tested headless.

import * as cam from './camera.js';
import { Board, makeStroke, translate, newId } from './board.js';
import { strokeHitsSweep, strokeInLasso, pointsBBox, inflate, contains, intersects } from './geometry.js';

export const PEN_COLORS = ['#1b1f24', '#1f5fbf', '#c62f2f', '#1f7a4d', '#7a4bc2', '#d9730d'];
export const HIGHLIGHTER_COLORS = ['#ffd43b', '#8ce99a', '#ffa8d0', '#91d5ff'];
export const SIZES = { pen: [1.2, 2.5, 5], highlighter: [10, 18, 32] };
export const TOOL_NAMES = ['pen', 'highlighter', 'eraser', 'lasso', 'pan'];

const ERASER_PX = 9; // the eraser's radius on screen
const MIN_STEP_PX = 0.75; // closer points than this (on screen) are not kept
const STREAMLINE = 0.55; // how far a new point moves the stroke toward the pointer

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;

/** @typedef {import('./board.js').Item} Item */
/**
 * @typedef {{x: number, y: number, pressure?: number, pointerType?: string, button?: number,
 *   buttons?: number, time?: number}} PointerInput  screen (CSS pixel) coordinates
 */

export class Editor {
  /** @param {Board} board */
  constructor(board = new Board()) {
    /** @type {cam.Camera} */
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.width = 800;
    this.height = 600;
    this.tool = 'pen';
    this.styles = {
      pen: { color: PEN_COLORS[0], size: SIZES.pen[1] },
      highlighter: { color: HIGHLIGHTER_COLORS[0], size: SIZES.highlighter[1] },
    };
    /** @type {Set<string>} */
    this.selection = new Set();
    /** items not to be drawn from the board (they are drawn live, being moved) */
    this.hidden = new Set();
    /** held space: the pointer pans whatever the tool */
    this.spacePan = false;
    /** @type {any} */
    this.gesture = null;
    /** where the pointer is, in world coordinates (for the eraser's ring) */
    this.pointer = null;
    /** @type {Item[] | null} */
    this.clipboard = null;
    this.pasteCount = 0;
    /** @type {Set<(kind: string, data?: any) => void>} */
    this.listeners = new Set();
    this.setBoard(board);
  }

  /** Listen for 'view', 'live', 'tool', 'style', 'selection', 'history', 'hidden' (data: a box). */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind, data) { for (const fn of this.listeners) fn(kind, data); }

  setBoard(board, camera = null) {
    this.unlisten?.();
    this.board = board;
    this.gesture = null;
    this.selection = new Set();
    this.hidden = new Set();
    this.unlisten = board.onChange(() => {
      // what undo took away cannot stay selected
      const kept = [...this.selection].filter((id) => board.has(id));
      if (kept.length !== this.selection.size) { this.selection = new Set(kept); this.emit('selection'); }
      this.emit('history');
    });
    if (camera) this.camera = { ...camera };
    this.emit('view');
    this.emit('selection');
    this.emit('history');
  }

  setViewport(width, height) {
    this.width = width;
    this.height = height;
    this.emit('view');
  }

  setCamera(c) { this.camera = c; this.emit('view'); }

  // ---- tools ------------------------------------------------------------------

  setTool(tool) {
    if (!TOOL_NAMES.includes(tool) || tool === this.tool) return;
    this.tool = tool;
    if (tool !== 'lasso') this.clearSelection();
    this.emit('tool');
    this.emit('live');
  }

  /** @param {'pen'|'highlighter'} tool @param {{color?: string, size?: number}} style */
  setStyle(tool, style) {
    Object.assign(this.styles[tool], style);
    this.emit('style');
  }

  // ---- pointer ----------------------------------------------------------------

  /** @param {PointerInput} e */
  pointerDown(e) {
    if (this.gesture) return;
    const [wx, wy] = cam.toWorld(this.camera, e.x, e.y);
    this.pointer = [wx, wy];
    const button = e.button ?? 0;
    if (button === 1 || this.tool === 'pan' || this.spacePan) {
      this.gesture = { kind: 'pan', last: [e.x, e.y] };
      this.emit('live');
      return;
    }
    // a pen's eraser end (or its eraser button) erases whatever the tool
    const penEraser = e.pointerType === 'pen' && (button === 5 || ((e.buttons ?? 0) & 32));
    if (button !== 0 && !penEraser) return;
    const tool = penEraser ? 'eraser' : this.tool;
    if (tool === 'pen' || tool === 'highlighter') {
      this.clearSelection();
      const { color, size } = this.styles[tool];
      this.gesture = {
        kind: 'draw', tool, color, size, pts: [],
        pen: e.pointerType === 'pen', p: 0.5, sx: wx, sy: wy, sp: [e.x, e.y], t: e.time ?? 0,
      };
      this.#addPoint(this.gesture, e, true);
    } else if (tool === 'eraser') {
      this.clearSelection();
      this.gesture = { kind: 'erase', group: newId(), last: [wx, wy] };
      this.#erase(wx, wy, wx, wy);
    } else if (tool === 'lasso') {
      const box = this.selectionBox();
      if (box && contains(inflate(box, 6 / this.camera.zoom), wx, wy)) {
        this.gesture = { kind: 'move', start: [wx, wy], dx: 0, dy: 0 };
        this.#setHidden(new Set(this.selection));
      } else {
        this.clearSelection();
        this.gesture = { kind: 'lasso', pts: [wx, wy] };
      }
    }
    this.emit('live');
  }

  /** @param {PointerInput} e */
  pointerMove(e) {
    const [wx, wy] = cam.toWorld(this.camera, e.x, e.y);
    this.pointer = [wx, wy];
    const g = this.gesture;
    if (!g) { if (this.tool === 'eraser') this.emit('live'); return; }
    switch (g.kind) {
      case 'pan':
        this.camera = cam.panBy(this.camera, e.x - g.last[0], e.y - g.last[1]);
        g.last = [e.x, e.y];
        this.emit('view');
        return;
      case 'draw': this.#addPoint(g, e, false); break;
      case 'erase': this.#erase(g.last[0], g.last[1], wx, wy); g.last = [wx, wy]; break;
      case 'lasso': g.pts.push(r2(wx), r2(wy)); break;
      case 'move': g.dx = wx - g.start[0]; g.dy = wy - g.start[1]; break;
    }
    this.emit('live');
  }

  /** @param {PointerInput} e */
  pointerUp(e) {
    const g = this.gesture;
    if (!g) return;
    if (e) this.pointerMove(e);
    this.gesture = null;
    if (g.kind === 'draw') {
      if (e) this.#addPoint(g, e, false, true);
      if (g.pts.length) this.board.commit([], [makeStroke({ tool: g.tool, color: g.color, size: g.size, pts: g.pts, z: this.board.nextZ() })]);
    } else if (g.kind === 'lasso') {
      this.#finishLasso(g.pts);
    } else if (g.kind === 'move') {
      const dx = r2(g.dx), dy = r2(g.dy);
      const items = [...this.selection].map((id) => this.board.get(id)).filter(Boolean);
      this.#setHidden(new Set());
      if (dx || dy) this.board.commit(items, items.map((it) => translate(it, dx, dy)));
      this.emit('selection');
    }
    this.emit('live');
  }

  /** The gesture was taken away (the window lost the pointer): keep what was drawn. */
  pointerCancel() { this.pointerUp(null); }

  #addPoint(g, e, first, last = false) {
    const [rx, ry] = cam.toWorld(this.camera, e.x, e.y);
    // the stroke trails the pointer a little, which takes the jitter out of it
    if (first || last) { g.sx = rx; g.sy = ry; } else { g.sx += (rx - g.sx) * STREAMLINE; g.sy += (ry - g.sy) * STREAMLINE; }
    let target;
    if (g.pen) target = clamp(e.pressure ?? 0.5, 0.05, 1);
    else {
      // a mouse has no pressure: a fast line comes out a little thinner
      const dt = Math.max(1, (e.time ?? g.t + 16) - g.t);
      const speed = Math.hypot(e.x - g.sp[0], e.y - g.sp[1]) / dt; // px per ms
      target = first ? 0.5 : clamp(0.62 - speed * 0.08, 0.3, 0.62);
    }
    g.p += (target - g.p) * (g.pen ? 0.6 : 0.2);
    g.sp = [e.x, e.y];
    g.t = e.time ?? g.t + 16;
    const n = g.pts.length;
    const minStep = MIN_STEP_PX / this.camera.zoom;
    const [x, y] = last ? [rx, ry] : [g.sx, g.sy];
    if (n && Math.hypot(x - g.pts[n - 3], y - g.pts[n - 2]) < minStep) {
      if (last && n > 3) { g.pts[n - 3] = r2(x); g.pts[n - 2] = r2(y); }
      return;
    }
    g.pts.push(r2(x), r2(y), r2(g.p));
  }

  #erase(x0, y0, x1, y1) {
    const r = ERASER_PX / this.camera.zoom;
    const rect = inflate([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)], r);
    const hits = this.board.query(rect).filter((it) => strokeHitsSweep(it, x0, y0, x1, y1, r));
    if (hits.length) this.board.commit(hits, [], this.gesture?.group);
  }

  #finishLasso(poly) {
    if (poly.length < 6) return;
    const box = pointsBBox(poly);
    const ids = this.board.query(box).filter((it) => strokeInLasso(it, poly)).map((it) => it.id);
    this.setSelection(ids);
  }

  #setHidden(set) {
    const box = this.board.bounds([...this.hidden, ...set]);
    this.hidden = set;
    if (box) this.emit('hidden', box);
  }

  // ---- what is drawn on top of the board -----------------------------------------

  /** What render.js draws over the board: the stroke being drawn, the lasso, a move… */
  live() {
    const g = this.gesture;
    const z = this.camera.zoom;
    const out = { stroke: null, lasso: null, moving: null, selection: null, eraser: null, panning: g?.kind === 'pan' };
    if (g?.kind === 'draw') out.stroke = { tool: g.tool, color: g.color, size: g.size, pts: g.pts };
    if (g?.kind === 'lasso') out.lasso = g.pts;
    const box = this.selectionBox();
    if (box) {
      const dx = g?.kind === 'move' ? g.dx : 0, dy = g?.kind === 'move' ? g.dy : 0;
      out.selection = [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy];
      if (g?.kind === 'move') out.moving = { items: [...this.selection].map((id) => this.board.get(id)).filter(Boolean), dx, dy };
    }
    if ((this.tool === 'eraser' || g?.kind === 'erase') && this.pointer && g?.kind !== 'pan') {
      out.eraser = [this.pointer[0], this.pointer[1], ERASER_PX / z];
    }
    return out;
  }

  // ---- selection --------------------------------------------------------------

  setSelection(ids) {
    this.selection = new Set(ids);
    this.emit('selection');
    this.emit('live');
  }

  clearSelection() {
    if (!this.selection.size) return;
    this.setSelection([]);
  }

  selectionBox() { return this.selection.size ? this.board.bounds(this.selection) : null; }

  selectAll() {
    this.setTool('lasso');
    this.setSelection([...this.board.items.keys()]);
  }

  deleteSelection() {
    if (!this.selection.size) return;
    this.board.commit([...this.selection], []);
    this.clearSelection();
  }

  copy() {
    if (!this.selection.size) return false;
    this.clipboard = [...this.selection].map((id) => this.board.get(id)).filter(Boolean).sort((a, b) => a.z - b.z);
    this.pasteCount = 0;
    return true;
  }

  /** Cut: the first paste puts the items back where they were. */
  cut() { if (this.copy()) { this.pasteCount = -1; this.deleteSelection(); } }

  /** Paste the copied items: a little lower and to the right each time, or under the pointer
   *  when what was copied is out of sight. */
  paste(items = this.clipboard) {
    if (!items?.length) return;
    let b = null;
    for (const it of items) b = b ? [Math.min(b[0], it.bbox[0]), Math.min(b[1], it.bbox[1]), Math.max(b[2], it.bbox[2]), Math.max(b[3], it.bbox[3])] : [...it.bbox];
    const view = cam.viewRect(this.camera, this.width, this.height);
    let dx, dy;
    if (items === this.clipboard && intersects(b, view)) {
      this.pasteCount++;
      dx = dy = (24 * this.pasteCount) / this.camera.zoom;
    } else {
      const [cx, cy] = this.pointer && contains(view, ...this.pointer) ? this.pointer : [(view[0] + view[2]) / 2, (view[1] + view[3]) / 2];
      dx = cx - (b[0] + b[2]) / 2;
      dy = cy - (b[1] + b[3]) / 2;
    }
    const copies = items.map((it) => translate(makeStroke({ ...it, id: newId(), z: this.board.nextZ() }), dx, dy));
    this.board.commit([], copies);
    this.setTool('lasso');
    this.setSelection(copies.map((c) => c.id));
  }

  /** Give the selected strokes `color`. */
  recolorSelection(color) {
    const items = [...this.selection].map((id) => this.board.get(id)).filter((it) => it && it.color !== color);
    if (items.length) this.board.commit(items, items.map((it) => makeStroke({ ...it, color })));
  }

  duplicate() {
    if (!this.selection.size) return;
    const items = [...this.selection].map((id) => this.board.get(id)).filter(Boolean).sort((a, b) => a.z - b.z);
    const copies = items.map((it) => translate(makeStroke({ ...it, id: newId(), z: this.board.nextZ() }), 24 / this.camera.zoom, 24 / this.camera.zoom));
    this.board.commit([], copies);
    this.setSelection(copies.map((c) => c.id));
  }

  // ---- history ----------------------------------------------------------------

  undo() { if (!this.gesture) this.board.undo(); }
  redo() { if (!this.gesture) this.board.redo(); }

  // ---- view -------------------------------------------------------------------

  /** A wheel event: scroll pans, Ctrl (or a pinch) zooms around the pointer. */
  wheel({ x, y, dx = 0, dy = 0, ctrl = false, shift = false, deltaMode = 0 }) {
    if (ctrl) {
      this.camera = cam.zoomAt(this.camera, x, y, cam.wheelZoomFactor(dy, deltaMode));
    } else {
      const k = deltaMode === 1 ? 16 : deltaMode === 2 ? this.height : 1;
      // Shift turns a plain wheel sideways where the browser does not do so itself
      const [px, py] = shift && !dx ? [dy, 0] : [dx, dy];
      this.camera = cam.panBy(this.camera, -px * k, -py * k);
    }
    this.emit('view');
  }

  zoomAround(x, y, factor) { this.setCamera(cam.zoomAt(this.camera, x, y, factor)); }
  zoomBy(factor) { this.setCamera(cam.zoomAt(this.camera, this.width / 2, this.height / 2, factor)); }
  zoomTo(zoom) { this.zoomBy(zoom / this.camera.zoom); }

  /** Show the selection, or the whole board, whole. */
  zoomToFit() {
    const b = this.selectionBox() ?? this.board.bounds();
    if (!b) { this.setCamera({ x: -this.width / 2, y: -this.height / 2, zoom: 1 }); return; }
    this.setCamera(cam.fit(b, this.width, this.height));
  }
}
