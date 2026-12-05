/**
 * DeltaCad objects to plain CAD objects for DXF and DXB export. Lines, points,
 * circles, arcs, shapes, text and groups go across as themselves; everything a
 * CAD program has no equivalent for (dimensions, curved and spline text,
 * splines, ellipses, fills and hatching) goes across as the lines, filled
 * triangles and text DeltaCad draws for it.
 */
import { layerIsOn } from '../document';
import {
  buildContext,
  entityPrimitives,
  layoutPathText,
  lineEndpoints,
  LineType,
  type BuildContext,
  type Primitive,
} from '../render/geometry';
import { PALETTE, settingsFromDrawing, type RenderSettings } from '../render/renderer';
import { CAP_PER_CELL, DXF_LINETYPES, type CadBlock, type CadDrawing, type CadEntity, type CadProps, type CadShape, type Pt } from './cad';
import { EntityType, type DcColor, type DcDrawing, type DcEntity } from './types';

const DEG = Math.PI / 180;
/** Share of a text cell below the baseline. */
const DESCENT = 0.21;

export function colorRgb(c: DcColor): number {
  if (c.kind === 'index') return parseInt(PALETTE[c.value & 15].slice(1), 16);
  const v = c.value;
  return ((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff);
}

/** The layer name of every layer index, made unique and legal for DXF. */
function layerNames(d: DcDrawing): string[] {
  const used = new Set<string>();
  return d.header.layers.map((l, i) => {
    let n = (l.name.text || `LAYER${i}`).replace(/[<>/\\":;?*|=`]/g, '_').trim() || `LAYER${i}`;
    if (n.toLowerCase() === 'default' && i === 0) n = '0';
    let k = n;
    for (let j = 2; used.has(k.toUpperCase()); j++) k = `${n}_${j}`;
    used.add(k.toUpperCase());
    return k;
  });
}

export function exportCad(d: DcDrawing): CadDrawing {
  const names = layerNames(d);
  const settings = settingsFromDrawing(d);
  const ctx = buildContext(d);
  const blockNames = new Map<number, string>();
  const usedBlocks = new Set<string>();
  for (const g of d.groups) {
    const n = (g.name.text || `GROUP${g.id}`).replace(/[<>/\\":;?*|=`\s]/g, '_') || `GROUP${g.id}`;
    let k = n;
    for (let j = 2; usedBlocks.has(k.toUpperCase()); j++) k = `${n}_${j}`;
    usedBlocks.add(k.toUpperCase());
    blockNames.set(g.id, k);
  }
  const x = new Exporter(d, ctx, settings, names, blockNames);
  const blocks: CadBlock[] = d.groups.map((g) => ({
    name: blockNames.get(g.id)!,
    base: { x: 0, y: 0 },
    entities: g.entities.flatMap((e) => x.entity(e)),
  }));
  const entities = d.entities.flatMap((e) => x.entity(e));
  const lt = (i: number) => d.header.layers[i];
  return {
    scale: d.header.scale || 1,
    unitsPerInch: d.header.unitScale,
    unitsName: d.header.units?.text,
    layers: names.map((name, i) => ({
      name,
      color: 7,
      on: layerIsOn(d.header.ints8, lt(i).flags),
      lineType: 'CONTINUOUS',
    })),
    blocks,
    entities,
  };
}

class Exporter {
  constructor(
    private d: DcDrawing,
    private ctx: BuildContext,
    private settings: RenderSettings,
    private layers: string[],
    private blocks: Map<number, string>,
  ) {}

  private props(e: { color: DcColor; lineType: number; lineWeight: number; layer: number }): CadProps {
    const lt = e.lineType;
    return {
      layer: this.layers[e.layer] ?? this.layers[0] ?? '0',
      color: colorRgb(e.color),
      lineType: lt < DXF_LINETYPES.length ? DXF_LINETYPES[lt] : 'CONTINUOUS',
      lineWeight: Math.round((this.settings.thickness[Math.min(Math.max(e.lineWeight, 0), 4)] ?? 0.01) * 2540),
    };
  }

  entity(e: DcEntity): CadEntity[] {
    const p = this.props(e);
    const one = (s: CadShape): CadEntity[] => [{ ...s, ...p } as CadEntity];
    const r = e.rect;
    // Filled, hatched and arrow line types are drawn, not named.
    const plain = e.lineType < LineType.Arrow || e.lineType === LineType.Break;
    if (plain) {
      switch (e.type) {
        case EntityType.Point:
          return one({ t: 'point', p: { x: r.x1, y: r.y1 } });
        case EntityType.Line: {
          const [a, b] = lineEndpoints(e);
          const width = this.width(e.lineWeight);
          return one(width ? { t: 'poly', pts: [a, b], closed: false, width } : { t: 'line', a, b });
        }
        case EntityType.Box:
          return one({
            t: 'poly',
            closed: true,
            width: this.width(e.lineWeight),
            pts: [
              { x: r.x1, y: r.y1 },
              { x: r.x2, y: r.y1 },
              { x: r.x2, y: r.y2 },
              { x: r.x1, y: r.y2 },
            ],
          });
        case EntityType.Shape:
          if (e.points.length >= 2) return one({ t: 'poly', closed: e.points.length > 2, pts: e.points.map((q) => ({ ...q })), width: this.width(e.lineWeight) });
          return [];
        case EntityType.Ellipse: {
          const w = Math.abs(r.x2 - r.x1) / 2;
          const h = Math.abs(r.y1 - r.y2) / 2;
          const c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
          if (Math.abs(w - h) < 1e-9 * Math.max(1, w)) return one({ t: 'circle', c, r: w });
          return one({ t: 'ellipse', c, rx: w, ry: h, rot: 0, t0: 0, t1: 2 * Math.PI });
        }
        case EntityType.RotatedEllipse: {
          const c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
          return one({ t: 'ellipse', c, rx: e.radiusX, ry: e.radiusY, rot: Math.atan2(e.sin, e.cos) / DEG, t0: 0, t1: 2 * Math.PI });
        }
        case EntityType.Arc:
        case EntityType.RotatedArc: {
          const cs = e.type === EntityType.RotatedArc ? e.cos : 1;
          const sn = e.type === EntityType.RotatedArc ? e.sin : 0;
          const par = (q: Pt) => {
            const dx = q.x - e.center.x;
            const dy = q.y - e.center.y;
            return Math.atan2((-dx * sn + dy * cs) / (e.ry || 1), (dx * cs + dy * sn) / (e.rx || 1));
          };
          const full = Math.abs(e.start.x - e.end.x) < 1e-9 && Math.abs(e.start.y - e.end.y) < 1e-9;
          const t0 = par(e.start);
          let t1 = full ? t0 + 2 * Math.PI : par(e.end);
          while (t1 <= t0) t1 += 2 * Math.PI;
          if (Math.abs(e.rx - e.ry) < 1e-9 * Math.max(1, e.rx)) {
            const rot = Math.atan2(sn, cs) / DEG;
            if (full) return one({ t: 'circle', c: { ...e.center }, r: e.rx });
            return one({ t: 'arc', c: { ...e.center }, r: e.rx, a0: t0 / DEG + rot, a1: t1 / DEG + rot });
          }
          return one({ t: 'ellipse', c: { ...e.center }, rx: e.rx, ry: e.ry, rot: Math.atan2(sn, cs) / DEG, t0, t1 });
        }
        case EntityType.Spline:
          if (e.points.length >= 4) return one({ t: 'spline', bezier: e.points.map((q) => ({ ...q })) });
          return [];
      }
    }
    if (e.type === EntityType.Insert) {
      const name = this.blocks.get(e.group);
      if (!name) return [];
      return [{ t: 'insert', block: name, at: { x: e.x, y: e.y }, sx: e.scale, sy: e.scale, angle: e.angle, ...p }];
    }
    return this.prims(e, entityPrimitives(e, this.ctx), p);
  }

  /** What DeltaCad draws for an object, as CAD objects. */
  private prims(e: DcEntity, prims: Primitive[], p: CadProps): CadEntity[] {
    const out: CadEntity[] = [];
    const solidP = { ...p, lineType: 'CONTINUOUS' };
    const push = (s: CadShape, q = p) => out.push({ ...s, ...q } as CadEntity);
    // Each primitive carries its own colour, line type and weight (a dimension's are not its object's).
    const own = (q: Primitive): CadProps => ('style' in q ? this.props({ ...q.style, layer: e.layer }) : p);
    const font = (i: number) => {
      const f = this.d.header.fonts[i] ?? this.d.header.fonts[0];
      return { font: f?.face.text || 'Arial', bold: (f?.logfont[4] ?? 400) >= 600, italic: !!f?.logfont[5] };
    };
    for (const q of prims) {
      switch (q.kind) {
        case 'point':
          push({ t: 'point', p: q.p }, own(q));
          break;
        case 'stroke': {
          const lt = own(q);
          const width = this.width(q.style.lineWeight);
          if (q.pts.length === 2 && !q.closed && !width) push({ t: 'line', a: q.pts[0], b: q.pts[1] }, lt);
          else if (q.pts.length >= 2) push({ t: 'poly', pts: q.pts, closed: q.closed, width }, lt);
          if (q.arrows && q.pts.length >= 2) {
            const n = q.pts.length;
            this.arrow(q.pts[n - 1], q.pts[n - 2], { ...lt, lineType: 'CONTINUOUS' }, out);
            if (q.arrows === 'both') this.arrow(q.pts[0], q.pts[1], { ...lt, lineType: 'CONTINUOUS' }, out);
          }
          break;
        }
        case 'arrow':
          this.arrow(q.tip, q.from, { ...own(q), lineType: 'CONTINUOUS' }, out);
          break;
        case 'fill': {
          const fp = { ...own(q), lineType: 'CONTINUOUS' };
          if (q.hatch) for (const [a, b] of hatchLines(q.pts, this.settings.hatchSpacing * this.ctx.scale)) push({ t: 'line', a, b }, fp);
          else push({ t: 'hatch', loops: [q.pts], solid: true }, fp);
          break;
        }
        case 'text': {
          const n = q.lines.length;
          if (!n) break;
          const cell = q.height / n;
          const cs = Math.cos(q.angle);
          const sn = Math.sin(q.angle);
          const h = q.align < 0 ? 0 : q.align > 0 ? 2 : 1;
          const f = font(e.type === EntityType.Text ? e.i1 : 0);
          q.lines.forEach((line, k) => {
            if (!line) return;
            // Baseline of line k, relative to the box centre, in text space.
            const lx = q.align < 0 ? -q.width / 2 : q.align > 0 ? q.width / 2 : 0;
            const ly = q.height / 2 - cell * (k + 1) + cell * DESCENT;
            const at = { x: q.center.x + lx * cs - ly * sn, y: q.center.y + lx * sn + ly * cs };
            push({ t: 'text', at, height: cell * CAP_PER_CELL, angle: q.angle / DEG, text: line, h, v: 0, ...f }, solidP);
          });
          break;
        }
        case 'pathText': {
          const [lo] = vSpan(q.vAnchor);
          for (const g of layoutPathText(q)) {
            if (!g.ch.trim()) continue;
            const cs = Math.cos(g.angle);
            const sn = Math.sin(g.angle);
            // Glyph baseline centre: offset from the path by the vertical anchor.
            const up = (lo + DESCENT) * q.cell;
            const at = { x: g.at.x - up * sn, y: g.at.y + up * cs };
            push({ t: 'text', at, height: q.cell * CAP_PER_CELL, angle: g.angle / DEG, text: g.ch, h: 1, v: 0, font: q.font.face, bold: q.font.bold, italic: q.font.italic }, solidP);
          }
          break;
        }
      }
    }
    return out;
  }

  /** Heavy lines go across as wide polylines (R12 DXF has no line weights): width in drawing units. */
  width(weight: number): number | undefined {
    if (weight < 2) return undefined;
    return (this.settings.thickness[Math.min(weight, 4)] ?? 0.02) * this.ctx.scale;
  }

  private arrow(tip: Pt, from: Pt, p: CadProps, out: CadEntity[]): void {
    const len = this.settings.arrowLength * this.ctx.scale;
    const half = len / this.settings.arrowRatio / 2;
    const dx = from.x - tip.x;
    const dy = from.y - tip.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-12 || !(len > 0)) return;
    const ux = dx / d;
    const uy = dy / d;
    const bx = tip.x + ux * len;
    const by = tip.y + uy * len;
    out.push({ t: 'solid', pts: [tip, { x: bx - uy * half, y: by + ux * half }, { x: bx + uy * half, y: by - ux * half }], ...p });
  }
}

function vSpan(vAnchor: number): [number, number] {
  return vAnchor === 0 ? [-1, 0] : vAnchor === 1 ? [-0.5, 0.5] : vAnchor === 2 ? [-DESCENT, 1 - DESCENT] : [0, 1];
}

/** 45 degree hatch lines clipped to a polygon (even-odd), as DeltaCad draws them. */
export function hatchLines(poly: Pt[], gap: number): [Pt, Pt][] {
  if (!(gap > 0) || poly.length < 3) return [];
  // Lines x - y = c run at 45 degrees; work in u = x - y, w = x + y.
  const uv = poly.map((p) => ({ u: p.x - p.y, w: p.x + p.y }));
  const us = uv.map((q) => q.u);
  const lo = Math.min(...us);
  const hi = Math.max(...us);
  if ((hi - lo) / gap > 20000) return [];
  const out: [Pt, Pt][] = [];
  for (let c = Math.ceil(lo / gap) * gap; c <= hi; c += gap) {
    const ws: number[] = [];
    for (let i = 0; i < uv.length; i++) {
      const a = uv[i];
      const b = uv[(i + 1) % uv.length];
      if ((a.u <= c && b.u > c) || (b.u <= c && a.u > c)) ws.push(a.w + ((c - a.u) / (b.u - a.u)) * (b.w - a.w));
    }
    ws.sort((m, n) => m - n);
    for (let i = 0; i + 1 < ws.length; i += 2) {
      const p = (w: number) => ({ x: (w + c) / 2, y: (w - c) / 2 });
      out.push([p(ws[i]), p(ws[i + 1])]);
    }
  }
  return out;
}
