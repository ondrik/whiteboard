// The board: its items, the index that finds them by place, and undo / redo.
//
// Items are frozen values. A change replaces some items by others (adding is replacing
// nothing, deleting is replacing by nothing, moving is replacing an item by a moved copy with
// the same id), so one kind of history entry, {before, after}, undoes them all. Changes made
// in one gesture (all the strokes one eraser drag takes) share a `group` and are undone as one.
//
// Pure, tested headless.

import { Grid } from './spatial.js';
import { strokeBBox, intersects, union, TOOLS } from './geometry.js';

/** @typedef {import('./geometry.js').BBox} BBox */
/**
 * @typedef {Readonly<{kind: 'stroke', id: string, tool: 'pen'|'highlighter', color: string,
 *   size: number, pts: number[], z: number, bbox: BBox}>} Stroke
 * @typedef {Readonly<{kind: 'text', id: string, x: number, y: number, text: string, size: number,
 *   color: string, w: number, h: number, z: number, bbox: BBox}>} Text
 *   (x, y) its top-left corner; w × h as measured when it was last edited
 * @typedef {Readonly<{kind: 'image', id: string, x: number, y: number, w: number, h: number,
 *   asset: string, z: number, bbox: BBox}>} Image
 *   `asset`: the SHA-256 of the picture's bytes, kept apart (store.js)
 * @typedef {Stroke | Text | Image} Item
 */

const HISTORY = 500;

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
/** A random id: 12 characters, about 62 bits. */
export function newId(len = 12) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 36];
  return s;
}

const r2 = (v) => Math.round(v * 100) / 100;

/** @returns {Stroke} */
export function makeStroke({ id = newId(), tool, color, size, pts, z = 0 }) {
  if (!TOOLS.includes(tool)) throw new Error(`unknown tool ${tool}`);
  return Object.freeze({ kind: 'stroke', id, tool, color, size, pts, z, bbox: strokeBBox(tool, size, pts) });
}

/** @returns {Text} */
export function makeText({ id = newId(), x, y, text, size, color, w = 0, h = 0, z = 0 }) {
  const [rw, rh] = textRoom({ size, w, h });
  return Object.freeze({ kind: 'text', id, x, y, text, size, color, w, h, z, bbox: [x, y, x + rw, y + rh] });
}

/**
 * The room a text box is drawn in: its measured size, and some to spare. Maths can come out
 * wider when drawn than when measured (another maths font: Brave, for one, keeps fonts from
 * the page that it lets an image use; or a board measured on another computer), and what
 * does not fit is cut off; so the box is drawn with room to the right and below.
 * @returns {[number, number]} width, height
 */
export function textRoom({ size, w, h }) {
  return [Math.ceil(w + 2 + size * 0.5 + w * 0.25), Math.ceil(h + 2 + size * 0.3)];
}

/** @returns {Image} */
export function makeImage({ id = newId(), x, y, w, h, asset, z = 0 }) {
  return Object.freeze({ kind: 'image', id, x, y, w, h, asset, z, bbox: [x, y, x + w, y + h] });
}

/** An item of any kind from its fields (a stored record has no `kind` if it is a stroke). */
export function makeItem(r) {
  switch (r.kind ?? 'stroke') {
    case 'stroke': return makeStroke(r);
    case 'text': return makeText(r);
    case 'image': return makeImage(r);
  }
  throw new Error(`unknown kind of item ${r.kind}`);
}

/**
 * The item scaled by `f` and moved by (tx, ty): each point p goes to p·f + t. Strokes get
 * thicker and text bigger with the scale. Keeps the id.
 * @template {Item} T @param {T} item @returns {T}
 */
export function transformItem(item, f, tx, ty) {
  const X = (x) => r2(x * f + tx), Y = (y) => r2(y * f + ty);
  switch (item.kind) {
    case 'stroke': {
      const pts = item.pts.slice();
      for (let i = 0; i + 1 < pts.length; i += 3) { pts[i] = X(pts[i]); pts[i + 1] = Y(pts[i + 1]); }
      return /** @type {T} */ (makeStroke({ ...item, pts, size: f === 1 ? item.size : r2(item.size * f) || 0.01 }));
    }
    case 'text':
      return /** @type {T} */ (makeText({ ...item, x: X(item.x), y: Y(item.y), size: f === 1 ? item.size : r2(item.size * f) || 0.01, w: r2(item.w * f), h: r2(item.h * f) }));
    case 'image':
      return /** @type {T} */ (makeImage({ ...item, x: X(item.x), y: Y(item.y), w: r2(item.w * f), h: r2(item.h * f) }));
  }
  return item;
}

/** The item moved by (dx, dy), keeping its id. */
export const translate = (item, dx, dy) => transformItem(item, 1, dx, dy);

/** What is stored of an item (its box is computed again when it is read). */
export function plain(it) {
  switch (it.kind) {
    case 'text': { const { id, x, y, text, size, color, w, h, z } = it; return { kind: 'text', id, x, y, text, size, color, w, h, z }; }
    case 'image': { const { id, x, y, w, h, asset, z } = it; return { kind: 'image', id, x, y, w, h, asset, z }; }
    default: { const { id, tool, color, size, pts, z } = it; return { kind: 'stroke', id, tool, color, size, pts, z }; }
  }
}

const byZ = (a, b) => a.z - b.z;

export class Board {
  /** @param {Item[]} items */
  constructor(items = []) {
    /** @type {Map<string, Item>} */
    this.items = new Map();
    this.index = new Grid();
    this.maxZ = 0;
    /** @type {{before: Item[], after: Item[], group?: string}[]} */
    this.undoStack = [];
    this.redoStack = [];
    /** @type {Set<(change: {removed: Item[], added: Item[], remote: boolean}) => void>} */
    this.listeners = new Set();
    /** a board seen through a view link: nothing can change it from here */
    this.readOnly = false;
    for (const it of items) this.#put(it);
  }

  get size() { return this.items.size; }
  get(id) { return this.items.get(id); }
  has(id) { return this.items.has(id); }
  /** All items, bottom to top. */
  all() { return [...this.items.values()].sort(byZ); }

  /** The items whose box meets `rect`, bottom to top. @param {BBox} rect */
  query(rect) {
    return this.index.query(rect).map((id) => this.items.get(id)).sort(byZ);
  }

  /** The box around every item, or null for an empty board. @returns {BBox|null} */
  bounds(ids = null) {
    let b = null;
    for (const it of ids ? [...ids].map((id) => this.items.get(id)).filter(Boolean) : this.items.values()) b = union(b, it.bbox);
    return b;
  }

  /** A z above every item so far. */
  nextZ() { return ++this.maxZ; }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /**
   * Changes from another browser: applied as they are, outside the history (undo undoes
   * only what was done here). @param {string[]} removeIds @param {Item[]} add
   */
  applyRemote(removeIds, add) {
    const removed = removeIds.map((id) => this.items.get(id)).filter(Boolean);
    const replaced = add.map((it) => this.items.get(it.id)).filter(Boolean);
    if (!removed.length && !add.length) return;
    this.#apply([...removed, ...replaced], add, true);
  }

  /**
   * Replace the items `remove` (items or ids) by `add`, as one step of the history (or as part
   * of the last step, when both carry the same `group`). Nothing, if the board is read-only.
   */
  commit(remove, add, group = undefined) {
    if (this.readOnly) return;
    const before = remove.map((r) => this.items.get(typeof r === 'string' ? r : r.id)).filter(Boolean);
    if (!before.length && !add.length) return;
    this.#apply(before, add);
    this.redoStack = [];
    const top = this.undoStack[this.undoStack.length - 1];
    if (group !== undefined && top && top.group === group) {
      const madeHere = new Set(top.after.map((i) => i.id));
      const goneNow = new Set(before.map((i) => i.id));
      top.before = [...top.before, ...before.filter((i) => !madeHere.has(i.id))];
      top.after = [...top.after.filter((i) => !goneNow.has(i.id)), ...add];
      return;
    }
    this.undoStack.push({ before, after: add, group });
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    if (this.readOnly) return false;
    const op = this.undoStack.pop();
    if (!op) return false;
    this.#apply(op.after, op.before);
    this.redoStack.push(op);
    return true;
  }

  redo() {
    if (this.readOnly) return false;
    const op = this.redoStack.pop();
    if (!op) return false;
    this.#apply(op.before, op.after);
    this.undoStack.push(op);
    return true;
  }

  #put(it) {
    this.items.set(it.id, it);
    this.index.insert(it.id, it.bbox);
    if (it.z > this.maxZ) this.maxZ = it.z;
  }

  #apply(removed, added, remote = false) {
    for (const it of removed) { this.items.delete(it.id); this.index.remove(it.id); }
    for (const it of added) this.#put(it);
    for (const fn of this.listeners) fn({ removed, added, remote });
  }
}

/**
 * The order to draw items in (they come bottom to top): as stacked, except that highlighter
 * goes under ink and text — between two pictures, the highlighter strokes first. So a
 * highlight never covers writing, but does cover a picture beneath it.
 * @param {Item[]} items  bottom to top
 */
export function drawOrder(items) {
  const out = [];
  let marks = [], rest = [];
  const flush = () => { out.push(...marks, ...rest); marks = []; rest = []; };
  for (const it of items) {
    if (it.kind === 'image') { flush(); out.push(it); }
    else if (it.kind === 'stroke' && it.tool === 'highlighter') marks.push(it);
    else rest.push(it);
  }
  flush();
  return out;
}

/** The box around a change (for redrawing). @returns {BBox|null} */
export function changeBounds({ removed, added }) {
  let b = null;
  for (const it of [...removed, ...added]) b = union(b, it.bbox);
  return b;
}

export { intersects };
