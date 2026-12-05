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
  | { kind: 'arrow'; tip: Pt; from: Pt; style: Style };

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
    out.push({ kind: 'stroke', pts, closed: true, style: { ...style, lineType: LineType.Solid } });
  } else {
    out.push({ kind: 'stroke', pts, closed: true, style });
  }
}

function openPath(pts: Pt[], style: Style, out: Primitive[]): void {
  const arrows =
    style.lineType === LineType.Arrow ? 'end' : style.lineType === LineType.TwoArrow ? 'both' : undefined;
  out.push({ kind: 'stroke', pts, closed: false, style, arrows });
}

/** Text horizontal alignment from the stored flags. */
function textAlign(flags: number): number {
  const h = flags & 6;
  return h === 2 ? 0 : h === 4 ? 1 : -1;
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
    case EntityType.Text:
    case EntityType.CText: {
      const text = e.text.text;
      const lines = text.split(/\r?\n/);
      const angleDeg = e.type === EntityType.Text ? e.angle : e.geom[4];
      const a = angleDeg * DEG;
      const W0 = Math.abs(r.x2 - r.x1);
      const H0 = Math.abs(r.y1 - r.y2);
      // The stored rect bounds the rotated text box; recover the box size.
      let w = e.type === EntityType.Text ? e.width : W0;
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
        const pts = e.type === EntityType.Text ? e.height : e.geom[5];
        h = pts * PT_TO_INCH * ctx.scale * lines.length;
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
        align: e.type === EntityType.Text ? textAlign(e.textFlags) : -1,
      });
      break;
    }
    case EntityType.SpText: {
      // Text along a spline: draw the guide curve's text at its bounding box for now.
      const lines = [e.text.text];
      out.push({
        kind: 'text',
        lines,
        center: P({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 }),
        width: Math.abs(r.x2 - r.x1) * scaleOf(t),
        height: Math.abs(r.y1 - r.y2) * scaleOf(t),
        angle: Math.atan2(t.b, t.a),
        style,
        fontIndex: e.i1,
        align: 0,
      });
      break;
    }
    case EntityType.Dimension: {
      const d = dimensionGeometry(e.geom);
      const line = { ...style, lineType: LineType.Solid };
      const ext = (seg: [Pt, Pt]) => {
        const dx = seg[1].x - seg[0].x;
        const dy = seg[1].y - seg[0].y;
        if (Math.hypot(dx, dy) > 1e-9) out.push({ kind: 'stroke', pts: seg.map(P), closed: false, style: line });
      };
      ext(d.extA);
      ext(d.extB);
      out.push({ kind: 'stroke', pts: [P(d.dimA), P(d.dimB)], closed: false, style: line });
      if (Math.hypot(d.dimB.x - d.dimA.x, d.dimB.y - d.dimA.y) > 1e-9) {
        out.push({ kind: 'arrow', tip: P(d.dimA), from: P(d.dimB), style: line });
        out.push({ kind: 'arrow', tip: P(d.dimB), from: P(d.dimA), style: line });
      }
      const hPts = e.geom[6] || 10;
      const h = hPts * PT_TO_INCH * ctx.scale * scaleOf(t);
      let a = d.angle + Math.atan2(t.b, t.a);
      // Keep dimension text readable (never upside down).
      if (a > Math.PI / 2 + 1e-6) a -= Math.PI;
      if (a < -Math.PI / 2 - 1e-6) a += Math.PI;
      out.push({
        kind: 'text',
        lines: [e.text.text],
        center: P(d.text),
        width: 0,
        height: h,
        angle: a,
        style,
        fontIndex: 0,
        align: 0,
      });
      break;
    }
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

export function drawingPrimitives(drawing: DcDrawing): Primitive[] {
  const ctx = buildContext(drawing);
  const out: Primitive[] = [];
  drawing.entities.forEach((e, i) => {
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
    }
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}
