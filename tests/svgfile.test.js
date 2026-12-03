import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSVG, fromSVG, readItem } from '../src/svgfile.js';
import { makeStroke } from '../src/board.js';

const items = [
  makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [0, 0, 0.5, 100, 0, 0.5], z: 1 }),
  makeStroke({ tool: 'pen', color: '#1b1f24', size: 2, pts: [0, 0, 0.2, 50, 20, 0.5, 100, 0, 0.9], z: 2 }),
];

test('a board survives the round trip through its file', () => {
  const svg = toSVG(items, { name: 'Proofs & <stuff>', background: 'grid' });
  const back = fromSVG(svg);
  assert.equal(back.name, 'Proofs & <stuff>');
  assert.equal(back.background, 'grid');
  assert.equal(back.skipped, 0);
  assert.deepEqual(back.items.map((i) => [i.tool, i.color, i.size, i.pts, i.z]), items.map((i) => [i.tool, i.color, i.size, i.pts, i.z]));
  assert.notEqual(back.items[0].id, items[0].id, 'opened items get new ids');
});

test('the file is a picture: a viewBox around the ink, paper, and a path per stroke', () => {
  const svg = toSVG(items, { name: 'x' });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-?\d+ -?\d+ \d+ \d+"/);
  assert.match(svg, /<title>x<\/title>/);
  assert.match(svg, /stroke-opacity="0.5" style="mix-blend-mode:multiply"/);
  assert.match(svg, /<g fill="none" stroke="#1b1f24"[^>]*><path stroke-width/); // runs of a pen
  assert.equal(toSVG([], {}).includes('viewBox="0 0 800 600"'), true);
});

test('the name is escaped in the title and cannot close the data block', () => {
  const svg = toSVG(items, { name: ']]></metadata><script>alert(1)</script>' });
  assert.ok(!svg.includes('<script>'));
  assert.equal((svg.match(/]]>/g) || []).length, 1);
  assert.equal(fromSVG(svg).name, ']]></metadata><script>alert(1)</script>');
});

test('files that are not boards, or damaged, are refused with a reason', () => {
  assert.throws(() => fromSVG('<svg xmlns="http://www.w3.org/2000/svg"/>'), /not a whiteboard file/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{oops]]></metadata></svg>'), /damaged/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{"format":"other"}]]></metadata></svg>'), /not a whiteboard/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{"format":"whiteboard","version":99}]]></metadata></svg>'), /newer/);
});

test('every item read from a file is checked', () => {
  const ok = { tool: 'pen', color: '#AABBCC', size: 2, pts: [0, 0, 1] };
  assert.equal(readItem(ok, 1).color, '#aabbcc');
  for (const bad of [
    null, 'x', { ...ok, tool: 'script' }, { ...ok, color: 'red' }, { ...ok, color: '#000;x' },
    { ...ok, size: -1 }, { ...ok, size: 1e9 }, { ...ok, size: '2' }, { ...ok, pts: [] }, { ...ok, pts: [0, 0] },
    { ...ok, pts: [0, 0, NaN] }, { ...ok, pts: [0, '0', 1] }, { ...ok, pts: [1e12, 0, 1] }, { ...ok, pts: 'abc' },
  ]) assert.equal(readItem(bad, 1), null, JSON.stringify(bad));
  const svg = `<svg><metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 1, name: 5, background: 'evil', items: [ok, { tool: 'x' }] })}]]></metadata></svg>`;
  const back = fromSVG(svg);
  assert.equal(back.items.length, 1);
  assert.equal(back.skipped, 1);
  assert.equal(back.name, 'Imported board');
  assert.equal(back.background, 'none');
});
