// Boards kept in this browser (IndexedDB).
//
// Two stores: `boards` holds one small record per board (its name, when it changed, where it
// was looked at, its paper), `items` one record per stroke, keyed [board, item]. A change is
// saved as the items it adds and removes, so that saving does not grow with the board.
//
// Browser only. The records are plain: see board.js's `plain`.

const DB = 'whiteboard';
const VERSION = 1;

/** @typedef {{id: string, name: string, created: number, updated: number, camera?: {x: number, y: number, zoom: number}, background?: string}} BoardMeta */

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('boards')) d.createObjectStore('boards', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: ['b', 'id'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The board store is blocked by another tab of this page.'));
  });
  return dbPromise;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error ?? new Error('aborted'));
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const itemsOf = (id) => IDBKeyRange.bound([id, ''], [id, '￿']);

/** Every board, the most recently changed first. @returns {Promise<BoardMeta[]>} */
export async function listBoards() {
  const tx = (await db()).transaction('boards');
  const all = await result(tx.objectStore('boards').getAll());
  return all.sort((a, b) => b.updated - a.updated);
}

/** @returns {Promise<BoardMeta|undefined>} */
export async function getBoard(id) {
  const tx = (await db()).transaction('boards');
  return result(tx.objectStore('boards').get(id));
}

/** A board's items, as stored (plain records). */
export async function loadItems(id) {
  const tx = (await db()).transaction('items');
  const rows = await result(tx.objectStore('items').getAll(itemsOf(id)));
  return rows.map(({ b, ...it }) => it);
}

/** @param {BoardMeta} meta */
export async function putBoard(meta) {
  const tx = (await db()).transaction('boards', 'readwrite');
  tx.objectStore('boards').put(meta);
  return done(tx);
}

/**
 * Save a change: the board's record, the items to remove (ids) and those to put.
 * @param {BoardMeta} meta
 */
export async function saveChange(meta, removedIds, added) {
  const tx = (await db()).transaction(['boards', 'items'], 'readwrite');
  const items = tx.objectStore('items');
  for (const id of removedIds) items.delete([meta.id, id]);
  for (const it of added) items.put({ ...it, b: meta.id });
  tx.objectStore('boards').put(meta);
  return done(tx);
}

export async function deleteBoard(id) {
  const tx = (await db()).transaction(['boards', 'items'], 'readwrite');
  tx.objectStore('boards').delete(id);
  tx.objectStore('items').delete(itemsOf(id));
  return done(tx);
}
