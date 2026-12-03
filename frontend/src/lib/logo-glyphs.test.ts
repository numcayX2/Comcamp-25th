import assert from 'node:assert/strict';
import test from 'node:test';

import { LOGO, LOGO_CHARS } from './logo-glyphs.ts';

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Bounding box of a traced polygon path (M/L/Z, absolute coordinates only). */
function pathBox(d: string): Box {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const points = d.match(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g) ?? [];
  assert.ok(points.length >= 3, `path has too few points: ${d.slice(0, 24)}…`);
  for (const point of points) {
    const [, xs, ys] = point.match(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/)!;
    const x = Number(xs);
    const y = Number(ys);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return { x0, x1, y0, y1 };
}

test('LOGO keeps the traced 1959 × 283 mark and 16 closed polygons', () => {
  assert.equal(LOGO.w, 1959);
  assert.equal(LOGO.h, 283);
  assert.equal(LOGO.glyphs.length, 16);
  for (const glyph of LOGO.glyphs) {
    assert.match(glyph.d, /^M/);
    assert.doesNotMatch(glyph.d, /[^MLZ\d\s.\-]/, 'only absolute M/L/Z commands are expected');
  }
});

test('LOGO_CHARS has 11 characters and uses every glyph exactly once', () => {
  assert.equal(LOGO_CHARS.length, 11);
  const used = LOGO_CHARS.flatMap((char) => char.glyphs).sort((a, b) => a - b);
  assert.deepEqual(used, Array.from({ length: LOGO.glyphs.length }, (_, i) => i));
  assert.deepEqual(LOGO_CHARS.map((char) => char.name).join(''), 'Comcamp25th');
});

test('every character bbox stays inside the mark and matches its glyphs', () => {
  for (const char of LOGO_CHARS) {
    assert.ok(char.x0 >= 0 && char.x1 <= LOGO.w, `${char.name}: x outside 0..${LOGO.w}`);
    assert.ok(char.y0 >= 0 && char.y1 <= LOGO.h, `${char.name}: y outside 0..${LOGO.h}`);

    const boxes = char.glyphs.map((i) => pathBox(LOGO.glyphs[i].d));
    const union = {
      x0: Math.min(...boxes.map((b) => b.x0)),
      x1: Math.max(...boxes.map((b) => b.x1)),
      y0: Math.min(...boxes.map((b) => b.y0)),
      y1: Math.max(...boxes.map((b) => b.y1)),
    };
    assert.deepEqual(
      { x0: char.x0, x1: char.x1, y0: char.y0, y1: char.y1 },
      union,
      `${char.name}: bbox must be the union of its glyphs`,
    );
    assert.equal(char.cx, (char.x0 + char.x1) / 2);
    assert.equal(char.cy, (char.y0 + char.y1) / 2);
  }
});
