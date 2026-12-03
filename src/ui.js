// The page: the only module that touches the DOM. It wires the browser's events to the
// editor, the editor to the renderer, and boards to the browser's storage.

import { Board, makeItem, plain, newId, changeBounds } from './board.js';
import { Editor, PEN_COLORS, HIGHLIGHTER_COLORS, SIZES } from './editor.js';
import { Renderer } from './render.js';
import { TextMeasure } from './textlayer.js';
import { toSVG, fromSVG, BACKGROUNDS, IMAGE_TYPES } from './svgfile.js';
import { toScreen, toWorld } from './camera.js';
import { boardFromHash, hashFor, fileName } from './nav.js';
import { fit } from './camera.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const LAST = 'whiteboard:last';
const THEME = 'whiteboard:theme';
const UNTITLED = 'Untitled board';

/** @type {Editor} */ let editor;
/** @type {Renderer} */ let renderer;
/** @type {TextMeasure} */ let texts;
/** @type {import('./store.js').BoardMeta | null} */ let meta = null;
/** unsaved changes: id → the item now, or null when it is gone */
const dirty = new Map();
let saveTimer = 0, viewTimer = 0, toastTimer = 0;
let unhook = null;
let opening = Promise.resolve();

// ---- theme --------------------------------------------------------------------

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
applyTheme(localStorage.getItem(THEME));

function toggleTheme() {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  localStorage.setItem(THEME, next);
  applyTheme(next);
  renderer.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || renderer.accent;
  renderer.request();
}

// ---- messages -----------------------------------------------------------------

function toast(text, ms = 4000) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---- saving -------------------------------------------------------------------

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}

function scheduleViewSave() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    if (!meta) return;
    meta.camera = { ...editor.camera };
    store.putBoard({ ...meta }).catch(saveFailed);
  }, 800);
}

function saveFailed(err) {
  console.error(err);
  toast(`Could not save the board in this browser: ${err?.message ?? err}`, 8000);
}

/** Write what changed since the last save. */
async function flush() {
  clearTimeout(saveTimer);
  if (!meta || !dirty.size) return;
  const removed = [], added = [];
  for (const [id, it] of dirty) (it ? added.push(plain(it)) : removed.push(id));
  dirty.clear();
  meta.updated = Date.now();
  meta.camera = { ...editor.camera };
  try { await store.saveChange({ ...meta }, removed, added); } catch (err) { saveFailed(err); }
}

// ---- boards -------------------------------------------------------------------

const centred = () => ({ x: -innerWidth / 2, y: -innerHeight / 2, zoom: 1 });

function newMeta(id, name = UNTITLED) {
  const now = Date.now();
  return { id, name, created: now, updated: now, background: 'dots', camera: centred() };
}

/** Open board `id`, making it if this browser has no such board. */
async function openBoard(id) {
  await flush();
  let m = await store.getBoard(id);
  if (!m) { m = newMeta(id); await store.putBoard(m); }
  const items = [];
  for (const r of await store.loadItems(id)) {
    try { items.push(makeItem(r)); } catch { /* a record this version cannot read */ }
  }
  const board = new Board(items);
  unhook?.();
  dirty.clear();
  meta = m;
  unhook = board.onChange((change) => {
    const box = changeBounds(change);
    if (box) renderer.invalidate(box);
    for (const it of change.removed) dirty.set(it.id, null);
    for (const it of change.added) dirty.set(it.id, it);
    scheduleSave();
  });
  renderer.background = BACKGROUNDS.includes(m.background) ? m.background : 'dots';
  finishEdit();
  editor.setBoard(board, m.camera ?? centred());
  renderer.invalidateAll();
  localStorage.setItem(LAST, id);
  showMeta();
  if (!$('boardsPanel').hidden) await fillBoardList();
}

function showMeta() {
  $('boardName').value = meta.name;
  $('background').value = renderer.background;
  document.title = `${meta.name} — whiteboard`;
}

/** Open the board the address names, or the last one, or a new one. */
async function openFromHash() {
  let id = boardFromHash(location.hash);
  if (!id) {
    const last = localStorage.getItem(LAST);
    if (last && (await store.getBoard(last))) id = last;
    else id = (await store.listBoards())[0]?.id ?? newId();
    history.replaceState(null, '', hashFor(id));
  }
  if (meta?.id === id) return;
  await openBoard(id);
}

function navigate() {
  opening = opening.then(openFromHash).catch((err) => {
    console.error(err);
    toast(`Could not open the board: ${err?.message ?? err}`, 8000);
  });
}

async function fillBoardList() {
  const list = $('boardList');
  const boards = await store.listBoards();
  list.replaceChildren(...boards.map((b) => {
    const li = document.createElement('li');
    if (b.id === meta?.id) li.className = 'current';
    const open = document.createElement('a');
    open.href = hashFor(b.id);
    open.textContent = b.name;
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = new Date(b.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon danger';
    del.title = `delete “${b.name}”`;
    del.setAttribute('aria-label', del.title);
    del.textContent = '✕';
    del.addEventListener('click', () => removeBoard(b));
    li.append(open, when, del);
    return li;
  }));
}

async function removeBoard(b) {
  if (!confirm(`Delete the board “${b.name}”? This cannot be undone.`)) return;
  if (b.id === meta?.id) { dirty.clear(); clearTimeout(saveTimer); }
  await store.deleteBoard(b.id);
  if (b.id === meta?.id) {
    meta = null;
    if (localStorage.getItem(LAST) === b.id) localStorage.removeItem(LAST);
    history.replaceState(null, '', location.pathname + location.search);
    navigate();
    await opening;
  }
  await fillBoardList();
}

function toggleBoards(show = $('boardsPanel').hidden) {
  $('boardsPanel').hidden = !show;
  $('boardsBtn').setAttribute('aria-expanded', String(show));
  if (show) fillBoardList();
}

function rename() {
  if (!meta) return;
  const name = $('boardName').value.trim() || UNTITLED;
  $('boardName').value = name;
  if (name === meta.name) return;
  meta.name = name;
  meta.updated = Date.now();
  document.title = `${name} — whiteboard`;
  store.putBoard({ ...meta }).catch(saveFailed);
}

// ---- files --------------------------------------------------------------------

const dataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

async function exportSVG() {
  if (!meta) return;
  finishEdit();
  const items = editor.board.all();
  const assets = new Map();
  for (const id of new Set(items.filter((it) => it.kind === 'image').map((it) => it.asset))) {
    const blob = await store.getAsset(id);
    if (blob) assets.set(id, await dataURL(blob));
  }
  const svg = toSVG(items, { name: meta.name, background: renderer.background }, assets);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(meta.name);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function importFile(file) {
  let data;
  try { data = fromSVG(await file.text()); } catch (err) { toast(err.message, 8000); return; }
  const m = newMeta(newId(), data.name);
  m.background = data.background;
  // the pictures: kept under the hash of their bytes (which a file cannot lie about)
  const rename = new Map();
  for (const [id, { type, base64 }] of data.assets) {
    const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const real = await sha256(bytes);
    await store.putAsset({ id: real, blob: new Blob([bytes], { type }) });
    rename.set(id, real);
  }
  data.items = data.items.map((it) => (it.kind === 'image' ? makeItem({ ...it, asset: rename.get(it.asset) }) : it));
  const b = data.items.reduce((acc, it) => acc ? [Math.min(acc[0], it.bbox[0]), Math.min(acc[1], it.bbox[1]), Math.max(acc[2], it.bbox[2]), Math.max(acc[3], it.bbox[3])] : [...it.bbox], null);
  if (b) m.camera = fit(b, innerWidth, innerHeight);
  await store.saveChange(m, [], data.items.map(plain));
  if (data.skipped) toast(`${data.skipped} item(s) in the file could not be read and were left out.`);
  location.hash = hashFor(m.id);
  toggleBoards(false);
}

// ---- toolbar ------------------------------------------------------------------

/** The tool whose colours and sizes the toolbar shows: pen, highlighter or text. */
const styleTool = () => (['highlighter', 'text'].includes(editor.tool) ? editor.tool : 'pen');

function buildToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => editor.setTool(b.dataset.tool));
  $('customColor').addEventListener('input', (e) => pickColor(e.target.value));
  $('undo').addEventListener('click', () => editor.undo());
  $('redo').addEventListener('click', () => editor.redo());
  $('imageBtn').addEventListener('click', () => $('imageFile').click());
  $('imageFile').addEventListener('change', (e) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    addImageFiles(files);
  });
  updateToolbar();
}

function pickColor(color) {
  if (editor.tool === 'lasso' && editor.selection.size) { editor.recolorSelection(color); return; }
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { color });
  if (editing) { editing.color = color; editing.el.style.color = color; editing.el.focus(); }
}

function pickSize(size) {
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { size });
  if (editing) { editing.size = size; placeEditor(); editing.el.focus(); }
}

function button(cls, title, pressed, onClick, content) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.setAttribute('aria-pressed', String(pressed));
  if (content) b.append(content);
  b.addEventListener('click', onClick);
  return b;
}

function updateToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === editor.tool));
  const canvas = $('board');
  canvas.className = `board tool-${editor.tool}`;
  updateCursor();
  const custom = $('customColor').parentElement;
  if (editor.tool === 'eraser') {
    // the eraser's options take the colours' place
    const { mode, size } = editor.eraser;
    custom.hidden = true;
    $('swatches').replaceChildren(
      button('mode', 'erase whole strokes', mode === 'stroke', () => editor.setEraser({ mode: 'stroke' }), 'strokes'),
      button('mode', 'erase only where the eraser passes', mode === 'partial', () => editor.setEraser({ mode: 'partial' }), 'partial'),
    );
    $('sizes').replaceChildren(...SIZES.eraser.map((r, k) => {
      const dot = document.createElement('span');
      dot.className = 'ring';
      dot.style.width = dot.style.height = `${6 + k * 5}px`;
      return button('icon size', `eraser ${['small', 'medium', 'large'][k]}`, r === size, () => editor.setEraser({ size: r }), dot);
    }));
    return;
  }
  if (editor.tool === 'lasso' && editor.selection.size) {
    // something selected: its colours (to recolour it) and where it is in the stack
    const icon = (d) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const path of d) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); svg.append(p); }
      return svg;
    };
    $('sizes').replaceChildren(
      button('icon', 'to the back (Ctrl+Shift+[)', false, () => editor.restack('back'), icon(['M12 4v12', 'M7 11l5 5 5-5', 'M5 20h14'])),
      button('icon', 'backward (Ctrl+[)', false, () => editor.restack('backward'), icon(['M12 5v12', 'M7 12l5 5 5-5'])),
      button('icon', 'forward (Ctrl+])', false, () => editor.restack('forward'), icon(['M12 19V7', 'M7 12l5-5 5 5'])),
      button('icon', 'to the front (Ctrl+Shift+])', false, () => editor.restack('front'), icon(['M12 20V8', 'M7 13l5-5 5 5', 'M5 4h14'])),
    );
  }
  if (editor.tool === 'laser' || editor.tool === 'pan') {
    custom.hidden = true;
    $('swatches').replaceChildren();
    $('sizes').replaceChildren();
    return;
  }
  custom.hidden = false;
  const t = styleTool();
  const style = editor.styles[t];
  const colors = t === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const recolour = editor.tool === 'lasso' && editor.selection.size > 0;
  $('swatches').replaceChildren(...colors.map((c) => {
    const b = button('swatch', recolour ? `give the selection this colour (${c})` : c, !recolour && c === style.color, () => pickColor(c));
    b.style.setProperty('--c', c);
    return b;
  }));
  $('customColor').value = style.color;
  // a colour of none of the swatches: the rainbow ring shows it is chosen
  custom.classList.toggle('on', !recolour && !colors.includes(style.color));
  custom.style.setProperty('--c', style.color);
  if (recolour) return;
  $('sizes').replaceChildren(...SIZES[t].map((s, k) => {
    const name = ['small', 'medium', 'large'][k];
    let mark;
    if (t === 'text') {
      mark = document.createElement('span');
      mark.className = 'letter';
      mark.textContent = 'A';
      mark.style.fontSize = `${11 + k * 4}px`;
    } else {
      mark = document.createElement('span');
      mark.className = 'dot';
      const px = t === 'pen' ? 3 + k * 4 : 6 + k * 4;
      mark.style.width = mark.style.height = `${px}px`;
    }
    return button('icon size', `${name} ${t}`, s === style.size, () => pickSize(s), mark);
  }));
}

function updateHistory() {
  $('undo').disabled = !editor.board.canUndo;
  $('redo').disabled = !editor.board.canRedo;
}

function updateZoom() {
  $('zoomLabel').textContent = `${Math.round(editor.camera.zoom * 100)} %`;
}

let overSelection = false;
function updateCursor() {
  const c = $('board');
  c.classList.toggle('panning', editor.spacePan || editor.gesture?.kind === 'pan');
  c.classList.toggle('grabbing', editor.gesture?.kind === 'pan');
  c.classList.toggle('over-selection', overSelection || editor.gesture?.kind === 'move');
}

// ---- text ---------------------------------------------------------------------

/** The text box being written: the textarea, and where and how the box will be. */
let editing = null;

function placeEditor() {
  const e = editing;
  const c = editor.camera;
  const [sx, sy] = toScreen(c, e.x, e.y);
  e.el.style.left = `${sx}px`;
  e.el.style.top = `${sy}px`;
  e.el.style.fontSize = `${e.size * c.zoom}px`;
  e.el.style.color = e.color;
}

/** Write a text box: an existing one ({item}) or a new one at world point ({x, y}). */
function startEdit({ item = null, x, y }) {
  finishEdit();
  const style = editor.styles.text;
  const ta = document.createElement('textarea');
  ta.className = 'texteditor';
  ta.spellcheck = false;
  ta.value = item?.text ?? '';
  ta.placeholder = 'text, $maths$ or $$maths$$';
  ta.setAttribute('aria-label', 'text: maths between $…$ (inline) or $$…$$ (displayed)');
  editing = { item, x: item?.x ?? x, y: item?.y ?? y, size: item?.size ?? style.size, color: item?.color ?? style.color, el: ta };
  if (item) editor.setEditing(item.id);
  placeEditor();
  document.body.append(ta);
  ta.addEventListener('blur', () => finishEdit());
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finishEdit(); }
  });
  setTimeout(() => ta.focus(), 0);
}

function finishEdit() {
  if (!editing) return;
  const e = editing;
  editing = null;
  e.el.remove();
  editor.setEditing(null);
  const text = e.el.value.replace(/\s+$/, '');
  const { w, h } = text ? texts.measure(text, e.size) : { w: 0, h: 0 };
  editor.commitText(e.item, { x: e.x, y: e.y, text, size: e.size, color: e.color, w, h });
}

// ---- pictures -----------------------------------------------------------------

const MAX_SIDE = 4096;

async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Put picture files on the board, around world point `at` (or the middle of the view). */
async function addImageFiles(files, at = null) {
  const pictures = [];
  for (const f of files) {
    if (!IMAGE_TYPES.includes(f.type)) { toast(`${f.name || 'This file'} is not a PNG, JPEG, GIF or WebP picture.`); continue; }
    try {
      let blob = f;
      let bmp = await createImageBitmap(blob);
      if (Math.max(bmp.width, bmp.height) > MAX_SIDE) {
        // very big pictures are made smaller (a board is not a photo archive)
        const k = MAX_SIDE / Math.max(bmp.width, bmp.height);
        const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        blob = await c.convertToBlob({ type: f.type === 'image/png' ? 'image/png' : 'image/jpeg', quality: 0.9 });
        bmp = await createImageBitmap(blob);
      }
      const id = await sha256(await blob.arrayBuffer());
      await store.putAsset({ id, blob });
      renderer.addBitmap(id, bmp);
      pictures.push({ asset: id, w: bmp.width, h: bmp.height });
    } catch (err) {
      console.error(err);
      toast(`Could not read the picture ${f.name ?? ''}: ${err?.message ?? err}`);
    }
  }
  editor.insertImages(pictures, at);
}

// ---- clipboard ----------------------------------------------------------------

/** What was last copied from a board here: the clipboard holds this marker for it. */
let copyMark = null;

function onCopy(e, cut = false) {
  if (typing(document.activeElement) || !editor.selection.size) return;
  e.preventDefault();
  if (cut) editor.cut(); else editor.copy();
  copyMark = `whiteboard:${newId()}`;
  e.clipboardData.setData('text/plain', copyMark);
}

function onPaste(e) {
  if (typing(document.activeElement)) return;
  const data = e.clipboardData;
  if (!data) return;
  e.preventDefault();
  const files = [...data.files].filter((f) => f.type.startsWith('image/'));
  const text = data.getData('text/plain');
  const at = editor.pointer;
  if (files.length) { addImageFiles(files, at); return; }
  if (text && text === copyMark) { editor.paste(); return; }
  if (text.trim()) {
    // text from elsewhere: a text box with it, under the pointer
    const [x, y] = at ?? toWorld(editor.camera, innerWidth / 2, innerHeight / 2);
    const size = editor.styles.text.size;
    const { w, h } = texts.measure(text, size);
    const item = editor.commitText(null, { x, y, text, size, color: editor.styles.text.color, w, h });
    if (item) { editor.setTool('lasso'); editor.setSelection([item.id]); }
    return;
  }
  if (editor.clipboard) editor.paste();
}

// ---- input --------------------------------------------------------------------

function pointerInput(e, base = e) {
  return {
    x: e.clientX, y: e.clientY,
    pressure: e.pressure, pointerType: base.pointerType,
    button: base.button, buttons: base.buttons, time: e.timeStamp,
  };
}

function wireCanvas(canvas) {
  let active = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (active !== null) return;
    e.preventDefault(); // no autoscroll, and focus stays where ui.js puts it
    toggleBoards(false);
    document.activeElement?.blur?.();
    active = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    editor.pointerDown(pointerInput(e));
    if (!editor.gesture) { active = null; canvas.releasePointerCapture(e.pointerId); }
    updateCursor();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (active !== null && e.pointerId !== active) return;
    const events = active !== null && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ce of events.length ? events : [e]) editor.pointerMove(pointerInput(ce, e));
    if (active === null && editor.tool === 'lasso') {
      const box = editor.selectionBox();
      const [wx, wy] = editor.pointer;
      const over = !!box && wx >= box[0] && wx <= box[2] && wy >= box[1] && wy <= box[3];
      if (over !== overSelection) { overSelection = over; updateCursor(); }
    }
  });
  const end = (e) => {
    if (e.pointerId !== active) return;
    active = null;
    if (e.type === 'pointercancel') editor.pointerCancel();
    else editor.pointerUp(pointerInput(e));
    updateCursor();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => {
    if (active === null) { editor.pointer = null; renderer.request(); }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', (e) => {
    if (editor.tool !== 'lasso') return;
    const item = editor.textAt(e.clientX, e.clientY);
    if (item) { editor.clearSelection(); startEdit({ item }); }
  });
  // pictures dropped on the board
  canvas.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  canvas.addEventListener('drop', (e) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    addImageFiles(files, toWorld(editor.camera, e.clientX, e.clientY));
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    editor.wheel({ x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, deltaMode: e.deltaMode });
  }, { passive: false });
  // Safari's pinch on a trackpad
  let gestureScale = 1;
  canvas.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureScale = 1; });
  canvas.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    const f = e.scale / gestureScale;
    gestureScale = e.scale;
    editor.zoomAround(e.clientX, e.clientY, f);
  });
}

const typing = (el) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function onKeyDown(e) {
  if (typing(e.target)) {
    if (e.key === 'Escape' || e.key === 'Enter') e.target.blur();
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  const act = (fn) => { e.preventDefault(); fn(); };
  if (mod) {
    if (k === 'z') act(() => (e.shiftKey ? editor.redo() : editor.undo()));
    else if (k === 'y') act(() => editor.redo());
    else if (k === 'a') act(() => editor.selectAll());
    // Ctrl+C, X, V: the copy, cut and paste events (they see the system clipboard)
    else if (k === 'd') act(() => editor.duplicate());
    else if (e.code === 'BracketRight') act(() => editor.restack(e.shiftKey ? 'front' : 'forward'));
    else if (e.code === 'BracketLeft') act(() => editor.restack(e.shiftKey ? 'back' : 'backward'));
    else if (k === 's') act(exportSVG);
    else if (k === '=' || k === '+') act(() => editor.zoomBy(1.25));
    else if (k === '-') act(() => editor.zoomBy(0.8));
    else if (k === '0') act(() => editor.zoomTo(1));
    return;
  }
  if (e.altKey) return;
  if (e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) { editor.spacePan = true; updateCursor(); }
    return;
  }
  if (e.key === '!' || (e.shiftKey && e.code === 'Digit1')) return act(() => editor.zoomToFit());
  if (e.key === 'Delete' || e.key === 'Backspace') return act(() => editor.deleteSelection());
  if (e.key === 'Escape') { toggleBoards(false); return act(() => editor.clearSelection()); }
  const tools = { p: 'pen', h: 'highlighter', e: 'eraser', s: 'lasso', l: 'lasso', t: 'text', k: 'laser' };
  if (tools[k] && !e.shiftKey) act(() => editor.setTool(tools[k]));
}

function onKeyUp(e) {
  if (e.key === ' ') { editor.spacePan = false; updateCursor(); }
}

// ---- start --------------------------------------------------------------------

function resize() {
  editor.setViewport(innerWidth, innerHeight);
  renderer.resize(innerWidth, innerHeight, devicePixelRatio || 1);
}

export function start() {
  const canvas = $('board');
  editor = new Editor();
  renderer = new Renderer(canvas, editor);
  renderer.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || renderer.accent;
  texts = new TextMeasure($('textLayer'));
  renderer.loadAsset = (id) => store.getAsset(id);
  editor.on((kind, data) => {
    if (kind === 'view') { renderer.request(); updateZoom(); scheduleViewSave(); if (editing) placeEditor(); }
    else if (kind === 'live' || kind === 'selection') renderer.request();
    else if (kind === 'hidden') renderer.invalidate(data);
    else if (kind === 'history') updateHistory();
    else if (kind === 'edit') startEdit(data);
    if (kind === 'tool' || kind === 'style' || kind === 'selection') updateToolbar();
  });

  resize();
  addEventListener('resize', resize);
  // a window moved to a screen of another density
  const watchDpr = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); renderer.invalidateAll(); watchDpr(); }, { once: true });
  watchDpr();

  wireCanvas(canvas);
  buildToolbar();
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  document.addEventListener('copy', (e) => onCopy(e));
  document.addEventListener('cut', (e) => onCopy(e, true));
  document.addEventListener('paste', onPaste);
  addEventListener('blur', () => { editor.spacePan = false; updateCursor(); });

  $('boardsBtn').addEventListener('click', () => toggleBoards());
  $('newBoard').addEventListener('click', () => { location.hash = hashFor(newId()); toggleBoards(false); });
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) importFile(f);
  });
  $('boardName').addEventListener('change', rename);
  $('boardName').addEventListener('blur', rename);
  $('exportBtn').addEventListener('click', exportSVG);
  $('theme').addEventListener('click', toggleTheme);
  $('zoomIn').addEventListener('click', () => editor.zoomBy(1.25));
  $('zoomOut').addEventListener('click', () => editor.zoomBy(0.8));
  $('zoomLabel').addEventListener('click', () => editor.zoomTo(1));
  $('zoomFit').addEventListener('click', () => editor.zoomToFit());
  $('background').addEventListener('change', (e) => {
    renderer.background = e.target.value;
    renderer.request();
    if (meta) { meta.background = e.target.value; store.putBoard({ ...meta }).catch(saveFailed); }
  });

  addEventListener('hashchange', navigate);
  addEventListener('pagehide', () => { finishEdit(); flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  navigate();
}
