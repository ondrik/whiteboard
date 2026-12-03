// A PDF of one picture: the board, drawn by render.js's `rasterize`, as one page the size of
// the board. Written by hand (a PDF of one image is a few objects); the pixels are compressed
// without loss (FlateDecode, by the platform's CompressionStream).
//
// Pure (CompressionStream is in browsers and in Node), tested headless.

const te = new TextEncoder();
const MAX_PT = 14400; // the largest page a PDF reader must take: 200 inches
export const PT_PER_PX = 0.75; // a CSS pixel is 1/96 inch, a point 1/72

/** zlib-compress bytes. */
export async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** RGBA pixels (as from getImageData) without their alpha, on `paper` where they are see-through. */
export function rgbOf(rgba, paper = [255, 255, 255]) {
  const out = new Uint8Array((rgba.length / 4) * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    const a = rgba[i + 3] / 255;
    out[j] = Math.round(rgba[i] * a + paper[0] * (1 - a));
    out[j + 1] = Math.round(rgba[i + 1] * a + paper[1] * (1 - a));
    out[j + 2] = Math.round(rgba[i + 2] * a + paper[2] * (1 - a));
  }
  return out;
}

/** A PDF text string: plain ASCII escaped, anything else as UTF-16 with a byte-order mark. */
export function pdfString(s) {
  s = String(s);
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, '\\$&')})`;
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** The page's size in points for a board `w` × `h` CSS pixels, no bigger than a PDF page may be. */
export function pageSize(w, h) {
  const f = Math.min(PT_PER_PX, MAX_PT / w, MAX_PT / h);
  return [Math.round(w * f * 100) / 100, Math.round(h * f * 100) / 100];
}

/**
 * A PDF file of one page showing an image.
 * @param {{width: number, height: number, rgb: Uint8Array, page: [number, number], title?: string}} o
 *   the image's pixels (3 bytes each, rows top to bottom) and the page's size in points
 * @returns {Promise<Uint8Array>}
 */
export async function imagePDF({ width, height, rgb, page, title = '' }) {
  if (rgb.length !== width * height * 3) throw new Error('the pixels do not fit the size');
  const image = await deflate(rgb);
  const [pw, ph] = page;
  const content = te.encode(`q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q\n`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>`, image],
    [`<< /Length ${content.length} >>`, content],
    `<< /Title ${pdfString(title)} /Producer (whiteboard) >>`,
  ];
  // the second line: bytes above 127, which tell programs that the file is binary
  const parts = [Uint8Array.from([...'%PDF-1.4\n%'].map((c) => c.charCodeAt(0)).concat([0xe2, 0xe3, 0xcf, 0xd3, 10]))];
  let size = parts[0].length;
  const offsets = [];
  const add = (bytes) => { parts.push(bytes); size += bytes.length; };
  objects.forEach((o, i) => {
    offsets.push(size);
    if (Array.isArray(o)) {
      add(te.encode(`${i + 1} 0 obj\n${o[0]}\nstream\n`));
      add(o[1]);
      add(te.encode('\nendstream\nendobj\n'));
    } else add(te.encode(`${i + 1} 0 obj\n${o}\nendobj\n`));
  });
  const xref = size;
  add(te.encode(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  ));
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
