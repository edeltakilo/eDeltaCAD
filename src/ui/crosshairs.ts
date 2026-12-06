/**
 * The small cross-hairs DeltaCad draws at the snap point and at the selection's
 * base point, and Options > Snap Mode Crosshairs / Select Base Point
 * Crosshairs (dialog 9002). Shapes and defaults are DeltaCad's (from
 * DELTACAD.EXE): the snap cross-hairs are black horizontal and vertical dashes,
 * the base point is red 45 degree dashes with a circle.
 */
import { PALETTE } from '../render/renderer';
import { openResDialog } from './resDialog';

export interface Crosshairs {
  /** CSS colour */
  color: string;
  /** Line thickness in pixels (1-16). */
  thickness: number;
  horizontalVertical: boolean;
  diagonal: boolean;
  circle: boolean;
  box: boolean;
  /** Gap from the centre and dash length, horizontal and vertical, in pixels. */
  gapH: number;
  gapV: number;
  dashH: number;
  dashV: number;
  circleW: number;
  circleH: number;
  boxW: number;
  boxH: number;
}

export type CrosshairKind = 'snap' | 'base';

export const DEFAULT_CROSSHAIRS: Record<CrosshairKind, Crosshairs> = {
  snap: {
    color: '#000000',
    thickness: 2,
    horizontalVertical: true,
    diagonal: false,
    circle: false,
    box: false,
    gapH: 4,
    gapV: 4,
    dashH: 8,
    dashV: 8,
    circleW: 6,
    circleH: 6,
    boxW: 8,
    boxH: 8,
  },
  base: {
    color: '#ff0000',
    thickness: 2,
    horizontalVertical: false,
    diagonal: true,
    circle: true,
    box: false,
    gapH: 3,
    gapV: 3,
    dashH: 4,
    dashV: 4,
    circleW: 3,
    circleH: 3,
    boxW: 8,
    boxH: 8,
  },
};

const KEY = 'edeltacad.crosshairs';

export function loadCrosshairs(kind: CrosshairKind): Crosshairs {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULT_CROSSHAIRS[kind], ...(all[kind] ?? {}) };
  } catch {
    return { ...DEFAULT_CROSSHAIRS[kind] };
  }
}

function saveCrosshairs(kind: CrosshairKind, c: Crosshairs): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    all[kind] = c;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // No storage: the change lasts until the page closes.
  }
}

/**
 * Draw cross-hairs centred on screen point (x, y), the way DeltaCad does: a
 * pixel at the centre, dashes that start `gap` pixels out, an ellipse of the
 * circle radii and a box of the side lengths.
 */
export function drawCrosshairs(ctx: CanvasRenderingContext2D, x: number, y: number, c: Crosshairs): void {
  x = Math.round(x);
  y = Math.round(y);
  ctx.save();
  ctx.strokeStyle = c.color;
  ctx.fillStyle = c.color;
  ctx.lineWidth = c.thickness;
  ctx.lineCap = 'butt';
  const off = c.thickness % 2 ? 0.5 : 0;
  const dot = (px: number, py: number) => ctx.fillRect(px, py, 1, 1);
  const seg = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(x1 + off, y1 + off);
    ctx.lineTo(x2 + off, y2 + off);
    ctx.stroke();
    dot(x2, y2);
  };
  dot(x, y);
  if (c.horizontalVertical) {
    seg(x, y + c.gapV, x, y + c.gapV + c.dashV);
    seg(x, y - c.gapV, x, y - c.gapV - c.dashV);
    seg(x + c.gapH, y, x + c.gapH + c.dashH, y);
    seg(x - c.gapH, y, x - c.gapH - c.dashH, y);
  }
  if (c.diagonal) {
    seg(x + c.gapH, y + c.gapV, x + c.gapH + c.dashH, y + c.gapV + c.dashV);
    seg(x + c.gapH, y - c.gapV, x + c.gapH + c.dashH, y - c.gapV - c.dashV);
    seg(x - c.gapH, y + c.gapV, x - c.gapH - c.dashH, y + c.gapV + c.dashV);
    seg(x - c.gapH, y - c.gapV, x - c.gapH - c.dashH, y - c.gapV - c.dashV);
  }
  if (c.circle) {
    ctx.beginPath();
    ctx.ellipse(x + off, y + off, Math.max(0.5, c.circleW), Math.max(0.5, c.circleH), 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (c.box) {
    const l = x - Math.trunc(c.boxW / 2);
    const t = y - Math.trunc(c.boxH / 2);
    ctx.strokeRect(l + off, t + off, Math.trunc(c.boxW / 2) * 2, Math.trunc(c.boxH / 2) * 2);
  }
  ctx.restore();
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

/** Options > Snap Mode Crosshairs / Select Base Point Crosshairs. */
export async function crosshairsDialog(kind: CrosshairKind): Promise<boolean> {
  let c = loadCrosshairs(kind);
  const r = await openResDialog(
    '9002',
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent =
        kind === 'snap' ? 'Snap mode crosshairs options' : 'Select base point crosshairs options';
      const canvas = document.createElement('canvas');
      canvas.width = 46;
      canvas.height = 46;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.background = '#fff';
      d.el(10047).replaceChildren(canvas);
      const fields: [number, keyof Crosshairs, number][] = [
        [10033, 'gapH', 0],
        [10034, 'dashH', 1],
        [10035, 'gapV', 0],
        [10036, 'dashV', 1],
        [10041, 'circleW', 1],
        [10042, 'circleH', 1],
        [10043, 'boxW', 1],
        [10044, 'boxH', 1],
      ];
      const checks: [number, keyof Crosshairs][] = [
        [10029, 'horizontalVertical'],
        [10030, 'diagonal'],
        [10031, 'circle'],
        [10032, 'box'],
      ];
      const show = () => {
        const i = PALETTE.indexOf(c.color.toLowerCase());
        d.color = i >= 0 ? i : 0;
        d.options(10048, range(1, 16), c.thickness - 1);
        for (const [id, k, from] of fields) d.options(id, range(from, 16), (c[k] as number) - from);
        for (const [id, k] of checks) d.setChecked(id, c[k] as boolean);
        sample();
      };
      const read = (): Crosshairs => {
        const out = { ...c, color: PALETTE[d.color] ?? '#000000', thickness: d.selected(10048) + 1 };
        for (const [id, k, from] of fields) (out[k] as number) = d.selected(id) + from;
        for (const [id, k] of checks) (out[k] as boolean) = d.checked(id);
        return out;
      };
      const sample = () => {
        const ctx = canvas.getContext('2d')!;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawCrosshairs(ctx, 23, 23, read());
      };
      d.root.addEventListener('change', () => {
        c = read();
        sample();
      });
      d.root.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.color-item')) setTimeout(() => ((c = read()), sample()));
      });
      d.el(2721).addEventListener('click', () => {
        c = { ...DEFAULT_CROSSHAIRS[kind] };
        show();
      });
      show();
    },
    (id) => id === 2721,
    () => {
      saveCrosshairs(kind, c);
    },
  );
  return r === 'ok';
}
