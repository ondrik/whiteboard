// Text boxes, over the canvas: HTML for the text and MathML for its maths, which the browser
// lays out and draws itself.
//
// One element, `world`, is moved and scaled with the camera (a CSS transform); in it each
// text box in view is a <div> at its world position, its font size in world units. Only the
// boxes in (or near) the view are in the DOM. A text box being moved or resized is shown
// where it is going; one being edited is not shown at all (ui.js puts a textarea there).
//
// Browser only. Its content is built with createElementNS / createTextNode from math.js's
// trees: no HTML is ever parsed from a board's text.

import { parseRich, MATHML } from './math.js';
import { viewRect } from './camera.js';
import { inflate } from './geometry.js';
import { transformItem } from './board.js';

/** Build the text box's content: text nodes, and <math> elements from the trees. */
export function buildContent(doc, text) {
  const frag = doc.createDocumentFragment();
  const build = (n) => {
    if (typeof n === 'string') return doc.createTextNode(n);
    const e = doc.createElementNS(MATHML, n.t);
    for (const [k, v] of Object.entries(n.a ?? {})) e.setAttribute(k, v);
    for (const c of n.c) e.append(build(c));
    return e;
  };
  for (const seg of parseRich(text)) frag.append('text' in seg ? doc.createTextNode(seg.text) : build(seg.math));
  return frag;
}

export class TextLayer {
  /**
   * @param {HTMLElement} root  a box over the canvas, the size of the window
   * @param {import('./editor.js').Editor} editor
   */
  constructor(root, editor) {
    this.editor = editor;
    this.world = document.createElement('div');
    this.world.className = 'world';
    root.append(this.world);
    this.probe = document.createElement('div');
    this.probe.className = 'wb-text probe';
    this.world.append(this.probe);
    /** @type {Map<string, {el: HTMLElement, text: string, color: string, size: number}>} */
    this.nodes = new Map();
    /** the id of the text box being edited (not shown) */
    this.editing = null;
  }

  /** The size a text box of `text` at font size `size` takes, in world units. */
  measure(text, size) {
    this.probe.style.fontSize = `${size}px`;
    this.probe.replaceChildren(buildContent(document, text));
    const r = { w: this.probe.offsetWidth, h: this.probe.offsetHeight };
    this.probe.replaceChildren();
    return r;
  }

  /** Bring the layer in line with the camera, the board and what is being done. */
  sync() {
    const { editor } = this;
    const c = editor.camera;
    this.world.style.transform = `translate(${-c.x * c.zoom}px, ${-c.y * c.zoom}px) scale(${c.zoom})`;
    const view = inflate(viewRect(c, editor.width, editor.height), 200 / c.zoom);
    const shown = new Map();
    for (const it of editor.board.query(view)) {
      if (it.kind === 'text' && !editor.hidden.has(it.id) && it.id !== this.editing) shown.set(it.id, it);
    }
    const moving = editor.live().moving;
    if (moving) {
      for (const it of moving.items) if (it.kind === 'text') shown.set(it.id, transformItem(it, moving.f, moving.tx, moving.ty));
    }
    for (const [id, n] of this.nodes) {
      if (!shown.has(id)) { n.el.remove(); this.nodes.delete(id); }
    }
    for (const [id, it] of shown) {
      let n = this.nodes.get(id);
      if (!n) {
        const el = document.createElement('div');
        el.className = 'wb-text';
        this.world.append(el);
        n = { el, text: null, color: null, size: null };
        this.nodes.set(id, n);
      }
      if (n.text !== it.text) { n.el.replaceChildren(buildContent(document, it.text)); n.text = it.text; }
      if (n.color !== it.color) { n.el.style.color = it.color; n.color = it.color; }
      if (n.size !== it.size) { n.el.style.fontSize = `${it.size}px`; n.size = it.size; }
      n.el.style.left = `${it.x}px`;
      n.el.style.top = `${it.y}px`;
      n.el.style.zIndex = String(it.z);
    }
  }
}
