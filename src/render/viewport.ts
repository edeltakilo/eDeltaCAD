/**
 * Maps world coordinates (drawing units, y up) to screen pixels (y down).
 *
 * The view scale works like DeltaCAD's: at view scale 1 one paper inch is one
 * screen inch (96 CSS pixels). A paper inch holds `drawingScale` world units.
 */
import type { Bounds, Pt } from './geometry';

export const PX_PER_INCH = 96;

export class Viewport {
  /** World point at the centre of the window. */
  cx = 0;
  cy = 0;
  viewScale = 1;
  width = 1;
  height = 1;

  constructor(public drawingScale = 1) {}

  /** CSS pixels per world unit. */
  get pxPerUnit(): number {
    return (PX_PER_INCH * this.viewScale) / (this.drawingScale || 1);
  }

  /** CSS pixels per paper inch (for dash lengths, arrow sizes, line weights). */
  get pxPerPaperInch(): number {
    return PX_PER_INCH * this.viewScale;
  }

  toScreen(p: Pt): Pt {
    const k = this.pxPerUnit;
    return { x: this.width / 2 + (p.x - this.cx) * k, y: this.height / 2 - (p.y - this.cy) * k };
  }

  toWorld(sx: number, sy: number): Pt {
    const k = this.pxPerUnit;
    return { x: this.cx + (sx - this.width / 2) / k, y: this.cy - (sy - this.height / 2) / k };
  }

  visibleBounds(): Bounds {
    const a = this.toWorld(0, this.height);
    const b = this.toWorld(this.width, 0);
    return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
  }

  /** Zoom so that `b` fills the window with a small margin. */
  fit(b: Bounds | null, margin = 0.05): void {
    if (!b) {
      this.cx = 0;
      this.cy = 0;
      this.viewScale = 1;
      return;
    }
    this.cx = (b.minX + b.maxX) / 2;
    this.cy = (b.minY + b.maxY) / 2;
    const w = Math.max(b.maxX - b.minX, 1e-9);
    const h = Math.max(b.maxY - b.minY, 1e-9);
    const usableW = this.width * (1 - 2 * margin);
    const usableH = this.height * (1 - 2 * margin);
    const k = Math.min(usableW / w, usableH / h);
    this.viewScale = (k * (this.drawingScale || 1)) / PX_PER_INCH;
    if (!Number.isFinite(this.viewScale) || this.viewScale <= 0) this.viewScale = 1;
  }

  /** Zoom by `factor` keeping the world point under screen (sx, sy) fixed. */
  zoomAt(factor: number, sx: number, sy: number): void {
    const before = this.toWorld(sx, sy);
    this.viewScale = Math.min(Math.max(this.viewScale * factor, 1e-6), 1e6);
    const after = this.toWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
  }

  panPixels(dx: number, dy: number): void {
    const k = this.pxPerUnit;
    this.cx -= dx / k;
    this.cy += dy / k;
  }

  snapshot(): ViewState {
    return { cx: this.cx, cy: this.cy, viewScale: this.viewScale };
  }

  restore(s: ViewState): void {
    this.cx = s.cx;
    this.cy = s.cy;
    this.viewScale = s.viewScale;
  }
}

export interface ViewState {
  cx: number;
  cy: number;
  viewScale: number;
}
