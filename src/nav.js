// Addresses and names: which board the page's address names, and what its file is called.
//
// A board's address is the page's own with #board=<id>; the id never leaves the browser
// (a fragment is not sent to the server).
//
// Pure, tested headless.

const ID = /^[a-z0-9]{1,40}$/;

/** The board id in a location hash ("#board=abc"), or null. */
export function boardFromHash(hash) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const id = q.get('board');
  return id && ID.test(id) ? id : null;
}

export const hashFor = (id) => `#board=${id}`;

/** A file name for a board: its name, without what file systems refuse, and .svg. */
export function fileName(name) {
  const base = String(name)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  return `${base || 'whiteboard'}.svg`;
}
