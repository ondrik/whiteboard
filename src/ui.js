// The page: the only module that touches the DOM. It wires the browser's events to the
// editor, the editor to the renderer, and boards to the browser's storage.

import { Board, makeStroke, plain, newId, changeBounds } from './board.js';
import { Editor, PEN_COLORS, HIGHLIGHTER_COLORS, SIZES } from './editor.js';
import { Renderer } from './render.js';
import { toSVG, fromSVG, BACKGROUNDS } from './svgfile.js';
import { boardFromHash, hashFor, fileName } from './nav.js';
import { fit } from './camera.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const LAST = 'whiteboard:last';
const THEME = 'whiteboard:theme';
const UNTITLED = 'Untitled board';

/** @type {Editor} */ let editor;
/** @type {Renderer} */ let renderer;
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
    try { items.push(makeStroke(r)); } catch { /* a record this version cannot read */ }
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

function exportSVG() {
  if (!meta) return;
  const svg = toSVG(editor.board.all(), { name: meta.name, background: renderer.background });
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
  const b = data.items.reduce((acc, it) => acc ? [Math.min(acc[0], it.bbox[0]), Math.min(acc[1], it.bbox[1]), Math.max(acc[2], it.bbox[2]), Math.max(acc[3], it.bbox[3])] : [...it.bbox], null);
  if (b) m.camera = fit(b, innerWidth, innerHeight);
  await store.saveChange(m, [], data.items.map(plain));
  if (data.skipped) toast(`${data.skipped} item(s) in the file could not be read and were left out.`);
  location.hash = hashFor(m.id);
  toggleBoards(false);
}

// ---- toolbar ------------------------------------------------------------------

/** The drawing tool whose colours and widths the toolbar shows. */
const styleTool = () => (editor.tool === 'highlighter' ? 'highlighter' : 'pen');

function buildToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => editor.setTool(b.dataset.tool));
  $('customColor').addEventListener('input', (e) => pickColor(e.target.value));
  $('undo').addEventListener('click', () => editor.undo());
  $('redo').addEventListener('click', () => editor.redo());
  updateToolbar();
}

function pickColor(color) {
  if (editor.tool === 'lasso' && editor.selection.size) { editor.recolorSelection(color); return; }
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { color });
}

function pickSize(size) {
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { size });
}

function updateToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === editor.tool));
  const t = styleTool();
  const style = editor.styles[t];
  const colors = t === 'pen' ? PEN_COLORS : HIGHLIGHTER_COLORS;
  const recolour = editor.tool === 'lasso' && editor.selection.size > 0;
  $('swatches').replaceChildren(...colors.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--c', c);
    b.title = recolour ? `give the selection this colour (${c})` : c;
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(!recolour && c === style.color));
    b.addEventListener('click', () => pickColor(c));
    return b;
  }));
  $('customColor').value = style.color;
  // a colour of none of the swatches: the rainbow ring shows it is chosen
  const custom = $('customColor').parentElement;
  custom.classList.toggle('on', !recolour && !colors.includes(style.color));
  custom.style.setProperty('--c', style.color);
  $('sizes').replaceChildren(...SIZES[t].map((s, k) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon size';
    b.title = ['thin', 'medium', 'thick'][k] ?? `${s}`;
    b.setAttribute('aria-label', `${b.title} ${t}`);
    b.setAttribute('aria-pressed', String(s === style.size));
    const dot = document.createElement('span');
    dot.className = 'dot';
    const px = t === 'pen' ? 3 + k * 4 : 6 + k * 4;
    dot.style.width = dot.style.height = `${px}px`;
    b.append(dot);
    b.addEventListener('click', () => pickSize(s));
    return b;
  }));
  const canvas = $('board');
  canvas.className = `board tool-${editor.tool}`;
  updateCursor();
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
    if (e.button === 1) e.preventDefault(); // no autoscroll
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
    else if (k === 'c') { if (editor.selection.size) act(() => editor.copy()); }
    else if (k === 'x') { if (editor.selection.size) act(() => editor.cut()); }
    else if (k === 'v') { if (editor.clipboard) act(() => editor.paste()); }
    else if (k === 'd') act(() => editor.duplicate());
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
  const tools = { p: 'pen', h: 'highlighter', e: 'eraser', s: 'lasso', l: 'lasso' };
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
  editor.on((kind, data) => {
    if (kind === 'view') { renderer.request(); updateZoom(); scheduleViewSave(); }
    else if (kind === 'live' || kind === 'selection') renderer.request();
    else if (kind === 'hidden') renderer.invalidate(data);
    else if (kind === 'history') updateHistory();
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
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  navigate();
}
