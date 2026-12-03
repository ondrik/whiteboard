// The board's file: an SVG that any browser (and github.com) shows as a picture, with the
// board itself kept inside it, in <metadata id="whiteboard">, as JSON. Opening the file
// reads only that JSON; the drawing is there to be looked at.
//
// A file is untrusted when it is read: every item is checked and rebuilt, nothing else is
// taken from it.
//
// Pure, tested headless.

import { strokeRuns, union, inflate, TOOLS } from './geometry.js';
import { makeStroke, plain } from './board.js';

export const FORMAT = 'whiteboard';
export const VERSION = 1;
export const BACKGROUNDS = ['none', 'dots', 'grid', 'lines'];
export const PAPER = '#fcfbf8';
export const HIGHLIGHT_OPACITY = 0.5;

const MAX_ITEMS = 200000;
const MAX_POINTS = 3 * 100000;

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The board as an SVG document.
 * @param {import('./board.js').Item[]} items  bottom to top
 * @param {{name?: string, background?: string}} meta
 */
export function toSVG(items, { name = 'whiteboard', background = 'none' } = {}) {
  let b = null;
  for (const it of items) b = union(b, it.bbox);
  b = b ? inflate(b, 32).map((v) => Math.round(v)) : [0, 0, 800, 600];
  const [x, y, w, h] = [b[0], b[1], b[2] - b[0], b[3] - b[1]];
  const data = JSON.stringify({ format: FORMAT, version: VERSION, name, background, items: items.map(plain) })
    // < and > can only be inside strings, where \u003c and \u003e mean the same: so the data
    // holds no markup, and no "]]>" that would end the CDATA block
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">`,
    `<title>${xml(name)}</title>`,
    `<metadata id="whiteboard"><![CDATA[${data}]]></metadata>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PAPER}"/>`,
  ];
  for (const it of items) {
    const hl = it.tool === 'highlighter';
    const attrs = `fill="none" stroke="${xml(it.color)}" stroke-linecap="round" stroke-linejoin="round"` +
      (hl ? ` stroke-opacity="${HIGHLIGHT_OPACITY}" style="mix-blend-mode:multiply"` : '');
    const runs = strokeRuns(it.tool, it.size, it.pts);
    if (runs.length === 1) out.push(`<path ${attrs} stroke-width="${runs[0].w}" d="${runs[0].d}"/>`);
    else out.push(`<g ${attrs}>${runs.map((r) => `<path stroke-width="${r.w}" d="${r.d}"/>`).join('')}</g>`);
  }
  out.push('</svg>', '');
  return out.join('\n');
}

/** A checked copy of an item read from a file, or null if it is not one. */
export function readItem(raw, z) {
  if (!raw || typeof raw !== 'object') return null;
  const { tool, color, size, pts } = raw;
  if (!TOOLS.includes(tool)) return null;
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return null;
  if (typeof size !== 'number' || !(size > 0 && size <= 1000)) return null;
  if (!Array.isArray(pts) || pts.length < 3 || pts.length % 3 || pts.length > MAX_POINTS) return null;
  if (!pts.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e9)) return null;
  return makeStroke({ tool, color: color.toLowerCase(), size, pts: pts.slice(), z });
}

/**
 * The board kept in an SVG made by toSVG. Items get new ids, so that a file opened twice
 * does not clash with itself.
 * @returns {{name: string, background: string, items: import('./board.js').Item[], skipped: number}}
 */
export function fromSVG(text) {
  const m = /<metadata\b[^>]*\bid="whiteboard"[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/metadata>/.exec(text);
  if (!m) throw new Error('This SVG is not a whiteboard file (it has no board data in it).');
  let data;
  try { data = JSON.parse(m[1]); } catch { throw new Error('The board data in this file is damaged.'); }
  if (!data || data.format !== FORMAT) throw new Error('This SVG is not a whiteboard file.');
  if (!(data.version <= VERSION)) throw new Error('This file was made by a newer version of whiteboard.');
  const raw = Array.isArray(data.items) ? data.items.slice(0, MAX_ITEMS) : [];
  const items = [];
  for (const r of raw) {
    const it = readItem(r, items.length + 1);
    if (it) items.push(it);
  }
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 200) : 'Imported board';
  const background = BACKGROUNDS.includes(data.background) ? data.background : 'none';
  return { name, background, items, skipped: (Array.isArray(data.items) ? data.items.length : 0) - items.length };
}
