// The colour wheel (as in Philips Hue's app): a disc whose angle is the hue (red at the top,
// then clockwise yellow, green, cyan, blue, magenta) and whose distance from the centre is
// the saturation (white in the middle, the pure colour at the rim); a slider below gives the
// brightness. That is HSV, and it is exactly what app.css's gradients draw: a conic gradient
// of the six pure colours, faded linearly to white towards the centre, darkened by black.
//
// Pure, tested headless.

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

/** h in [0, 360), s and v in [0, 1] → '#rrggbb'. */
export function hsvToHex(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * clamp(Math.min(k, 4 - k), 0, 1);
  };
  return `#${[f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A hex colour ('#rgb' or '#rrggbb', the '#' optional) as '#rrggbb', or null. */
export function normalHex(text) {
  const m = HEX.exec(String(text).trim());
  if (!m) return null;
  const d = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${d.toLowerCase()}`;
}

/** '#rrggbb' → {h, s, v}; a grey has hue 0. */
export function hexToHsv(hex) {
  const n = parseInt(normalHex(hex)?.slice(1) ?? '000000', 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const s = v ? d / v : 0;
  let h = 0;
  if (d) {
    if (v === r) h = ((g - b) / d) % 6;
    else if (v === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = ((h * 60) + 360) % 360;
  }
  return { h, s, v };
}

/**
 * The hue and saturation at a point of the wheel, given from its centre (y down, as on
 * screen); a point outside the disc gives the colour on its rim.
 */
export function wheelAt(dx, dy, radius) {
  const s = clamp(Math.hypot(dx, dy) / radius, 0, 1);
  const h = s ? ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360 : 0;
  return { h, s };
}

/** Where a hue and saturation are on the wheel, from its centre. */
export function wheelPoint(h, s, radius) {
  const a = (h * Math.PI) / 180;
  return { x: Math.sin(a) * s * radius, y: -Math.cos(a) * s * radius };
}

/** The recently chosen colours: this one first, no repeats, at most `max`. */
export function remember(recent, color, max = 8) {
  const c = normalHex(color);
  if (!c) return recent;
  return [c, ...recent.filter((x) => x !== c)].slice(0, max);
}
