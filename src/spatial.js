// A spatial index: which items lie in a rectangle of the board, without looking at all of
// them. The plane is cut into square cells; an item is listed in every cell its box
// touches. Items whose box spans very many cells are kept apart and always checked, and a
// query over very many cells (the board seen from far away) checks every box instead.
//
// Pure, tested headless.

/** @typedef {import('./geometry.js').BBox} BBox */

export class Grid {
  /** @param {number} cell  world units per cell @param {number} maxCells  more and an item is "big" */
  constructor(cell = 1024, maxCells = 64) {
    this.cell = cell;
    this.maxCells = maxCells;
    /** @type {Map<string, Set<string>>} */
    this.cells = new Map();
    /** @type {Map<string, BBox>} */
    this.boxes = new Map();
    /** @type {Set<string>} */
    this.big = new Set();
  }

  range(b) {
    const c = this.cell;
    return [Math.floor(b[0] / c), Math.floor(b[1] / c), Math.floor(b[2] / c), Math.floor(b[3] / c)];
  }

  static count([i0, j0, i1, j1]) { return (i1 - i0 + 1) * (j1 - j0 + 1); }

  /** @param {string} id @param {BBox} bbox */
  insert(id, bbox) {
    if (this.boxes.has(id)) this.remove(id);
    this.boxes.set(id, bbox);
    const r = this.range(bbox);
    if (Grid.count(r) > this.maxCells) { this.big.add(id); return; }
    for (let i = r[0]; i <= r[2]; i++) {
      for (let j = r[1]; j <= r[3]; j++) {
        const k = `${i},${j}`;
        let s = this.cells.get(k);
        if (!s) this.cells.set(k, (s = new Set()));
        s.add(id);
      }
    }
  }

  remove(id) {
    const bbox = this.boxes.get(id);
    if (!bbox) return;
    this.boxes.delete(id);
    if (this.big.delete(id)) return;
    const r = this.range(bbox);
    for (let i = r[0]; i <= r[2]; i++) {
      for (let j = r[1]; j <= r[3]; j++) {
        const k = `${i},${j}`;
        const s = this.cells.get(k);
        if (s) { s.delete(id); if (!s.size) this.cells.delete(k); }
      }
    }
  }

  /** The ids of the items whose box meets `rect`. @param {BBox} rect @returns {string[]} */
  query(rect) {
    const hit = (b) => b[0] <= rect[2] && rect[0] <= b[2] && b[1] <= rect[3] && rect[1] <= b[3];
    const r = this.range(rect);
    const out = [];
    if (Grid.count(r) > Math.max(4 * this.cells.size, 256)) {
      for (const [id, b] of this.boxes) if (hit(b)) out.push(id);
      return out;
    }
    const seen = new Set();
    for (let i = r[0]; i <= r[2]; i++) {
      for (let j = r[1]; j <= r[3]; j++) {
        const s = this.cells.get(`${i},${j}`);
        if (!s) continue;
        for (const id of s) {
          if (seen.has(id)) continue;
          seen.add(id);
          if (hit(this.boxes.get(id))) out.push(id);
        }
      }
    }
    for (const id of this.big) if (hit(this.boxes.get(id))) out.push(id);
    return out;
  }
}
