import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imagePDF, rgbOf, pdfString, pageSize, deflate } from '../src/pdf.js';

const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

test('a one-page PDF: its objects where the xref says, the image inside, the page its size', async () => {
  const width = 3, height = 2;
  const rgb = Uint8Array.from({ length: 18 }, (_, i) => i * 10);
  const pdf = await imagePDF({ width, height, rgb, page: [150, 100], title: 'My (board)' });
  const s = latin1(pdf);
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)[1]);
  assert.ok(s.slice(startxref).startsWith('xref\n0 7\n'));
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 6);
  offsets.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1}`));
  assert.match(s, /\/MediaBox \[0 0 150 100\]/);
  assert.match(s, /\/Title \(My \\\(board\\\)\)/);
  // the image stream holds exactly the pixels
  const head = /4 0 obj\n<<[^>]*\/Width 3 \/Height 2[^>]*\/Length (\d+) >>\nstream\n/.exec(s);
  assert.ok(head);
  const start = head.index + head[0].length;
  const len = Number(head[1]);
  assert.equal(s.slice(start + len, start + len + 10), '\nendstream');
  assert.deepEqual(await inflate(pdf.subarray(start, start + len)), rgb);
});

test('the pixels must fit the size', async () => {
  await assert.rejects(imagePDF({ width: 2, height: 2, rgb: new Uint8Array(5), page: [1, 1] }));
});

test('see-through pixels are laid on the paper', () => {
  assert.deepEqual([...rgbOf(Uint8Array.from([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 128]), [252, 251, 248])],
    [255, 0, 0, 252, 251, 248, 126, 125, 124]);
});

test('PDF strings: ASCII escaped, the rest as UTF-16', () => {
  assert.equal(pdfString('a\\b'), '(a\\\\b)');
  assert.equal(pdfString('Tabule č'), '<FEFF0054006100620075006C00650020010D>');
});

test('page size: points for pixels, no bigger than 200 inches', () => {
  assert.deepEqual(pageSize(800, 600), [600, 450]);
  const [w, h] = pageSize(40000, 10000);
  assert.equal(w, 14400);
  assert.equal(h, 3600);
});

test('deflate makes zlib data', async () => {
  const d = await deflate(new Uint8Array(1000));
  assert.equal(d[0], 0x78);
  assert.ok(d.length < 100);
});
