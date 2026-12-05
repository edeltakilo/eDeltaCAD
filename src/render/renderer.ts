/**
 * Canvas 2D renderer for drawing primitives.
 */
import type { DcColor, DcDrawing } from '../format/types';
import type { PathTextPrimitive, Primitive, Pt, Style } from './geometry';
import { LineType, layoutPathText, setTextMeasure } from './geometry';
import type { Viewport } from './viewport';

/**
 * DeltaCad's 16-colour palette, in the order of its colour drop-down. Version 7
 * files store colours as an index into this list. Values are CSS colours.
 */
export const PALETTE = [
  '#000000', // 0 black
  '#ff0000', // 1 red
  '#00ff00', // 2 green
  '#ffff00', // 3 yellow
  '#0000ff', // 4 blue
  '#ff00ff', // 5 magenta
  '#800000', // 6 dark red
  '#808080', // 7 grey
  '#c0c0c0', // 8 light grey
  '#00ffff', // 9 cyan
  '#008000', // 10 dark green
  '#808000', // 11 olive
  '#000080', // 12 navy
  '#800080', // 13 purple
  '#008080', // 14 teal
  '#ffffff', // 15 white
];

export function cssColor(c: DcColor, background: 'white' | 'black' = 'white'): string {
  let css: string;
  if (c.kind === 'index') {
    css = PALETTE[c.value & 15];
  } else {
    const v = c.value;
    const r = v & 0xff;
    const g = (v >> 8) & 0xff;
    const b = (v >> 16) & 0xff;
    css = `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  }
  // On a black background, white and black swap places.
  if (background === 'black') {
    if (css === '#000000') return '#ffffff';
    if (css === '#ffffff') return '#000000';
  }
  return css;
}

/** Drawing defaults used when a file does not say otherwise (paper inches). */
export interface RenderSettings {
  thickness: number[];
  dash: Record<number, number[]>;
  arrowLength: number;
  arrowRatio: number;
  hatchSpacing: number;
}

export const DEFAULT_SETTINGS: RenderSettings = {
  thickness: [0.005, 0.01, 0.02, 0.075, 0.15],
  dash: {
    [LineType.Hidden]: [0.125, 0.03125],
    [LineType.Center]: [0.75, 0.0625, 0.125, 0.0625],
    [LineType.Phantom]: [0.75, 0.0625, 0.125, 0.0625, 0.125, 0.0625],
    [LineType.Cutting]: [0.75, 0.0625, 0.25, 0.0625],
    [LineType.Stitch]: [0.0625, 0.0625],
  },
  arrowLength: 0.1875,
  arrowRatio: 3,
  hatchSpacing: 0.1,
};

/** Read the line data stored in a drawing's header (see docs/FILE_FORMAT.md). */
export function settingsFromDrawing(d: DcDrawing): RenderSettings {
  const f = d.header.settingsF;
  const s: RenderSettings = structuredClone(DEFAULT_SETTINGS);
  const ok = (x: number) => Number.isFinite(x) && x > 0 && x < 100;
  if (f.length >= 14 && f.slice(1, 14).every(ok)) {
    s.thickness = [f[1], f[2], f[3], d.header.settingsD?.[0] ?? 0.075, d.header.settingsD?.[1] ?? 0.15];
    const long = f[17] && ok(f[17]) ? Math.min(Math.max(0.75, f[16] || 0.25), f[17]) : 0.75;
    s.dash[LineType.Phantom] = [long, f[5], f[4], f[5], f[4], f[5]];
    s.dash[LineType.Center] = [long, f[7], f[6], f[7]];
    s.dash[LineType.Hidden] = [f[8], f[9]];
    s.dash[LineType.Cutting] = [long, f[11], f[10], f[11]];
    s.dash[LineType.Stitch] = [f[12], f[13]];
  }
  const g = d.header.settingsG;
  if (ok(d.header.settingsG0)) s.arrowRatio = d.header.settingsG0;
  if (ok(d.header.settingsA)) s.arrowLength = d.header.settingsA;
  if (g.length && d.header.settingsC && ok(d.header.settingsC.c)) s.hatchSpacing = d.header.settingsC.c;
  return s;
}

export interface FontInfo {
  face: string;
  bold: boolean;
  italic: boolean;
}

export function fontsFromDrawing(d: DcDrawing): FontInfo[] {
  return d.header.fonts.map((f) => ({
    face: f.face.text || 'Arial',
    bold: (f.logfont[4] ?? 400) >= 600,
    italic: (f.logfont[5] ?? 0) !== 0,
  }));
}

export interface RenderOptions {
  background: 'white' | 'black';
  settings: RenderSettings;
  fonts: FontInfo[];
  /** Entities (by index) drawn in the highlight colour: the selection and the object under the cursor. */
  highlight?: ReadonlySet<number>;
}

/**
 * Colour of selected and hovered objects. DeltaCad lets the user pick it; its
 * default is not known yet, so this is a stand-in.
 */
export const HIGHLIGHT_COLOR = '#ff00ff';

/** CSS font for a DeltaCad font entry at a given em size in pixels. */
export function cssFont(font: FontInfo | undefined, em: number): string {
  const f = font ?? { face: 'Arial', bold: false, italic: false };
  return `${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}${em}px "${f.face}", Arial, sans-serif`;
}

/** Windows cell height = ascent + descent; most faces put about 0.87 of an em in a cell. */
export const EM_PER_CELL = 0.87;

let measureCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;

/**
 * Width of one line of text whose cell height is `cellHeight` (any unit).
 * Falls back to an estimate when there is no canvas (tests).
 */
export function measureTextWidth(text: string, font: FontInfo | undefined, cellHeight: number): number {
  if (measureCtx === undefined) {
    try {
      measureCtx =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(1, 1).getContext('2d')
          : typeof document !== 'undefined'
            ? document.createElement('canvas').getContext('2d')
            : null;
    } catch {
      measureCtx = null;
    }
  }
  const em = 100;
  if (!measureCtx) return text.length * 0.5 * cellHeight * EM_PER_CELL;
  measureCtx.font = cssFont(font, em);
  return (measureCtx.measureText(text).width / em) * cellHeight * EM_PER_CELL;
}

const measureCache = new Map<string, number>();
setTextMeasure(measureTextWidth);

export class Renderer {
  constructor(
    private ctx: CanvasRenderingContext2D,
    private view: Viewport,
  ) {}

  clear(background: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  draw(prims: Primitive[], opts: RenderOptions): void {
    for (const p of prims) this.drawPrimitive(p, opts);
  }

  private lineWidth(style: Style, opts: RenderOptions): number {
    const idx = Math.min(Math.max(style.lineWeight, 0), 4);
    const actual = (opts.settings.thickness[idx] ?? 0.01) * this.view.pxPerPaperInch;
    // "At least one pixel different": each heavier weight is at least one pixel wider.
    return Math.max(actual, idx + 1);
  }

  private path(pts: Pt[], closed: boolean): void {
    const { ctx, view } = this;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const s = view.toScreen(p);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    if (closed) ctx.closePath();
  }

  drawPrimitive(p: Primitive, opts: RenderOptions): void {
    const { ctx, view } = this;
    const color =
      p.owner !== undefined && opts.highlight?.has(p.owner) ? HIGHLIGHT_COLOR : cssColor(p.style.color, opts.background);
    switch (p.kind) {
      case 'stroke': {
        ctx.strokeStyle = color;
        ctx.lineWidth = this.lineWidth(p.style, opts);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const dash = opts.settings.dash[p.style.lineType];
        ctx.setLineDash(dash ? dash.map((d) => Math.max(1, d * view.pxPerPaperInch)) : []);
        this.path(p.pts, p.closed);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.arrows && p.pts.length >= 2) {
          const n = p.pts.length;
          this.arrow(p.pts[n - 1], p.pts[n - 2], color, opts);
          if (p.arrows === 'both') this.arrow(p.pts[0], p.pts[1], color, opts);
        }
        break;
      }
      case 'fill': {
        if (p.hatch) {
          this.hatch(p.pts, color, opts);
        } else {
          ctx.fillStyle = color;
          this.path(p.pts, true);
          ctx.fill('evenodd');
          // A hairline outline keeps thin filled shapes visible.
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        break;
      }
      case 'point': {
        const s = view.toScreen(p.p);
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(s.x) - 1, Math.round(s.y) - 1, 3, 3);
        break;
      }
      case 'arrow':
        this.arrow(p.tip, p.from, color, opts);
        break;
      case 'text':
        this.text(p, color, opts);
        break;
      case 'pathText':
        this.pathText(p, color);
        break;
    }
  }

  private arrow(tip: Pt, from: Pt, color: string, opts: RenderOptions): void {
    const { ctx, view } = this;
    const t = view.toScreen(tip);
    const f = view.toScreen(from);
    const len = opts.settings.arrowLength * view.pxPerPaperInch;
    const half = len / opts.settings.arrowRatio / 2;
    const dx = f.x - t.x;
    const dy = f.y - t.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-9 || len < 1) return;
    const ux = dx / d;
    const uy = dy / d;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(t.x, t.y);
    ctx.lineTo(t.x + ux * len - uy * half, t.y + uy * len + ux * half);
    ctx.lineTo(t.x + ux * len + uy * half, t.y + uy * len - ux * half);
    ctx.closePath();
    ctx.fill();
  }

  private hatch(pts: Pt[], color: string, opts: RenderOptions): void {
    const { ctx, view } = this;
    const screen = pts.map((p) => view.toScreen(p));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of screen) {
      minX = Math.min(minX, s.x);
      maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y);
      maxY = Math.max(maxY, s.y);
    }
    const gap = Math.max(3, opts.settings.hatchSpacing * view.pxPerPaperInch);
    ctx.save();
    this.path(pts, true);
    ctx.clip('evenodd');
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const h = maxY - minY;
    for (let x = minX - h; x <= maxX; x += gap) {
      ctx.moveTo(x, maxY);
      ctx.lineTo(x + h, minY);
    }
    ctx.stroke();
    ctx.restore();
  }

  private text(p: Extract<Primitive, { kind: 'text' }>, color: string, opts: RenderOptions): void {
    const { ctx, view } = this;
    const k = view.pxPerUnit;
    const boxH = p.height * k;
    const lineH = boxH / Math.max(1, p.lines.length);
    if (lineH < 0.75) return;
    const font = opts.fonts[p.fontIndex] ?? opts.fonts[0] ?? { face: 'Arial', bold: false, italic: false };
    const em = lineH * EM_PER_CELL;
    const css = cssFont(font, em);
    ctx.font = css;
    const boxW = p.width * k;
    // Scale horizontally so the widest line matches the stored width, as DeltaCad measured it.
    let sx = 1;
    if (boxW > 0) {
      const widest = Math.max(...p.lines.map((l) => this.measure(l, css, em)));
      if (widest > 0) sx = Math.min(Math.max(boxW / widest, 0.6), 1.6);
    }
    const c = view.toScreen(p.center);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(-p.angle);
    ctx.scale(sx, 1);
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    const halfW = boxW / 2 / sx;
    ctx.textAlign = p.align < 0 ? 'left' : p.align > 0 ? 'right' : 'center';
    const x = boxW > 0 ? (p.align < 0 ? -halfW : p.align > 0 ? halfW : 0) : 0;
    if (boxW <= 0) ctx.textAlign = 'center';
    p.lines.forEach((line, i) => {
      const y = -boxH / 2 + (i + 0.5) * lineH;
      ctx.fillText(line, x, y);
    });
    ctx.restore();
  }

  private pathText(p: PathTextPrimitive, color: string): void {
    const { ctx, view } = this;
    const cellPx = p.cell * view.pxPerUnit;
    if (cellPx < 0.75) return;
    const em = cellPx * EM_PER_CELL;
    ctx.save();
    ctx.font = cssFont(p.font, em);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    // Where the baseline sits below the path, in pixels, for each vertical anchor.
    const descent = 0.21 * cellPx;
    const down = [cellPx - descent, cellPx / 2 - descent, 0, -descent][p.vAnchor] ?? 0;
    ctx.textBaseline = 'alphabetic';
    for (const g of layoutPathText(p)) {
      if (g.ch === ' ') continue;
      const s = view.toScreen(g.at);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(-g.angle);
      ctx.fillText(g.ch, 0, down);
      ctx.restore();
    }
    ctx.restore();
  }

  private measure(text: string, css: string, em: number): number {
    const key = `${css}|${text}`;
    let w = measureCache.get(key);
    if (w === undefined) {
      w = this.ctx.measureText(text).width;
      if (measureCache.size > 5000) measureCache.clear();
      measureCache.set(key, w);
    }
    return em > 0 ? w : 0;
  }
}
