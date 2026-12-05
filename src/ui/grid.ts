/**
 * The grid: spacing, base point, X/Y or isometric layout, and whether it is
 * shown (as points or lines, in a colour, every n grid points). View > Grid
 * changes the active window's grid; Options > Grid sets the one new windows start with.
 */
import type { Pt } from '../render/geometry';
import { PALETTE } from '../render/renderer';
import type { Viewport } from '../render/viewport';
import { fmt } from '../tools/tool';
import { evaluateNumber } from './entry';
import { openResDialog } from './resDialog';
import type { SnapMode } from './statusbar';

export interface GridSettings {
  /** Spacing in paper inches (multiplied by the drawing scale), as DeltaCad's default grid is 0.25". */
  sx: number;
  sy: number;
  /** Base point in drawing units. */
  bx: number;
  by: number;
  isometric: boolean;
  visible: boolean;
  lines: boolean;
  /** Dot size in pixels (1 to 5). */
  size: number;
  /** Palette index. */
  color: number;
  /** Show every nth grid point. */
  every: number;
}

export const DEFAULT_GRID: GridSettings = { sx: 0.25, sy: 0.25, bx: 0, by: 0, isometric: false, visible: false, lines: false, size: 1, color: 8, every: 1 };

const STORE = 'edeltacad.grid';

/** The grid new windows start with (Options > Grid), kept in the browser. */
export function startupGrid(): GridSettings {
  try {
    const s = localStorage.getItem(STORE);
    if (s) return { ...DEFAULT_GRID, ...JSON.parse(s) };
  } catch {
    // Storage may be unavailable (private mode); fall back to the defaults.
  }
  return { ...DEFAULT_GRID };
}

export function saveStartupGrid(g: GridSettings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(g));
  } catch {
    // Not fatal: the setting just lasts for this session.
  }
}

/** Grid point nearest p. Isometric grids offset every other row by half a spacing. */
export function snapToGrid(p: Pt, g: GridSettings, scale: number): Pt {
  const sx = g.sx * scale;
  const sy = g.sy * scale;
  if (!(sx > 0) || !(sy > 0)) return p;
  const row = Math.round((p.y - g.by) / sy);
  const shift = g.isometric && row % 2 !== 0 ? sx / 2 : 0;
  const col = Math.round((p.x - g.bx - shift) / sx);
  return { x: g.bx + shift + col * sx, y: g.by + row * sy };
}

/** Paint the visible grid under the drawing. */
export function drawGrid(ctx: CanvasRenderingContext2D, view: Viewport, g: GridSettings, scale: number): void {
  if (!g.visible) return;
  let every = Math.max(1, Math.round(g.every));
  const sx = g.sx * scale;
  const sy = g.sy * scale;
  if (!(sx > 0) || !(sy > 0)) return;
  const k = view.pxPerUnit;
  // Too dense to see: thin it out the way a screen would.
  while (Math.min(sx, sy) * every * k < 6) every *= 2;
  const b = view.visibleBounds();
  const r0 = Math.floor((b.minY - g.by) / sy / every) * every;
  const r1 = Math.ceil((b.maxY - g.by) / sy);
  const c0 = Math.floor((b.minX - g.bx) / sx / every) * every - every;
  const c1 = Math.ceil((b.maxX - g.bx) / sx) + every;
  ctx.save();
  const color = PALETTE[g.color] ?? '#808080';
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  if (g.lines && !g.isometric) {
    ctx.beginPath();
    for (let c = c0; c <= c1; c += every) {
      const x = Math.round(view.toScreen({ x: g.bx + c * sx, y: 0 }).x) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, view.height);
    }
    for (let r = r0; r <= r1; r += every) {
      const y = Math.round(view.toScreen({ x: 0, y: g.by + r * sy }).y) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(view.width, y);
    }
    ctx.stroke();
  } else {
    const s = Math.max(1, Math.min(5, Math.round(g.size)));
    for (let r = r0; r <= r1; r += every) {
      const shift = g.isometric && r % 2 !== 0 ? sx / 2 : 0;
      for (let c = c0; c <= c1; c += every) {
        const p = view.toScreen({ x: g.bx + shift + c * sx, y: g.by + r * sy });
        ctx.fillRect(Math.round(p.x - (s - 1) / 2), Math.round(p.y - (s - 1) / 2), s, s);
      }
    }
  }
  ctx.restore();
}

/** DeltaCad's Grid dialog (spacing shown in drawing units). Resolves the new grid and snap mode, or null on Cancel. */
export async function gridDialog(g: GridSettings, snap: SnapMode, scale: number, title?: string): Promise<{ grid: GridSettings; snap: SnapMode } | null> {
  let out: { grid: GridSettings; snap: SnapMode } | null = null;
  const fill = (d: import('./resDialog').ResDialog, x: GridSettings) => {
    d.setText(4701, fmt(x.sx * scale));
    d.setText(4702, fmt(x.sy * scale));
    d.setText(1401, fmt(x.bx));
    d.setText(1402, fmt(x.by));
    d.setChecked(x.isometric ? 3608 : 3607, true);
    d.setChecked(x.visible ? 3605 : 3606, true);
    d.setChecked(x.lines ? 10060 : 10059, true);
    d.options(4703, ['1', '2', '3', '4', '5'], Math.max(0, Math.min(4, x.size - 1)));
    d.color = x.color;
    d.setText(4704, String(x.every));
  };
  await openResDialog(
    '4700',
    (d) => {
      if (title) d.root.parentElement!.querySelector('.dlg-title span')!.textContent = title;
      d.group([3601, 3602, 3603]);
      d.group([3605, 3606]);
      d.group([3607, 3608]);
      d.group([10059, 10060]);
      d.setChecked(snap === 'nearest' ? 3601 : snap === 'grid' ? 3602 : 3603, true);
      fill(d, g);
      d.hide(2601);
    },
    (id, d) => {
      if (id === 209) fill(d, DEFAULT_GRID);
      return true;
    },
    (d) => {
      try {
        const grid: GridSettings = {
          sx: evaluateNumber(d.text(4701)) / scale,
          sy: evaluateNumber(d.text(4702)) / scale,
          bx: evaluateNumber(d.text(1401)),
          by: evaluateNumber(d.text(1402)),
          isometric: d.checked(3608),
          visible: d.checked(3605),
          lines: d.checked(10060),
          size: d.selected(4703) + 1,
          color: d.color,
          every: Math.max(1, Math.round(evaluateNumber(d.text(4704)))),
        };
        if (!(grid.sx > 0) || !(grid.sy > 0)) throw new Error('The grid spacing must be greater than zero.');
        out = { grid, snap: d.checked(3601) ? 'nearest' : d.checked(3602) ? 'grid' : 'off' };
      } catch {
        return true;
      }
    },
  );
  return out;
}
