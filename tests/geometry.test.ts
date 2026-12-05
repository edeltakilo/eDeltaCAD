import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDrawing } from '../src/format/reader';
import { arcPoints, dimensionGeometry, drawingPrimitives, primitiveBounds } from '../src/render/geometry';
import { Viewport } from '../src/render/viewport';

const SAMPLES = join(__dirname, 'fixtures', 'samples');

describe('geometry', () => {
  it('builds finite primitives and bounds for every sample', () => {
    for (const f of readdirSync(SAMPLES)) {
      const d = readDrawing(new Uint8Array(readFileSync(join(SAMPLES, f))));
      const prims = drawingPrimitives(d);
      const b = primitiveBounds(prims);
      if (f === 'DEFAULT.DC') {
        expect(b).toBeNull();
        continue;
      }
      expect(b, f).not.toBeNull();
      for (const v of Object.values(b!)) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('flattens a quarter arc counter-clockwise', () => {
    const pts = arcPoints({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, 1, 1);
    expect(pts[0].x).toBeCloseTo(1);
    expect(pts[pts.length - 1].y).toBeCloseTo(1);
    for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeCloseTo(1);
    expect(pts.every((p) => p.x >= -1e-9 && p.y >= -1e-9)).toBe(true);
  });

  it('places a vertical dimension line through the text position', () => {
    // From HOUSE.DC: ends at x=128.27, text at x=163.27, dimension line at 90 degrees.
    const d = dimensionGeometry([128.2726, 92.3903, 128.2726, -24.6097, 163.2726, 33.8903, 10, 90, 0]);
    expect(d.dimA.x).toBeCloseTo(163.2726);
    expect(d.dimA.y).toBeCloseTo(92.3903);
    expect(d.dimB.x).toBeCloseTo(163.2726);
    expect(d.dimB.y).toBeCloseTo(-24.6097);
  });
});

describe('viewport', () => {
  it('fits bounds and maps back and forth', () => {
    const v = new Viewport(1);
    v.width = 800;
    v.height = 600;
    v.fit({ minX: 0, minY: 0, maxX: 10, maxY: 5 }, 0);
    expect(v.toScreen({ x: 0, y: 2.5 }).x).toBeCloseTo(0);
    expect(v.toScreen({ x: 10, y: 2.5 }).x).toBeCloseTo(800);
    const w = v.toWorld(123, 456);
    const s = v.toScreen(w);
    expect(s.x).toBeCloseTo(123);
    expect(s.y).toBeCloseTo(456);
  });

  it('keeps the point under the cursor fixed when zooming', () => {
    const v = new Viewport(96);
    v.width = 500;
    v.height = 400;
    const before = v.toWorld(100, 50);
    v.zoomAt(2, 100, 50);
    const after = v.toWorld(100, 50);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
});
