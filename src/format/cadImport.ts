/**
 * Plain CAD objects (from a DXF or DXB file) to a DeltaCad drawing. Blocks
 * become groups where DeltaCad can show the insert (same scale on both axes,
 * not mirrored); other inserts are exploded into their objects.
 */
import { setLayerOn } from '../document';
import {
  fontIndexFor,
  makeArc,
  makeCircle,
  makeEllipseInBox,
  makeLine,
  makePoint,
  makeRotatedEllipse,
  makeShape,
  makeSpline,
  makeText,
  rectOf,
  sizeOf,
  withBounds,
  type NewProps,
} from '../edit/entities';
import { bezierPoints, LineType } from '../render/geometry';
import { DEFAULT_SETTINGS } from '../render/renderer';
import { CAP_PER_CELL, lineTypeFromName, type CadBlock, type CadDrawing, type CadEntity, type CadShape, type Pt } from './cad';
import { arcPts, bulgeArc, flattenPoly } from './dxf';
import { EntityType, type DcColor, type DcDrawing, type DcEntity, type DcGroup, type DcLayer } from './types';

const DEG = Math.PI / 180;

/** 2D affine map: x' = a x + c y + e, y' = b x + d y + f. */
interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const ID: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const ap = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
const av = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y, y: m.b * p.x + m.d * p.y });
const mul = (m: Affine, n: Affine): Affine => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});

function insertMatrix(at: Pt, sx: number, sy: number, angleDeg: number, base: Pt): Affine {
  const cs = Math.cos(angleDeg * DEG);
  const sn = Math.sin(angleDeg * DEG);
  const m = { a: cs * sx, b: sn * sx, c: -sn * sy, d: cs * sy, e: 0, f: 0 };
  const o = av(m, base);
  return { ...m, e: at.x - o.x, f: at.y - o.y };
}

/** Round a scale up to 1, 2 or 5 times a power of ten. */
export function niceScale(s: number): number {
  if (!(s > 0) || !Number.isFinite(s)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(s)));
  for (const k of [1, 2, 5, 10]) if (s <= k * p * (1 + 1e-9)) return k * p;
  return 10 * p;
}

export interface ImportResult {
  drawing: DcDrawing;
  /** Objects that could not be brought across, by kind. */
  skipped: number;
}

/**
 * Build a DeltaCad drawing from CAD objects, starting from `template` (its
 * header settings are kept; its objects, layers and groups are replaced).
 */
export function importCad(cad: CadDrawing, template: DcDrawing): ImportResult {
  const d: DcDrawing = structuredClone(template);
  d.entities = [];
  d.groups = [];
  d.header.views = [];

  // Layers: DXF layer 0 is DeltaCad's "default" layer.
  const layerIndex = new Map<string, number>();
  const layers: DcLayer[] = [];
  let ints = [0, 0, 0, 0, 0, 0, 0, 0];
  const addLayer = (name: string, on = true): number => {
    const key = name.toUpperCase();
    const known = layerIndex.get(key);
    if (known !== undefined) return known;
    if (layers.length >= 256) return 0;
    const i = layers.length;
    layers.push({ flags: i, name: { text: name === '0' ? 'default' : name, raw: name === '0' ? 'default' : name } });
    layerIndex.set(key, i);
    ints = setLayerOn(ints, i, on);
    return i;
  };
  addLayer('0', cad.layers.find((l) => l.name === '0')?.on ?? true);
  for (const l of cad.layers) addLayer(l.name, l.on);
  const layerInfo = new Map(cad.layers.map((l) => [l.name.toUpperCase(), l]));

  const ext = cadExtents(cad);
  // Scale: fit the drawing on about a 10 x 7.5 inch sheet, at a round real-to-paper ratio.
  const perInch = cad.unitsPerInch ?? 1;
  if (cad.scale) d.header.scale = cad.scale;
  else if (ext) d.header.scale = niceScale(Math.max((ext.maxX - ext.minX) / 10, (ext.maxY - ext.minY) / 7.5) / perInch) * perInch;
  if (cad.unitsName && d.version >= 800) {
    d.header.units = { text: cad.unitsName, raw: cad.unitsName };
    d.header.unitScale = cad.unitsPerInch ?? 1;
  }

  const blocks = new Map(cad.blocks.map((b) => [b.name.toUpperCase(), b]));
  const thickness = DEFAULT_SETTINGS.thickness.map((t) => t * 2540);
  let fonts = d.header.fonts;
  let skipped = 0;
  const groupIds = new Map<string, number | null>();
  let nextId = 52;

  interface Ctx {
    m: Affine;
    /** ByBlock colour and line type. */
    color: number;
    lineType: number;
    depth: number;
  }

  const propsOf = (e: CadEntity, ctx: Ctx): { p: NewProps; color: DcColor } => {
    const info = layerInfo.get(e.layer.toUpperCase());
    const rgb = e.color === 'layer' ? info?.color ?? 0 : e.color === 'block' ? ctx.color : e.color;
    let lineType: number;
    if (/^BYLAYER$|^$/i.test(e.lineType)) lineType = lineTypeFromName(info?.lineType ?? '');
    else if (/^BYBLOCK$/i.test(e.lineType)) lineType = ctx.lineType;
    else lineType = lineTypeFromName(e.lineType);
    let lineWeight = 1;
    if (e.lineWeight >= 0) {
      let best = Infinity;
      thickness.forEach((t, i) => {
        const dd = Math.abs(t - e.lineWeight);
        if (dd < best) {
          best = dd;
          lineWeight = i;
        }
      });
    }
    // A wide polyline is a heavy line.
    const width = e.t === 'poly' && e.width && e.width > 0 ? (e.width * Math.hypot(ctx.m.a, ctx.m.b)) / (d.header.scale || 1) : 0;
    if (width) {
      let best = Infinity;
      DEFAULT_SETTINGS.thickness.forEach((t, i) => {
        if (Math.abs(t - width) < best) {
          best = Math.abs(t - width);
          lineWeight = i;
        }
      });
    }
    const p: NewProps = { color: 0, lineType, lineWeight, layer: addLayer(e.layer) };
    const color: DcColor =
      d.version >= 800 ? { kind: 'rgb', value: ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff) } : { kind: 'index', value: nearestPalette(rgb) };
    return { p, color };
  };

  /** A block as a group, or null when it holds nothing DeltaCad can draw. */
  const groupFor = (b: CadBlock): number | null => {
    const key = b.name.toUpperCase();
    if (groupIds.has(key)) return groupIds.get(key)!;
    groupIds.set(key, null); // guards against a block that inserts itself
    const local: Affine = { ...ID, e: -b.base.x, f: -b.base.y };
    const ents: DcEntity[] = [];
    for (const e of b.entities) convert(e, { m: local, color: 0, lineType: 0, depth: 1 }, ents, true);
    if (!ents.length) return null;
    const id = nextId++;
    const name = b.name.startsWith('*') ? `BLOCK${id}` : b.name.slice(0, 31);
    const g: DcGroup = { id, name: { text: name, raw: name }, entities: ents };
    d.groups.push(g);
    groupIds.set(key, id);
    return id;
  };

  const convert = (e: CadEntity, ctx: Ctx, out: DcEntity[], inGroup = false): void => {
    // Definition points never print.
    if (ctx.depth > 16 || e.layer.toUpperCase() === 'DEFPOINTS') return;
    const { p, color } = propsOf(e, ctx);
    const put = (x: DcEntity | null) => {
      if (x) out.push({ ...x, color } as DcEntity);
    };
    if (e.t === 'insert') {
      const b = blocks.get(e.block.toUpperCase());
      if (!b) {
        skipped++;
        return;
      }
      const m = mul(ctx.m, insertMatrix(e.at, e.sx, e.sy, e.angle, b.base));
      const det = m.a * m.d - m.b * m.c;
      const sx = Math.hypot(m.a, m.b);
      const sy = Math.hypot(m.c, m.d);
      const uniform = det > 0 && Math.abs(sx - sy) < 1e-9 * Math.max(1, sx) && Math.abs(m.a * m.c + m.b * m.d) < 1e-9 * sx * sy;
      const anonymous = b.name.startsWith('*');
      const rgb = e.color === 'layer' ? layerInfo.get(e.layer.toUpperCase())?.color ?? 0 : e.color === 'block' ? ctx.color : e.color;
      // ByBlock colours inside need explosion, as a group cannot pass its colour down.
      const byBlock = b.entities.some((x) => x.color === 'block');
      if (uniform && !anonymous && !byBlock && !inGroup) {
        const id = groupFor(b);
        if (id === null) return;
        const insert = withBounds(
          { ...d, groups: d.groups },
          {
            ...baseProps(p),
            type: EntityType.Insert,
            group: id,
            x: m.e,
            y: m.f,
            scale: sx,
            angle: Math.atan2(m.b, m.a) / DEG,
            i: 0,
          } as DcEntity,
        );
        out.push({ ...insert, color } as DcEntity);
        return;
      }
      const inner: Ctx = { m, color: rgb, lineType: p.lineType, depth: ctx.depth + 1 };
      for (const x of b.entities) convert(x, inner, out, inGroup);
      return;
    }
    const shapes = transformShape(e, ctx.m);
    for (const s of shapes) {
      const made = makeShapeEntity(s, p);
      if (made.length === 0) skipped++;
      for (const x of made) put(x);
    }
  };

  const baseProps = (p: NewProps) => ({
    lineType: 0,
    lineWeight: 0,
    flags: 0,
    color: { kind: 'index', value: 0 } as DcColor,
    layer: p.layer,
    size: 0,
    rect: { x1: 0, y1: 0, x2: 0, y2: 0 },
  });

  const makeShapeEntity = (s: CadShape, p: NewProps): DcEntity[] => {
    switch (s.t) {
      case 'line':
        return [makeLine(d, p, s.a, s.b)];
      case 'point':
        return [makePoint(d, p, s.p)];
      case 'circle':
        return s.r > 0 ? [makeCircle(d, p, s.c, s.r)] : [];
      case 'arc':
        return s.r > 0 ? [makeArc(d, p, s.c, s.r, s.a0, s.a1)] : [];
      case 'ellipse':
        return [ellipseEntity(s, p)];
      case 'poly': {
        const pts = s.pts;
        const bulges = pts.some((q, i) => q.bulge && (s.closed || i < pts.length - 1));
        if (s.closed && pts.length >= 3) return [makeShape(d, p, bulges ? flattenPoly(pts, true) : pts)];
        // Open polylines become their lines and arcs, as DeltaCad has no open polyline.
        const out: DcEntity[] = [];
        const n = s.closed ? pts.length : pts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-12) continue;
          if (a.bulge && Math.abs(a.bulge) > 1e-9) {
            const arc = bulgeArc(a, b, a.bulge);
            out.push(makeArc(d, p, arc.c, arc.r, arc.a0 / DEG, arc.a1 / DEG));
          } else out.push(makeLine(d, p, a, b));
        }
        return out;
      }
      case 'spline': {
        if (s.bezier && s.bezier.length >= 4) {
          const pts = s.bezier.map((q) => ({ ...q }));
          const r = rectOf(bezierPoints(pts));
          return [{ ...withRect(p, r), type: EntityType.Spline, points: pts } as DcEntity];
        }
        if (s.through && s.through.length >= 2) return [makeSpline(d, p, s.through, !!s.closed)];
        return [];
      }
      case 'solid':
        return [makeShape(d, { ...p, lineType: LineType.Filled }, s.pts)];
      case 'hatch': {
        const loop = joinLoops(s.loops);
        return loop.length >= 3 ? [makeShape(d, { ...p, lineType: s.solid ? LineType.Filled : LineType.Hatch }, loop)] : [];
      }
      case 'text': {
        const r = fontIndexFor(fonts, { face: s.font || 'Arial', bold: !!s.bold, italic: !!s.italic });
        fonts = r.fonts;
        d.header.fonts = fonts;
        const cell = s.height / CAP_PER_CELL;
        const heightPts = (cell / (d.header.scale || 1)) * 72;
        const flags = [0, 2, 4][s.h] | [16, 24, 8, 0][s.v];
        const t = makeText(d, { ...p, lineType: 0 }, s.at, { text: s.text, height: heightPts, angle: s.angle, font: { face: s.font || 'Arial', bold: !!s.bold, italic: !!s.italic }, flags, wrap: s.wrap && s.wrap > 0 ? s.wrap : undefined }, r.index);
        return [t];
      }
      case 'insert':
        return [];
    }
  };

  const ellipseEntity = (s: Extract<CadShape, { t: 'ellipse' }>, p: NewProps): DcEntity => {
    const full = Math.abs(s.t1 - s.t0) >= 2 * Math.PI - 1e-9;
    const rot = ((s.rot % 180) + 180) % 180;
    if (full) {
      if (rot < 1e-9 || Math.abs(rot - 180) < 1e-9) return makeEllipseInBox(d, p, { x: s.c.x - s.rx, y: s.c.y - s.ry }, { x: s.c.x + s.rx, y: s.c.y + s.ry });
      if (Math.abs(rot - 90) < 1e-9) return makeEllipseInBox(d, p, { x: s.c.x - s.ry, y: s.c.y - s.rx }, { x: s.c.x + s.ry, y: s.c.y + s.rx });
      return makeRotatedEllipse(d, p, s.c, s.rx, s.ry, s.rot);
    }
    const cs = Math.cos(s.rot * DEG);
    const sn = Math.sin(s.rot * DEG);
    let t1 = s.t1;
    while (t1 <= s.t0) t1 += 2 * Math.PI;
    const at = (t: number) => ({ x: s.c.x + s.rx * Math.cos(t) * cs - s.ry * Math.sin(t) * sn, y: s.c.y + s.rx * Math.cos(t) * sn + s.ry * Math.sin(t) * cs });
    const e = {
      ...baseProps(p),
      lineType: p.lineType,
      lineWeight: p.lineWeight,
      type: EntityType.RotatedArc,
      center: { ...s.c },
      start: at(s.t0),
      end: at(t1),
      rx: s.rx,
      ry: s.ry,
      i: 0,
      cos: cs,
      sin: sn,
      angle: (t1 - s.t0) / DEG,
    } as DcEntity;
    return withBounds(d, e);
  };

  for (const e of cad.entities) convert(e, { m: ID, color: 0, lineType: 0, depth: 0 }, d.entities);
  d.header.layers = layers;
  d.header.ints8 = ints;
  d.header.currentLayer = 0;
  d.header.current = 0;
  d.header.fonts = fonts;
  return { drawing: d, skipped };
}

function withRect(p: NewProps, r: ReturnType<typeof rectOf>) {
  return {
    lineType: p.lineType,
    lineWeight: p.lineWeight,
    flags: 0,
    color: { kind: 'index', value: 0 } as DcColor,
    layer: p.layer,
    size: sizeOf(r),
    rect: r,
  };
}

const PALETTE_RGB = [
  0x000000, 0xff0000, 0x00ff00, 0xffff00, 0x0000ff, 0xff00ff, 0x800000, 0x808080, 0xc0c0c0, 0x00ffff, 0x008000, 0x808000, 0x000080, 0x800080, 0x008080, 0xffffff,
];

function nearestPalette(rgb: number): number {
  let best = 0;
  let bestD = Infinity;
  PALETTE_RGB.forEach((c, i) => {
    const dd = ((c >> 16) - (rgb >> 16)) ** 2 + (((c >> 8) & 255) - ((rgb >> 8) & 255)) ** 2 + ((c & 255) - (rgb & 255)) ** 2;
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
  });
  return best;
}

/** Apply an affine map to a shape. Circles and arcs stay circular under similarities, else become ellipses. */
export function transformShape(s: CadEntity, m: Affine): CadShape[] {
  if (m === ID) return [s];
  const det = m.a * m.d - m.b * m.c;
  const sx = Math.hypot(m.a, m.b);
  const tol = 1e-9 * Math.max(1, sx);
  const similar = Math.abs(sx - Math.hypot(m.c, m.d)) < tol && Math.abs(m.a * m.c + m.b * m.d) < tol * sx;
  const mirror = det < 0;
  const rotDeg = Math.atan2(m.b, m.a) / DEG;
  switch (s.t) {
    case 'line':
      return [{ t: 'line', a: ap(m, s.a), b: ap(m, s.b) }];
    case 'point':
      return [{ t: 'point', p: ap(m, s.p) }];
    case 'circle':
      return similar ? [{ t: 'circle', c: ap(m, s.c), r: s.r * sx }] : [ellipseThrough(m, s.c, s.r, s.r, 0, 0, 2 * Math.PI)];
    case 'arc': {
      if (similar) {
        if (mirror) return [mirroredArc(m, s)];
        return [{ t: 'arc', c: ap(m, s.c), r: s.r * sx, a0: s.a0 + rotDeg, a1: s.a1 + rotDeg }];
      }
      let a1 = s.a1;
      while (a1 <= s.a0) a1 += 360;
      return [ellipseThrough(m, s.c, s.r, s.r, 0, s.a0 * DEG, a1 * DEG)];
    }
    case 'ellipse':
      return [ellipseThrough(m, s.c, s.rx, s.ry, s.rot * DEG, s.t0, s.t1)];
    case 'poly': {
      if (similar && !mirror) return [{ t: 'poly', closed: s.closed, pts: s.pts.map((q) => ({ ...ap(m, q), bulge: q.bulge })) }];
      if (similar) return [{ t: 'poly', closed: s.closed, pts: s.pts.map((q) => ({ ...ap(m, q), bulge: q.bulge ? -q.bulge : undefined })) }];
      return [{ t: 'poly', closed: s.closed, pts: flattenPoly(s.pts, s.closed).map((q) => ap(m, q)) }];
    }
    case 'spline':
      return [{ t: 'spline', bezier: s.bezier?.map((q) => ap(m, q)), through: s.through?.map((q) => ap(m, q)), closed: s.closed }];
    case 'solid':
      return [{ t: 'solid', pts: s.pts.map((q) => ap(m, q)) }];
    case 'hatch':
      return [{ t: 'hatch', solid: s.solid, loops: s.loops.map((l) => l.map((q) => ap(m, q))) }];
    case 'text': {
      const dir = av(m, { x: Math.cos(s.angle * DEG), y: Math.sin(s.angle * DEG) });
      const up = av(m, { x: -Math.sin(s.angle * DEG), y: Math.cos(s.angle * DEG) });
      return [{ ...s, at: ap(m, s.at), angle: Math.atan2(dir.y, dir.x) / DEG, height: s.height * Math.hypot(up.x, up.y), wrap: s.wrap ? s.wrap * Math.hypot(dir.x, dir.y) : s.wrap }];
    }
    case 'insert':
      return [];
  }
}

/** A mirrored circular arc: map its end points and keep it counter-clockwise. */
function mirroredArc(m: Affine, s: Extract<CadShape, { t: 'arc' }>): CadShape {
  const c = ap(m, s.c);
  const P = (deg: number) => ap(m, { x: s.c.x + s.r * Math.cos(deg * DEG), y: s.c.y + s.r * Math.sin(deg * DEG) });
  const p0 = P(s.a0);
  const p1 = P(s.a1);
  // Mirroring reverses direction: the old end is the new start.
  return { t: 'arc', c, r: Math.hypot(p0.x - c.x, p0.y - c.y), a0: Math.atan2(p1.y - c.y, p1.x - c.x) / DEG, a1: Math.atan2(p0.y - c.y, p0.x - c.x) / DEG };
}

/** The image of an elliptical arc under an affine map, as an ellipse with principal axes. */
function ellipseThrough(m: Affine, c: Pt, rx: number, ry: number, rot: number, t0: number, t1: number): CadShape {
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  const u = av(m, { x: rx * cs, y: rx * sn });
  const v = av(m, { x: -ry * sn, y: ry * cs });
  // Point(t) = c + u cos t + v sin t; principal axes at t = s and s + 90 degrees.
  const s = 0.5 * Math.atan2(2 * (u.x * v.x + u.y * v.y), u.x * u.x + u.y * u.y - v.x * v.x - v.y * v.y);
  const A = { x: u.x * Math.cos(s) + v.x * Math.sin(s), y: u.y * Math.cos(s) + v.y * Math.sin(s) };
  let B = { x: -u.x * Math.sin(s) + v.x * Math.cos(s), y: -u.y * Math.sin(s) + v.y * Math.cos(s) };
  let n0 = t0 - s;
  let n1 = t1 - s;
  if (A.x * B.y - A.y * B.x < 0) {
    // Mirrored: flip the minor axis and run the parameter the other way.
    B = { x: -B.x, y: -B.y };
    [n0, n1] = [-n1, -n0];
  }
  return { t: 'ellipse', c: ap(m, c), rx: Math.hypot(A.x, A.y), ry: Math.hypot(B.x, B.y), rot: Math.atan2(A.y, A.x) / DEG, t0: n0, t1: n1 };
}

/** Join a hatch's loops into one outline, cutting a thin channel to each hole. */
export function joinLoops(loops: Pt[][]): Pt[] {
  if (loops.length === 1) return loops[0];
  const area = (l: Pt[]) => l.reduce((s, p, i) => s + p.x * l[(i + 1) % l.length].y - l[(i + 1) % l.length].x * p.y, 0) / 2;
  const sorted = [...loops].sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  let outer = area(sorted[0]) < 0 ? [...sorted[0]].reverse() : [...sorted[0]];
  for (const hole0 of sorted.slice(1)) {
    const hole = area(hole0) > 0 ? [...hole0].reverse() : [...hole0];
    let bi = 0;
    let bj = 0;
    let bd = Infinity;
    for (let i = 0; i < hole.length; i++)
      for (let j = 0; j < outer.length; j++) {
        const dd = (hole[i].x - outer[j].x) ** 2 + (hole[i].y - outer[j].y) ** 2;
        if (dd < bd) {
          bd = dd;
          bi = i;
          bj = j;
        }
      }
    const ring = [...hole.slice(bi), ...hole.slice(0, bi), hole[bi]];
    outer = [...outer.slice(0, bj + 1), ...ring, outer[bj], ...outer.slice(bj + 1)];
  }
  return outer;
}

function cadExtents(cad: CadDrawing): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (p: Pt) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  };
  const blocks = new Map(cad.blocks.map((b) => [b.name.toUpperCase(), b]));
  const walk = (es: CadEntity[], m: Affine, depth: number) => {
    for (const e of es) {
      if (e.t === 'insert') {
        const b = blocks.get(e.block.toUpperCase());
        if (b && depth < 8) walk(b.entities, mul(m, insertMatrix(e.at, e.sx, e.sy, e.angle, b.base)), depth + 1);
        continue;
      }
      for (const s of transformShape(e, m)) {
        if (s.t === 'line') [s.a, s.b].forEach(add);
        else if (s.t === 'point') add(s.p);
        else if (s.t === 'circle' || s.t === 'arc') [{ x: s.c.x - s.r, y: s.c.y - s.r }, { x: s.c.x + s.r, y: s.c.y + s.r }].forEach(add);
        else if (s.t === 'ellipse') arcPts(s.c, s.rx, s.ry, s.rot * DEG, s.t0, s.t1, 15 * DEG).forEach(add);
        else if (s.t === 'poly' || s.t === 'solid') s.pts.forEach(add);
        else if (s.t === 'spline') (s.bezier ?? s.through ?? []).forEach(add);
        else if (s.t === 'hatch') s.loops.flat().forEach(add);
        else if (s.t === 'text') add(s.at);
      }
    }
  };
  walk(cad.entities, ID, 0);
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}
