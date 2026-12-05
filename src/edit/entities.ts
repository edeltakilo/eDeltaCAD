/**
 * Building new entities the way DeltaCad stores them, and moving, rotating,
 * scaling or mirroring existing ones. Every function returns new objects; the
 * drawing model is never changed in place, so undo can keep old arrays.
 */
import type {
  DcColor,
  DcDrawing,
  DcEntity,
  DcEntityBase,
  DcFont,
  DcPoint,
  DcRect,
  DcTextEntity,
  DcCTextEntity,
  DcSpTextEntity,
  DcSplineEntity,
} from '../format/types';
import { EntityType } from '../format/types';
import { PALETTE_BGR } from '../format/writer';
import {
  bezierPoints,
  buildContext,
  dimensionGeometry,
  entityPrimitives,
  lineEndpoints,
  lineRectAndFlags,
  primitiveBounds,
  type Pt,
} from '../render/geometry';
import { measureTextWidth, type FontInfo } from '../render/renderer';

/** Properties the toolbar gives a new object. */
export interface NewProps {
  /** Palette index 0-15. */
  color: number;
  lineType: number;
  lineWeight: number;
  layer: number;
}

const DEG = Math.PI / 180;

/** Version 7 files store a palette index, version 8 files a COLORREF. */
export function colorFor(d: DcDrawing, index: number): DcColor {
  return d.version >= 800 ? { kind: 'rgb', value: PALETTE_BGR[index & 15] } : { kind: 'index', value: index & 15 };
}

export function rectOf(pts: Pt[]): DcRect {
  let x1 = Infinity;
  let x2 = -Infinity;
  let y1 = -Infinity;
  let y2 = Infinity;
  for (const p of pts) {
    x1 = Math.min(x1, p.x);
    x2 = Math.max(x2, p.x);
    y1 = Math.max(y1, p.y);
    y2 = Math.min(y2, p.y);
  }
  return { x1, y1, x2, y2 };
}

/** The stored "size": the larger side of the rect. */
export function sizeOf(r: DcRect): number {
  return Math.max(Math.abs(r.x2 - r.x1), Math.abs(r.y1 - r.y2));
}

export function base(d: DcDrawing, p: NewProps, rect: DcRect): DcEntityBase {
  return {
    lineType: p.lineType,
    lineWeight: p.lineWeight,
    flags: 0,
    color: colorFor(d, p.color),
    layer: p.layer,
    size: sizeOf(rect),
    rect,
  };
}

/** Point objects store a size of 100000 in every sample file. */
const POINT_SIZE = 100000;

export function makePoint(d: DcDrawing, p: NewProps, at: Pt): DcEntity {
  const rect = { x1: at.x, y1: at.y, x2: at.x, y2: at.y };
  return { ...base(d, p, rect), size: POINT_SIZE, type: EntityType.Point };
}

export function makeLine(d: DcDrawing, p: NewProps, a: Pt, b: Pt): DcEntity {
  const { rect, flags } = lineRectAndFlags(a, b);
  return { ...base(d, p, rect), flags, type: EntityType.Line };
}

export function makeBox(d: DcDrawing, p: NewProps, a: Pt, b: Pt): DcEntity {
  return { ...base(d, p, rectOf([a, b])), type: EntityType.Box };
}

/** Circles and unrotated ellipses are stored as their bounding box. */
export function makeEllipseInBox(d: DcDrawing, p: NewProps, a: Pt, b: Pt): DcEntity {
  return { ...base(d, p, rectOf([a, b])), type: EntityType.Ellipse };
}

export function makeCircle(d: DcDrawing, p: NewProps, c: Pt, r: number): DcEntity {
  return makeEllipseInBox(d, p, { x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r });
}

export function makeRotatedEllipse(d: DcDrawing, p: NewProps, c: Pt, rx: number, ry: number, angleDeg: number): DcEntity {
  const cs = Math.cos(angleDeg * DEG);
  const sn = Math.sin(angleDeg * DEG);
  // Half extents of a rotated ellipse's bounding box.
  const hw = Math.hypot(rx * cs, ry * sn);
  const hh = Math.hypot(rx * sn, ry * cs);
  const rect = { x1: c.x - hw, y1: c.y + hh, x2: c.x + hw, y2: c.y - hh };
  return { ...base(d, p, rect), type: EntityType.RotatedEllipse, radiusX: rx, radiusY: ry, i: 0, cos: cs, sin: sn };
}

/** Counter-clockwise circular arc from angle a0 to a1 (degrees). */
export function makeArc(d: DcDrawing, p: NewProps, c: Pt, r: number, a0: number, a1: number): DcEntity {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += 360;
  while (sweep > 360) sweep -= 360;
  const at = (a: number) => ({ x: c.x + r * Math.cos(a * DEG), y: c.y + r * Math.sin(a * DEG) });
  const start = at(a0);
  const end = at(a0 + sweep);
  const e: DcEntity = {
    ...base(d, p, { x1: 0, y1: 0, x2: 0, y2: 0 }),
    type: EntityType.Arc,
    center: { ...c },
    start,
    end,
    rx: r,
    ry: r,
    i: 0,
    angle: sweep,
  };
  return withBounds(d, e);
}

export function makeShape(d: DcDrawing, p: NewProps, pts: Pt[]): DcEntity {
  return { ...base(d, p, rectOf(pts)), type: EntityType.Shape, points: pts.map((q) => ({ ...q })) };
}

/**
 * A smooth curve through the given points, stored as DeltaCad stores splines:
 * a chain of cubic Bezier segments (3n + 1 points), here from Catmull-Rom tangents.
 */
export function makeSpline(d: DcDrawing, p: NewProps, through: Pt[], closed = false): DcEntity {
  const pts = closed ? [...through, through[0]] : through;
  const n = pts.length;
  const get = (i: number) => {
    if (closed) return pts[(((i % (n - 1)) + (n - 1)) % (n - 1))];
    return pts[Math.max(0, Math.min(n - 1, i))];
  };
  const out: Pt[] = [{ ...pts[0] }];
  for (let i = 0; i + 1 < n; i++) {
    const p0 = get(i - 1);
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = get(i + 2);
    out.push(
      { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      { ...p2 },
    );
  }
  const e: DcEntity = { ...base(d, p, rectOf(out)), type: EntityType.Spline, points: out };
  return { ...e, rect: rectOf(bezierPoints(out)), size: sizeOf(rectOf(bezierPoints(out))) };
}

/** Text vertical anchor bits seen in files: 16 puts the insertion point on the baseline. */
export const TEXT_BASELINE = 16;
/** Share of a text cell below the baseline (Arial's descent). */
const DESCENT = 0.21;

export interface NewText {
  text: string;
  /** Height in points. */
  height: number;
  /** Degrees, counter-clockwise. */
  angle: number;
  font: FontInfo;
  /** Insertion point and justification bits, as stored (default: left end of the baseline). */
  flags?: number;
  /** Multi-line text: the width to the right margin; the text is wrapped to it. */
  wrap?: number;
  charSpacing?: number;
  lineSpacing?: number;
}

/** Break text into lines no wider than `width`, at spaces where possible (explicit line breaks kept). */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(' ');
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && measure(next) > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Find or add a font table entry for a face and style. Returns the index and the new font list. */
export function fontIndexFor(fonts: DcFont[], f: FontInfo): { index: number; fonts: DcFont[] } {
  const weight = f.bold ? 700 : 400;
  const italic = f.italic ? 1 : 0;
  const i = fonts.findIndex(
    (x) => x.face.text.toLowerCase() === f.face.toLowerCase() && (x.logfont[4] >= 600) === f.bold && !!x.logfont[5] === f.italic,
  );
  if (i >= 0) return { index: i, fonts };
  // The other LOGFONT-like numbers are copied from a font of the same face when there is one.
  const like = fonts.find((x) => x.face.text.toLowerCase() === f.face.toLowerCase());
  const metrics = like?.logfont ?? (/times/i.test(f.face) ? [2048, 1252, -399, 277] : [2048, 1334, -386, 275]);
  const logfont = [metrics[0], metrics[1], metrics[2], metrics[3], weight, italic, f.bold ? 192 : 134, 1];
  const font: DcFont = { logfont, face: { text: f.face, raw: f.face } };
  return { index: fonts.length, fonts: [...fonts, font] };
}

/** Text (single or multi-line). The flags place the insertion point on the text box. */
export function makeText(d: DcDrawing, p: NewProps, at: Pt, t: NewText, fontIndex: number): DcTextEntity {
  const cell = (t.height / 72) * (d.header.scale || 1);
  const measure = (l: string) => measureTextWidth(l, t.font, cell);
  const lines = t.wrap && t.wrap > 0 ? wrapText(t.text, t.wrap, measure) : t.text.split(/\r?\n/);
  const width = t.wrap && t.wrap > 0 ? t.wrap : Math.max(...lines.map(measure));
  const flags = t.flags ?? TEXT_BASELINE;
  const e: DcTextEntity = {
    ...base(d, p, { x1: 0, y1: 0, x2: 0, y2: 0 }),
    lineType: 0,
    lineWeight: 0,
    type: EntityType.Text,
    i1: fontIndex,
    width,
    i2: lines.length,
    x: at.x,
    y: at.y,
    charSpacing: t.charSpacing ?? 0,
    lineSpacing: t.lineSpacing ?? 0,
    angle: t.angle,
    height: t.height,
    textFlags: flags,
    text: { text: lines.join('\r\n'), raw: lines.join('\r\n') + '\0' },
  };
  // Box in text space, relative to the insertion point.
  const h = cell * lines.length;
  const hPos = flags & 6;
  const left = hPos === 2 ? -width / 2 : hPos === 4 ? -width : 0;
  const v = (flags >> 3) & 3;
  const bottom = v === 0 ? -h : v === 1 ? -h / 2 : v === 2 ? -cell * DESCENT - cell * (lines.length - 1) : 0;
  const c = textBoxCorners(at, width, h, bottom, t.angle, left);
  const rect = rectOf(c);
  return { ...e, rect, size: sizeOf(rect) };
}

/** Curved text: the insertion point sits on a circle of the given radius (negative curves the other way). */
export function makeCText(d: DcDrawing, p: NewProps, at: Pt, radius: number, t: NewText, fontIndex: number): DcCTextEntity {
  const e: DcCTextEntity = {
    ...base(d, p, { x1: at.x, y1: at.y, x2: at.x, y2: at.y }),
    lineType: 0,
    lineWeight: 0,
    type: EntityType.CText,
    i1: fontIndex,
    geom: [at.x, at.y, t.charSpacing ?? 0, radius, t.angle, t.height],
    i3: t.flags ?? TEXT_BASELINE,
    text: { text: t.text, raw: t.text + '\0' },
  };
  return withBounds(d, e);
}

/** Spline text along a smooth curve through the given points (stored like a spline). */
export function makeSpText(d: DcDrawing, p: NewProps, through: Pt[], t: NewText, fontIndex: number): DcSpTextEntity {
  const spline = makeSpline(d, p, through) as DcSplineEntity;
  return spTextOn(d, p, spline.points, t, fontIndex);
}

/** Spline text on an existing chain of Bezier points. */
export function spTextOn(d: DcDrawing, p: NewProps, points: Pt[], t: NewText, fontIndex: number): DcSpTextEntity {
  const e: DcSpTextEntity = {
    ...base(d, p, rectOf(points)),
    lineType: 0,
    lineWeight: 0,
    type: EntityType.SpText,
    i1: fontIndex,
    geom: [t.charSpacing ?? 0, t.height],
    i2: t.flags ?? TEXT_BASELINE,
    points: points.map((q) => ({ ...q })),
    text: { text: t.text, raw: t.text + '\0' },
  };
  return withBounds(d, e);
}

function textBoxCorners(at: Pt, w: number, h: number, bottom: number, angleDeg: number, left = 0): Pt[] {
  const cs = Math.cos(angleDeg * DEG);
  const sn = Math.sin(angleDeg * DEG);
  return [
    [left, bottom],
    [left + w, bottom],
    [left + w, bottom + h],
    [left, bottom + h],
  ].map(([u, v]) => ({ x: at.x + u * cs - v * sn, y: at.y + u * sn + v * cs }));
}

// ---- Object points (for snapping) ----

/** Points DeltaCad snaps to: ends, centres, vertices and point objects. */
export function objectPoints(e: DcEntity, d: DcDrawing, out: Pt[] = [], depth = 0): Pt[] {
  const r = e.rect;
  switch (e.type) {
    case EntityType.Point:
      out.push({ x: r.x1, y: r.y1 });
      break;
    case EntityType.Line:
      out.push(...lineEndpoints(e));
      break;
    case EntityType.Box:
      out.push({ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }, { x: r.x1, y: r.y2 });
      break;
    case EntityType.Ellipse:
    case EntityType.RotatedEllipse:
      out.push({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 });
      break;
    case EntityType.Arc:
    case EntityType.RotatedArc:
      out.push({ ...e.start }, { ...e.end }, { ...e.center });
      break;
    case EntityType.Shape:
      out.push(...e.points);
      break;
    case EntityType.Spline:
      for (let i = 0; i < e.points.length; i += 3) out.push(e.points[i]);
      break;
    case EntityType.Dimension: {
      out.push({ x: e.geom[0], y: e.geom[1] }, { x: e.geom[2], y: e.geom[3] });
      break;
    }
    case EntityType.Insert: {
      // Only point objects inside a group are snap points.
      const g = d.groups.find((x) => x.id === e.group);
      if (!g || depth > 8) break;
      const a = e.angle * DEG;
      const s = e.scale;
      for (const child of g.entities) {
        if (child.type !== EntityType.Point && child.type !== EntityType.Insert) continue;
        for (const q of objectPoints(child, d, [], depth + 1)) {
          out.push({
            x: e.x + s * (q.x * Math.cos(a) - q.y * Math.sin(a)),
            y: e.y + s * (q.x * Math.sin(a) + q.y * Math.cos(a)),
          });
        }
      }
      break;
    }
  }
  return out;
}

/** Centre of a circle, arc or ellipse, or null. */
export function centerOf(e: DcEntity): Pt | null {
  const r = e.rect;
  switch (e.type) {
    case EntityType.Ellipse:
    case EntityType.RotatedEllipse:
      return { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
    case EntityType.Arc:
    case EntityType.RotatedArc:
      return { ...e.center };
    default:
      return null;
  }
}

/** Midpoint of a line, or of the shape side nearest p. */
export function midpointNear(e: DcEntity, p: Pt): Pt | null {
  const segs: [Pt, Pt][] = [];
  if (e.type === EntityType.Line) segs.push(lineEndpoints(e));
  else if (e.type === EntityType.Shape) {
    const n = e.points.length;
    for (let i = 0; i < n; i++) segs.push([e.points[i], e.points[(i + 1) % n]]);
  } else if (e.type === EntityType.Box) {
    const r = e.rect;
    const c = [
      { x: r.x1, y: r.y1 },
      { x: r.x2, y: r.y1 },
      { x: r.x2, y: r.y2 },
      { x: r.x1, y: r.y2 },
    ];
    for (let i = 0; i < 4; i++) segs.push([c[i], c[(i + 1) % 4]]);
  } else return null;
  let best: Pt | null = null;
  let bestD = Infinity;
  for (const [a, b] of segs) {
    const dist = segmentDistance(p, a, b);
    if (dist < bestD) {
      bestD = dist;
      best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return best;
}

export function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// ---- Transforms ----

/**
 * A similarity transform: rotate by `angle` degrees and scale by `scale` about
 * the origin, optionally mirrored across the x axis first, then shift by (dx, dy).
 */
export interface Similarity {
  angle: number;
  scale: number;
  mirror: boolean;
  dx: number;
  dy: number;
}

export const translation = (dx: number, dy: number): Similarity => ({ angle: 0, scale: 1, mirror: false, dx, dy });

/** Rotate by `angle` degrees about c. */
export function rotationAbout(c: Pt, angle: number): Similarity {
  const p = applySim({ angle, scale: 1, mirror: false, dx: 0, dy: 0 }, c);
  return { angle, scale: 1, mirror: false, dx: c.x - p.x, dy: c.y - p.y };
}

/** Scale by s about c. */
export function scaleAbout(c: Pt, s: number): Similarity {
  return { angle: 0, scale: s, mirror: false, dx: c.x - s * c.x, dy: c.y - s * c.y };
}

/** Mirror across the line through a and b. */
export function mirrorAcross(a: Pt, b: Pt): Similarity {
  // Reflection across a line at angle t through a = rotate(2t) after mirroring across the x axis.
  const t = Math.atan2(b.y - a.y, b.x - a.x) / DEG;
  const m: Similarity = { angle: 2 * t, scale: 1, mirror: true, dx: 0, dy: 0 };
  const q = applySim(m, a);
  return { ...m, dx: a.x - q.x, dy: a.y - q.y };
}

export function applySim(m: Similarity, p: Pt): Pt {
  const y = m.mirror ? -p.y : p.y;
  const cs = Math.cos(m.angle * DEG) * m.scale;
  const sn = Math.sin(m.angle * DEG) * m.scale;
  return { x: p.x * cs - y * sn + m.dx, y: p.x * sn + y * cs + m.dy };
}

/** Angle (degrees) of a direction after the transform. */
function mapAngle(m: Similarity, deg: number): number {
  return (m.mirror ? -deg : deg) + m.angle;
}

const isRightAngle = (deg: number) => Math.abs(((deg % 90) + 90) % 90) < 1e-9 || Math.abs((((deg % 90) + 90) % 90) - 90) < 1e-9;

/** Recompute rect and size from the entity's drawn shape. */
export function withBounds<T extends DcEntity>(d: DcDrawing, e: T): T {
  const b = primitiveBounds(entityPrimitives(e, buildContext(d)));
  if (!b) return e;
  const rect = { x1: b.minX, y1: b.maxY, x2: b.maxX, y2: b.minY };
  return { ...e, rect, size: e.type === EntityType.Point ? e.size : sizeOf(rect) };
}

/** Move, rotate, scale or mirror an entity. */
export function transformEntity(d: DcDrawing, e: DcEntity, m: Similarity, mirrorText = true): DcEntity {
  if (m.angle === 0 && m.scale === 1 && !m.mirror) return translateEntity(e, m.dx, m.dy);
  const P = (p: DcPoint) => applySim(m, p);
  const r = e.rect;
  const corners = [
    { x: r.x1, y: r.y1 },
    { x: r.x2, y: r.y1 },
    { x: r.x2, y: r.y2 },
    { x: r.x1, y: r.y2 },
  ];
  const fromRect = (rect: DcRect) => ({ ...e, rect, rectRaw: undefined, size: e.type === EntityType.Point ? e.size : sizeOf(rect) });
  switch (e.type) {
    case EntityType.Point:
      return fromRect(rectOf([P(corners[0])]));
    case EntityType.Line: {
      const [a, b] = lineEndpoints(e);
      const { rect, flags } = lineRectAndFlags(P(a), P(b), e.flags);
      return { ...fromRect(rect), flags };
    }
    case EntityType.Box:
    case EntityType.Picture: {
      const pts = corners.map(P);
      if (e.type === EntityType.Picture || isRightAngle(m.angle)) return fromRect(rectOf(pts));
      // A turned rectangle is no longer a box: store it as a four-sided shape.
      return withBounds(d, { ...fromRect(rectOf(pts)), type: EntityType.Shape, points: pts });
    }
    case EntityType.Ellipse: {
      const c = P({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 });
      const rx = (Math.abs(r.x2 - r.x1) / 2) * m.scale;
      const ry = (Math.abs(r.y1 - r.y2) / 2) * m.scale;
      if (Math.abs(rx - ry) < 1e-9 || isRightAngle(m.angle)) {
        const turned = Math.abs(Math.sin(m.angle * DEG)) > 0.5;
        const [hx, hy] = turned ? [ry, rx] : [rx, ry];
        return fromRect({ x1: c.x - hx, y1: c.y + hy, x2: c.x + hx, y2: c.y - hy });
      }
      const re = makeRotatedEllipse(d, { color: 0, lineType: 0, lineWeight: 0, layer: 0 }, c, rx, ry, mapAngle(m, 0));
      return { ...e, ...re, color: e.color, lineType: e.lineType, lineWeight: e.lineWeight, layer: e.layer, flags: e.flags } as DcEntity;
    }
    case EntityType.RotatedEllipse: {
      const c = P({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 });
      const a = mapAngle(m, Math.atan2(e.sin, e.cos) / DEG);
      const re = makeRotatedEllipse(d, { color: 0, lineType: 0, lineWeight: 0, layer: 0 }, c, e.radiusX * m.scale, e.radiusY * m.scale, a);
      if (re.type !== EntityType.RotatedEllipse) return e;
      return { ...e, rect: re.rect, rectRaw: undefined, size: re.size, radiusX: re.radiusX, radiusY: re.radiusY, cos: re.cos, sin: re.sin };
    }
    case EntityType.Arc:
    case EntityType.RotatedArc: {
      // Mirroring reverses direction; swap the ends so the arc still runs counter-clockwise.
      const [s, t] = m.mirror ? [e.end, e.start] : [e.start, e.end];
      const moved = { ...e, center: P(e.center), start: P(s), end: P(t), rx: e.rx * m.scale, ry: e.ry * m.scale, rectRaw: undefined };
      if (e.type === EntityType.RotatedArc) {
        const a = mapAngle(m, Math.atan2(e.sin, e.cos) / DEG) * DEG;
        return withBounds(d, { ...moved, type: EntityType.RotatedArc, cos: Math.cos(a), sin: Math.sin(a) } as DcEntity);
      }
      if (Math.abs(e.rx - e.ry) > 1e-9 && m.angle % 360 !== 0) {
        const a = mapAngle(m, 0) * DEG;
        return withBounds(d, { ...moved, type: EntityType.RotatedArc, cos: Math.cos(a), sin: Math.sin(a) } as DcEntity);
      }
      return withBounds(d, moved as DcEntity);
    }
    case EntityType.Shape:
    case EntityType.Spline:
      return withBounds(d, { ...e, rectRaw: undefined, points: e.points.map(P) });
    case EntityType.SpText:
      return withBounds(d, { ...e, rectRaw: undefined, points: e.points.map(P), geom: [e.geom[0] * m.scale, e.geom[1] * m.scale] });
    case EntityType.Text: {
      const at = P({ x: e.x, y: e.y });
      const c = P({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 });
      // With "mirror text" off only the position is mirrored and the text keeps reading the same way.
      const newAngle = m.mirror && !mirrorText ? e.angle : mapAngle(m, e.angle);
      // The rect bounds the turned text box: rebuild it about the moved centre.
      const W0 = Math.abs(r.x2 - r.x1);
      const H0 = Math.abs(r.y1 - r.y2);
      const { w, h } = textBoxSize(W0, H0, e.width, e.angle);
      const cs = Math.abs(Math.cos(newAngle * DEG));
      const sn = Math.abs(Math.sin(newAngle * DEG));
      const hw = ((w * cs + h * sn) * m.scale) / 2;
      const hh = ((w * sn + h * cs) * m.scale) / 2;
      const rect = { x1: c.x - hw, y1: c.y + hh, x2: c.x + hw, y2: c.y - hh };
      return {
        ...e,
        x: at.x,
        y: at.y,
        angle: normDeg(newAngle),
        height: e.height * m.scale,
        width: e.width * m.scale,
        rect,
        rectRaw: undefined,
        size: sizeOf(rect),
      };
    }
    case EntityType.CText: {
      const g = [...e.geom];
      const c = P({ x: g[0], y: g[1] });
      g[0] = c.x;
      g[1] = c.y;
      g[2] *= m.scale;
      g[3] *= m.scale;
      g[4] = normDeg(mapAngle(m, g[4]));
      g[5] *= m.scale;
      return withBounds(d, { ...e, geom: g, rectRaw: undefined });
    }
    case EntityType.Dimension: {
      const g = [...e.geom];
      const A = P({ x: g[0], y: g[1] });
      const B = P({ x: g[2], y: g[3] });
      const T = P({ x: g[4], y: g[5] });
      [g[0], g[1], g[2], g[3], g[4], g[5]] = [A.x, A.y, B.x, B.y, T.x, T.y];
      if (g.length > 8) {
        g[7] = normDeg(mapAngle(m, g[7]));
        g[8] = normDeg(mapAngle(m, g[8]));
      }
      const dim = dimensionGeometry(g);
      const rect = rectOf([A, B, T, dim.dimA, dim.dimB]);
      return { ...e, geom: g, rect, rectRaw: undefined, size: sizeOf(rect) };
    }
    case EntityType.Insert: {
      const at = P({ x: e.x, y: e.y });
      return withBounds(d, { ...e, x: at.x, y: at.y, scale: e.scale * m.scale, angle: normDeg(mapAngle(m, e.angle)), rectRaw: undefined });
    }
  }
}

/** Shift an entity, keeping every stored value exactly as it was apart from its position. */
export function translateEntity(e: DcEntity, dx: number, dy: number): DcEntity {
  const P = (p: DcPoint) => ({ x: p.x + dx, y: p.y + dy });
  const r = e.rect;
  const rect = { x1: r.x1 + dx, y1: r.y1 + dy, x2: r.x2 + dx, y2: r.y2 + dy };
  const b = { rect, rectRaw: undefined };
  switch (e.type) {
    case EntityType.Arc:
    case EntityType.RotatedArc:
      return { ...e, ...b, center: P(e.center), start: P(e.start), end: P(e.end) };
    case EntityType.Shape:
    case EntityType.Spline:
    case EntityType.SpText:
      return { ...e, ...b, points: e.points.map(P) };
    case EntityType.Text:
    case EntityType.Insert:
      return { ...e, ...b, x: e.x + dx, y: e.y + dy };
    case EntityType.CText: {
      const g = [...e.geom];
      g[0] += dx;
      g[1] += dy;
      return { ...e, ...b, geom: g };
    }
    case EntityType.Dimension: {
      const g = [...e.geom];
      for (const i of [0, 2, 4]) {
        g[i] += dx;
        g[i + 1] += dy;
      }
      return { ...e, ...b, geom: g };
    }
    default:
      return { ...e, ...b };
  }
}

function normDeg(a: number): number {
  let x = a % 360;
  if (x < 0) x += 360;
  return Math.abs(x - 360) < 1e-9 ? 0 : x;
}

/** Undo the rotated bounding box of a text entity: the text box's own width and height. */
export function textBoxSize(W0: number, H0: number, width: number, angleDeg: number): { w: number; h: number } {
  const a = angleDeg * DEG;
  const cs = Math.abs(Math.cos(a));
  const sn = Math.abs(Math.sin(a));
  if (sn < 1e-6) return { w: W0, h: H0 };
  if (cs < 1e-6) return { w: H0, h: W0 };
  const det = cs * cs - sn * sn;
  if (Math.abs(det) > 1e-6) return { w: (W0 * cs - H0 * sn) / det, h: (H0 * cs - W0 * sn) / det };
  return { w: width, h: Math.max(0, (H0 - width * sn) / cs) };
}
