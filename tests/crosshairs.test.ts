import { expect, test } from 'vitest';
import { DEFAULT_CROSSHAIRS, drawCrosshairs } from '../src/ui/crosshairs';

function recorder() {
  const lines: number[][] = [];
  let start: number[] = [];
  const ctx = {
    save() {},
    restore() {},
    beginPath() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    ellipse(_x: number, _y: number, rx: number, ry: number) {
      lines.push(['ellipse' as unknown as number, rx, ry]);
    },
    moveTo(x: number, y: number) {
      start = [x, y];
    },
    lineTo(x: number, y: number) {
      lines.push([...start, x, y]);
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, lines };
}

test("snap cross-hairs are DeltaCad's: four 8 pixel dashes starting 4 pixels out", () => {
  const { ctx, lines } = recorder();
  drawCrosshairs(ctx, 100, 50, DEFAULT_CROSSHAIRS.snap);
  expect(lines).toEqual([
    [100, 54, 100, 62],
    [100, 46, 100, 38],
    [104, 50, 112, 50],
    [96, 50, 88, 50],
  ]);
});

test('base point cross-hairs are 45 degree dashes and a circle', () => {
  const { ctx, lines } = recorder();
  drawCrosshairs(ctx, 0, 0, DEFAULT_CROSSHAIRS.base);
  expect(lines).toEqual([
    [3, 3, 7, 7],
    [3, -3, 7, -7],
    [-3, 3, -7, 7],
    [-3, -3, -7, -7],
    ['ellipse', 3, 3],
  ]);
  expect(DEFAULT_CROSSHAIRS.base.color).toBe('#ff0000');
});
