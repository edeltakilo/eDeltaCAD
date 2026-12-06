/**
 * Turns .DC entities into simple drawing primitives in world coordinates
 * (y up). Curves are flattened into polylines so the renderer, bounds and
 * later hit-testing all work on the same shapes.
 */
import type { DcDrawing, DcEntity, DcGroup, DcPoint, DcColor } from '../format/types';
import { EntityType } from '../format/types';

export type Pt = DcPoint;

export interface Transform {
  /** p' = (a*x + c*y + e, b*x + d*y + f) */
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const IDENTITY: Transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function apply(t: Transform, p: Pt): Pt {
  return { x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f };
}

export function compose(outer: Transform, inner: Transform): Transform {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

/** Uniform scale factor of a transform (for sizes such as text height). */
function scaleOf(t: Transform): number {
  return Math.sqrt(Math.abs(t.a * t.d - t.b * t.c));
}

export interface Style {
  color: DcColor;
  lineType: number;
  lineWeight: number;
}

export type Primitive = PrimitiveShape & {
  /** Index of the top-level entity this primitive was drawn for. */
  owner?: number;
};

export type PrimitiveShape =
  | { kind: 'stroke'; pts: Pt[]; closed: boolean; style: Style; arrows?: 'end' | 'both' }
  | { kind: 'fill'; pts: Pt[]; style: Style; hatch: boolean }
  | {
      kind: 'text';
      lines: string[];
      center: Pt;
      width: number;
      height: number;
      /** radians, counter-clockwise */
      angle: number;
      style: Style;
      fontIndex: number;
      /** -1 left, 0 centre, 1 right */
      align: number;
    }
  | { kind: 'point'; p: Pt; style: Style }
  | { kind: 'arrow'; tip: Pt; from: Pt; style: Style }
  | PathTextPrimitive;

/** Text laid along a path (curved text and spline text). */
export interface PathTextPrimitive {
  kind: 'pathText';
  text: string;
  /** World polyline the text follows; glyphs stand on its left side. */
  path: Pt[];
  /** Where the insertion point sits along the path, 0 to 1. */
  anchor: number;
  /** -1 text starts at the anchor, 0 centred on it, 1 ends at it. */
  align: number;
  /** 0 path at the top of the text, 1 centre, 2 baseline, 3 bottom. */
  vAnchor: number;
  /** Text cell height in world units. */
  cell: number;
  /** Extra space between characters, world units. */
  spacing: number;
  font: TextFont;
  style: Style;
}

export interface TextFont {
  face: string;
  bold: boolean;
  italic: boolean;
}

/** Width of `text` in world units for a cell height; the renderer installs a canvas-based one. */
type Measure = (text: string, font: TextFont, cell: number) => number;
let measureText: Measure = (t, _f, cell) => t.length * 0.5 * cell;
export function setTextMeasure(m: Measure): void {
  measureText = m;
}

export interface Glyph {
  ch: string;
  /** Point on the path under the glyph's centre, world units. */
  at: Pt;
  /** Direction of the path there, radians counter-clockwise. */
  angle: number;
  width: number;
}

/** Place each character of a path text along its path. */
export function layoutPathText(p: PathTextPrimitive): Glyph[] {
  const pts = p.path;
  if (pts.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const L = cum[cum.length - 1];
  if (!(L > 0)) return [];
  const chars = [...p.text.replace(/\r?\n/g, ' ')];
  const widths = chars.map((c) => measureText(c, p.font, p.cell));
  const total = widths.reduce((a, b) => a + b, 0) + p.spacing * Math.max(0, chars.length - 1);
  let s = p.anchor * L - (p.align < 0 ? 0 : p.align > 0 ? total : total / 2);
  const at = (d: number): { pt: Pt; angle: number } => {
    // Past the ends, carry on along the end segments.
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const seg = cum[i] - cum[i - 1] || 1;
    const t = (d - cum[i - 1]) / seg;
    return { pt: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const out: Glyph[] = [];
  chars.forEach((ch, i) => {
    const w = widths[i];
    const { pt, angle } = at(s + w / 2);
    out.push({ ch, at: pt, angle, width: w });
    s += w + p.spacing;
  });
  return out;
}

/** Each glyph's cell as a four-corner box, world units. */
export function pathTextBoxes(p: PathTextPrimitive): Pt[][] {
  const [lo, hi] = glyphSpan(p.vAnchor).map((k) => k * p.cell);
  return layoutPathText(p).map((g) => {
    const c = Math.cos(g.angle);
    const s = Math.sin(g.angle);
    const hw = g.width / 2;
    return [
      [-hw, lo],
      [hw, lo],
      [hw, hi],
      [-hw, hi],
    ].map(([dx, dy]) => ({ x: g.at.x + dx * c - dy * s, y: g.at.y + dx * s + dy * c }));
  });
}

/** How far a glyph cell reaches below and above the path, in cells, for each vertical anchor. */
export function glyphSpan(vAnchor: number): [number, number] {
  const descent = 0.21;
  return vAnchor === 0 ? [-1, 0] : vAnchor === 1 ? [-0.5, 0.5] : vAnchor === 2 ? [-descent, 1 - descent] : [0, 1];
}

/** Path text vertical anchor from the stored text flags (bits 3-4). */
export function textVAnchor(flags: number): number {
  return (flags >> 3) & 3;
}

/** Horizontal insertion point from the stored flags (bits 1-2): -1 left, 0 centre, 1 right. */
export function textHAnchor(flags: number): number {
  const h = flags & 6;
  return h === 2 ? 0 : h === 4 ? 1 : -1;
}

/**
 * The circle a curved text follows. The insertion point is on the circle, at the top
 * when the angle is 0; a negative radius puts the centre above, so the text curves the other way.
 */
export function curvedTextPath(at: Pt, radius: number, angleDeg: number, steps = 192): Pt[] {
  const a = angleDeg * DEG;
  const up = { x: -Math.sin(a), y: Math.cos(a) };
  const c = { x: at.x - radius * up.x, y: at.y - radius * up.y };
  const R = Math.abs(radius);
  if (!(R > 0)) return [];
  const th0 = a + Math.PI / 2;
  const out: Pt[] = [];
  for (let k = 0; k <= steps; k++) {
    const sArc = -Math.PI * R + (2 * Math.PI * R * k) / steps;
    const th = th0 - sArc / radius;
    out.push({ x: c.x + radius * Math.cos(th), y: c.y + radius * Math.sin(th) });
  }
  return out;
}

/** Line type codes (Line type drop-down order). */
export const LineType = {
  Solid: 0,
  Hidden: 1,
  Center: 2,
  Phantom: 3,
  Cutting: 4,
  Break: 5,
  Stitch: 6,
  Arrow: 7,
  TwoArrow: 8,
  Filled: 9,
  /** 10 and above select a hatch pattern */
  Hatch: 10,
} as const;

const DEG = Math.PI / 180;
const ARC_STEP = 3 * DEG;

/**
 * Flatten an elliptical arc from `start` to `end` counter-clockwise. The ellipse
 * axes are rotated by (cs, sn). start == end gives the full ellipse.
 */
export function arcPoints(
  c: Pt,
  start: Pt,
  end: Pt,
  rx: number,
  ry: number,
  cs = 1,
  sn = 0,
): Pt[] {
  const ang = (p: Pt) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const u = (dx * cs + dy * sn) / (rx || 1);
    const v = (-dx * sn + dy * cs) / (ry || 1);
    return Math.atan2(v, u);
  };
  const a0 = ang(start);
  let a1 = ang(end);
  if (Math.abs(start.x - end.x) < 1e-9 && Math.abs(start.y - end.y) < 1e-9) a1 = a0 + 2 * Math.PI;
  while (a1 <= a0) a1 += 2 * Math.PI;
  const n = Math.max(8, Math.ceil((a1 - a0) / ARC_STEP));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + ((a1 - a0) * i) / n;
    const u = rx * Math.cos(t);
    const v = ry * Math.sin(t);
    out.push({ x: c.x + u * cs - v * sn, y: c.y + u * sn + v * cs });
  }
  return out;
}

export function ellipsePoints(c: Pt, rx: number, ry: number, cs = 1, sn = 0): Pt[] {
  const s = { x: c.x + rx * cs, y: c.y + rx * sn };
  const pts = arcPoints(c, s, s, rx, ry, cs, sn);
  pts.pop();
  return pts;
}

export function bezierPoints(p: Pt[]): Pt[] {
  const out: Pt[] = [p[0]];
  for (let i = 0; i + 3 < p.length; i += 3) {
    const [a, b, c, d] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
    for (let k = 1; k <= 24; k++) {
      const t = k / 24;
      const m = 1 - t;
      out.push({
        x: m * m * m * a.x + 3 * m * m * t * b.x + 3 * m * t * t * c.x + t * t * t * d.x,
        y: m * m * m * a.y + 3 * m * m * t * b.y + 3 * m * t * t * c.y + t * t * t * d.y,
      });
    }
  }
  return out;
}

/**
 * A line's rect is stored normalised (x1 <= x2, y1 >= y2); the low two flag
 * bits say which diagonal it is: 0 horizontal, 1 vertical, 2 rising (/), 3 falling (\).
 */
export function lineEndpoints(e: { rect: { x1: number; y1: number; x2: number; y2: number }; flags: number }): [Pt, Pt] {
  const r = e.rect;
  if ((e.flags & 3) === 2) return [{ x: r.x1, y: r.y2 }, { x: r.x2, y: r.y1 }];
  return [{ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y2 }];
}

/** Store a line from p to q: normalised rect plus direction flags. */
export function lineRectAndFlags(p: Pt, q: Pt, oldFlags = 0): { rect: { x1: number; y1: number; x2: number; y2: number }; flags: number } {
  const [a, b] = p.x <= q.x ? [p, q] : [q, p];
  const rect = { x1: a.x, y1: Math.max(a.y, b.y), x2: b.x, y2: Math.min(a.y, b.y) };
  let dir: number;
  if (a.y === b.y) dir = 0;
  else if (a.x === b.x) dir = 1;
  else dir = b.y > a.y ? 2 : 3;
  return { rect, flags: (oldFlags & ~3) | dir };
}

/** Close a region outline: filled, hatched or plain depending on line type. */
function region(pts: Pt[], style: Style, out: Primitive[]): void {
  if (style.lineType === LineType.Filled) {
    out.push({ kind: 'fill', pts, style, hatch: false });
  } else if (style.lineType >= LineType.Hatch) {
    out.push({ kind: 'fill', pts, style, hatch: true });
    // 50 and above: hatched with no outline (dcHATCHNOOUTLINE).
    if (style.lineType < 50) out.push({ kind: 'stroke', pts, closed: true, style: { ...style, lineType: LineType.Solid } });
  } else {
    out.push({ kind: 'stroke', pts, closed: true, style });
  }
}

function openPath(pts: Pt[], style: Style, out: Primitive[]): void {
  const arrows =
    style.lineType === LineType.Arrow ? 'end' : style.lineType === LineType.TwoArrow ? 'both' : undefined;
  out.push({ kind: 'stroke', pts, closed: false, style, arrows });
}

/** How the lines of a text line up (justification, bits 5-6): -1 left, 0 centre, 1 right. */
function textAlign(flags: number): number {
  const j = (flags >> 5) & 3;
  return j === 1 ? 0 : j === 2 ? 1 : -1;
}

/** Face and style of font table entry `i`. */
export function fontOf(d: DcDrawing, i: number): TextFont {
  const f = d.header.fonts[i] ?? d.header.fonts[0];
  if (!f) return { face: 'Arial', bold: false, italic: false };
  return { face: f.face.text || 'Arial', bold: (f.logfont[4] ?? 400) >= 600, italic: !!f.logfont[5] };
}

export interface DimensionGeometry {
  extA: [Pt, Pt];
  extB: [Pt, Pt];
  dimA: Pt;
  dimB: Pt;
  text: Pt;
  angle: number;
}

/**
 * Work out a dimension's lines from its stored values: end A, end B, text
 * position, then text height, dimension-line angle and extension-line angle.
 */
export function dimensionGeometry(g: number[]): DimensionGeometry {
  const A = { x: g[0], y: g[1] };
  const B = { x: g[2], y: g[3] };
  const T = { x: g[4], y: g[5] };
  const a7 = (g[7] ?? 0) * DEG;
  let a8 = (g[8] ?? 90) * DEG;
  const u = { x: Math.cos(a7), y: Math.sin(a7) };
  let w = { x: Math.cos(a8), y: Math.sin(a8) };
  // Parallel extension and dimension lines cannot meet; use a perpendicular instead.
  if (Math.abs(u.x * w.y - u.y * w.x) < 1e-6) {
    a8 = a7 + Math.PI / 2;
    w = { x: Math.cos(a8), y: Math.sin(a8) };
  }
  // Solve P + s*w = T + t*u for the point on the dimension line.
  const meet = (P: Pt): Pt => {
    const det = w.x * -u.y - w.y * -u.x;
    const rx = T.x - P.x;
    const ry = T.y - P.y;
    const s = (rx * -u.y - ry * -u.x) / det;
    return { x: P.x + s * w.x, y: P.y + s * w.y };
  };
  const dimA = meet(A);
  const dimB = meet(B);
  return { extA: [A, dimA], extB: [B, dimB], dimA, dimB, text: T, angle: a7 };
}

const PT_TO_INCH = 1 / 72;

/** Dimension kinds, as stored in a dimension's first header byte (dcCreateDim's dimtype). */
export const DimType = {
  Horizontal: 0,
  Vertical: 1,
  Angled: 2,
  AngledAngled: 3,
  Arrow: 4,
  Diameter: 5,
  Radius: 6,
  Angle: 7,
  Coordinate: 8,
  ArcLength: 9,
  Length: 10,
  Area: 11,
} as const;

/** Dimension flag bits (second header byte). */
export const DIM_NO_EXT_A = 8;
export const DIM_NO_EXT_B = 16;
export const DIM_ARROWS_OUT = 4;

/** Turn DeltaCad's stacked-fraction codes into plain text: 2'-6 \\FR(1/4)\\FR(") becomes 2'-6 1/4". */
export function dimDisplayText(s: string): string {
  return s.replace(/\\\\FR\(([^)]*)\)/g, '$1');
}

function dimensionPrimitives(e: Extract<DcEntity, { type: 0x05 }>, ctx: BuildContext, t: Transform, style: Style, out: Primitive[]): void {
  const P = (p: Pt) => apply(t, p);
  const g = e.geom;
  const kind = e.lineType;
  const flags = e.lineWeight;
  const line: Style = { ...style, lineType: LineType.Solid, lineWeight: 0 };
  const seg = (a: Pt, b: Pt) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-9) out.push({ kind: 'stroke', pts: [P(a), P(b)], closed: false, style: line });
  };
  const arrow = (tip: Pt, from: Pt) => {
    if (Math.hypot(tip.x - from.x, tip.y - from.y) > 1e-9) out.push({ kind: 'arrow', tip: P(tip), from: P(from), style: line });
  };
  const A = { x: g[0], y: g[1] };
  const B = { x: g[2], y: g[3] };
  const T = { x: g[4], y: g[5] };
  const hPts = g[6] || 10;
  const h = hPts * PT_TO_INCH * ctx.scale;
  /** A line with a gap where the text sits on it, as DeltaCad leaves room for the number. */
  const gapped = (a: Pt, b: Pt) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-9) return;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const along = (T.x - a.x) * u.x + (T.y - a.y) * u.y;
    const off = Math.abs((T.x - a.x) * -u.y + (T.y - a.y) * u.x);
    const half = (e.d1 > 0 ? e.d1 : h * 2) / 2 + h * 0.25;
    if (off > h * 0.6 || along + half < 0 || along - half > L) return seg(a, b);
    const at = (t: number) => ({ x: a.x + u.x * t, y: a.y + u.y * t });
    if (along - half > 0) seg(a, at(along - half));
    if (along + half < L) seg(at(along + half), b);
  };
  let textAngle = 0;
  let align = 0;
  const out_ = !!(flags & DIM_ARROWS_OUT);
  // Short tails drawn outside the ends when the arrows point out.
  const tail = 2 * h;
  switch (kind) {
    case DimType.Arrow:
    case DimType.Coordinate:
    case DimType.Length:
    case DimType.Area: {
      // Leader: arrow head at A, then to B, then to the text.
      seg(A, B);
      arrow(A, B);
      align = T.x >= B.x ? -1 : 1;
      break;
    }
    case DimType.Angle:
    case DimType.ArcLength: {
      const r = Math.hypot(T.x - A.x, T.y - A.y);
      const a0 = g[7] * DEG;
      let a1 = g[8] * DEG;
      while (a1 <= a0) a1 += 2 * Math.PI;
      if (r > 1e-9) {
        const s = { x: A.x + r * Math.cos(a0), y: A.y + r * Math.sin(a0) };
        const f = { x: A.x + r * Math.cos(a1), y: A.y + r * Math.sin(a1) };
        const pts = arcPoints(A, s, f, r, r);
        out.push({ kind: 'stroke', pts: pts.map(P), closed: false, style: line });
        if (pts.length > 1) {
          arrow(pts[0], pts[1]);
          arrow(pts[pts.length - 1], pts[pts.length - 2]);
        }
      }
      textAngle = 0;
      break;
    }
    case DimType.Diameter:
    case DimType.Radius: {
      // The line runs from A through B and on to the text when the text is outside.
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const L = Math.hypot(dx, dy);
      const u = L > 1e-12 ? { x: dx / L, y: dy / L } : { x: 1, y: 0 };
      const tt = (T.x - A.x) * u.x + (T.y - A.y) * u.y;
      const lo = Math.min(0, tt);
      const hi = Math.max(L, tt);
      gapped({ x: A.x + u.x * lo, y: A.y + u.y * lo }, { x: A.x + u.x * hi, y: A.y + u.y * hi });
      if (kind === DimType.Diameter) arrow(A, B);
      arrow(B, A);
      textAngle = 0;
      break;
    }
    default: {
      const d = dimensionGeometry(g);
      if (!(flags & DIM_NO_EXT_A)) seg(d.extA[0], d.extA[1]);
      if (!(flags & DIM_NO_EXT_B)) seg(d.extB[0], d.extB[1]);
      const L = Math.hypot(d.dimB.x - d.dimA.x, d.dimB.y - d.dimA.y);
      if (L > 1e-9) {
        const u = { x: (d.dimB.x - d.dimA.x) / L, y: (d.dimB.y - d.dimA.y) / L };
        if (out_) {
          seg({ x: d.dimA.x - u.x * tail, y: d.dimA.y - u.y * tail }, d.dimA);
          seg(d.dimB, { x: d.dimB.x + u.x * tail, y: d.dimB.y + u.y * tail });
          arrow(d.dimA, { x: d.dimA.x - u.x, y: d.dimA.y - u.y });
          arrow(d.dimB, { x: d.dimB.x + u.x, y: d.dimB.y + u.y });
        } else {
          gapped(d.dimA, d.dimB);
          arrow(d.dimA, d.dimB);
          arrow(d.dimB, d.dimA);
        }
        // Text outside the ends: carry the dimension line out to it.
        const tt = (T.x - d.dimA.x) * u.x + (T.y - d.dimA.y) * u.y;
        if (tt < 0 && !out_) seg({ x: d.dimA.x + u.x * tt, y: d.dimA.y + u.y * tt }, d.dimA);
        if (tt > L && !out_) seg(d.dimB, { x: d.dimA.x + u.x * tt, y: d.dimA.y + u.y * tt });
      }
      textAngle = d.angle;
    }
  }
  let a = textAngle + Math.atan2(t.b, t.a);
  // Keep dimension text readable (never upside down).
  if (a > Math.PI / 2 + 1e-6) a -= Math.PI;
  if (a < -Math.PI / 2 - 1e-6) a += Math.PI;
  out.push({
    kind: 'text',
    lines: dimDisplayText(e.text.text).split(/\r?\n/),
    center: P(T),
    width: 0,
    height: h * scaleOf(t),
    angle: a,
    style,
    fontIndex: e.i1,
    align,
  });
}

export interface BuildContext {
  drawing: DcDrawing;
  groups: Map<number, DcGroup>;
  /** Drawing scale: world units per paper inch. */
  scale: number;
}

export function entityPrimitives(
  e: DcEntity,
  ctx: BuildContext,
  t: Transform = IDENTITY,
  out: Primitive[] = [],
  depth = 0,
): Primitive[] {
  const style: Style = { color: e.color, lineType: e.lineType, lineWeight: e.lineWeight };
  const P = (p: Pt) => apply(t, p);
  const r = e.rect;
  switch (e.type) {
    case EntityType.Point:
      out.push({ kind: 'point', p: P({ x: r.x1, y: r.y1 }), style });
      break;
    case EntityType.Line:
      openPath(lineEndpoints(e).map(P), style, out);
      break;
    case EntityType.Box:
      region(
        [
          { x: r.x1, y: r.y1 },
          { x: r.x2, y: r.y1 },
          { x: r.x2, y: r.y2 },
          { x: r.x1, y: r.y2 },
        ].map(P),
        style,
        out,
      );
      break;
    case EntityType.Ellipse: {
      const c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
      region(ellipsePoints(c, Math.abs(r.x2 - r.x1) / 2, Math.abs(r.y1 - r.y2) / 2).map(P), style, out);
      break;
    }
    case EntityType.RotatedEllipse: {
      const c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
      region(ellipsePoints(c, e.radiusX, e.radiusY, e.cos, e.sin).map(P), style, out);
      break;
    }
    case EntityType.Arc: {
      const pts = arcPoints(e.center, e.start, e.end, e.rx, e.ry).map(P);
      const full = Math.abs(e.start.x - e.end.x) < 1e-9 && Math.abs(e.start.y - e.end.y) < 1e-9;
      if (full || style.lineType === LineType.Filled || style.lineType >= LineType.Hatch) {
        if (full) pts.pop();
        region(pts, style, out);
      } else openPath(pts, style, out);
      break;
    }
    case EntityType.RotatedArc:
      openPath(arcPoints(e.center, e.start, e.end, e.rx, e.ry, e.cos, e.sin).map(P), style, out);
      break;
    case EntityType.Shape:
      if (e.points.length > 2) region(e.points.map(P), style, out);
      else if (e.points.length === 2) openPath(e.points.map(P), style, out);
      break;
    case EntityType.Spline:
      if (e.points.length >= 4) openPath(bezierPoints(e.points).map(P), style, out);
      break;
    case EntityType.CText: {
      const g = e.geom;
      out.push({
        kind: 'pathText',
        text: e.text.text,
        path: curvedTextPath({ x: g[0], y: g[1] }, g[3], g[4]).map(P),
        anchor: 0.5,
        align: textHAnchor(e.i3),
        vAnchor: textVAnchor(e.i3),
        cell: g[5] * PT_TO_INCH * ctx.scale * scaleOf(t),
        spacing: g[2] * scaleOf(t),
        font: fontOf(ctx.drawing, e.i1),
        style,
      });
      break;
    }
    case EntityType.Text: {
      const text = e.text.text;
      const lines = text.split(/\r?\n/);
      const angleDeg = e.angle;
      const a = angleDeg * DEG;
      const W0 = Math.abs(r.x2 - r.x1);
      const H0 = Math.abs(r.y1 - r.y2);
      // The stored rect bounds the rotated text box; recover the box size.
      let w = e.width;
      let h = H0;
      const cs = Math.abs(Math.cos(a));
      const sn = Math.abs(Math.sin(a));
      if (sn > 1e-6) {
        if (cs > 1e-6) {
          // Solve W0 = w*cs + h*sn, H0 = w*sn + h*cs
          const det = cs * cs - sn * sn;
          if (Math.abs(det) > 1e-6) {
            w = (W0 * cs - H0 * sn) / det;
            h = (H0 * cs - W0 * sn) / det;
          } else {
            h = Math.max(0, (H0 - w * sn) / cs);
          }
        } else {
          w = H0;
          h = W0;
        }
      } else {
        w = W0;
      }
      if (!(h > 0)) {
        h = e.height * PT_TO_INCH * ctx.scale * lines.length;
      }
      const s = scaleOf(t);
      const rot = Math.atan2(t.b, t.a);
      out.push({
        kind: 'text',
        lines,
        center: P({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 }),
        width: Math.abs(w) * s,
        height: Math.abs(h) * s,
        angle: a + rot,
        style,
        fontIndex: e.i1,
        align: textAlign(e.textFlags),
      });
      break;
    }
    case EntityType.SpText: {
      if (e.points.length < 4) break;
      out.push({
        kind: 'pathText',
        text: e.text.text,
        path: bezierPoints(e.points).map(P),
        anchor: (textHAnchor(e.i2) + 1) / 2,
        align: textHAnchor(e.i2),
        vAnchor: textVAnchor(e.i2),
        cell: e.geom[1] * PT_TO_INCH * ctx.scale * scaleOf(t),
        spacing: e.geom[0] * scaleOf(t),
        font: fontOf(ctx.drawing, e.i1),
        style,
      });
      break;
    }
    case EntityType.Dimension:
      dimensionPrimitives(e, ctx, t, style, out);
      break;
    case EntityType.Insert: {
      const g = ctx.groups.get(e.group);
      if (!g || depth > 8) break;
      const a = e.angle * DEG;
      const s = e.scale;
      const local: Transform = {
        a: s * Math.cos(a),
        b: s * Math.sin(a),
        c: -s * Math.sin(a),
        d: s * Math.cos(a),
        e: e.x,
        f: e.y,
      };
      const m = compose(t, local);
      for (const child of g.entities) entityPrimitives(child, ctx, m, out, depth + 1);
      break;
    }
    case EntityType.Picture:
      // Pictures have no samples yet; show their frame.
      out.push({
        kind: 'stroke',
        pts: [
          { x: r.x1, y: r.y1 },
          { x: r.x2, y: r.y1 },
          { x: r.x2, y: r.y2 },
          { x: r.x1, y: r.y2 },
        ].map(P),
        closed: true,
        style: { ...style, lineType: LineType.Solid },
      });
      break;
  }
  return out;
}

export function buildContext(drawing: DcDrawing): BuildContext {
  return {
    drawing,
    groups: new Map(drawing.groups.map((g) => [g.id, g])),
    scale: drawing.header.scale || 1,
  };
}

export function drawingPrimitives(drawing: DcDrawing, visible: (e: DcEntity) => boolean = () => true): Primitive[] {
  const ctx = buildContext(drawing);
  const out: Primitive[] = [];
  drawing.entities.forEach((e, i) => {
    if (!visible(e)) return;
    const start = out.length;
    entityPrimitives(e, ctx, IDENTITY, out);
    for (let k = start; k < out.length; k++) out[k].owner = i;
  });
  return out;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function primitiveBounds(prims: Primitive[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (p: Pt) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };
  for (const p of prims) {
    switch (p.kind) {
      case 'stroke':
      case 'fill':
        p.pts.forEach(add);
        break;
      case 'point':
        add(p.p);
        break;
      case 'arrow':
        add(p.tip);
        break;
      case 'text': {
        const hw = p.width / 2;
        const hh = p.height / 2;
        const c = Math.cos(p.angle);
        const s = Math.sin(p.angle);
        for (const [dx, dy] of [
          [-hw, -hh],
          [hw, -hh],
          [hw, hh],
          [-hw, hh],
        ]) {
          add({ x: p.center.x + dx * c - dy * s, y: p.center.y + dx * s + dy * c });
        }
        break;
      }
      case 'pathText':
        for (const box of pathTextBoxes(p)) box.forEach(add);
        break;
    }
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}
