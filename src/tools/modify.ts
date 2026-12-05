/**
 * Edit tab commands that change one or two objects: move an object point,
 * slide an endpoint, corner, chamfer, radius and split. Shapes are turned
 * into lines first, as DeltaCad does.
 */
import { colorFor, makeArc, objectPoints, rectOf, sizeOf, translateEntity } from '../edit/entities';
import type { DcDrawing, DcEntity } from '../format/types';
import { EntityType } from '../format/types';
import { lineEndpoints, lineRectAndFlags, type Pt } from '../render/geometry';
import { circleOf } from './draw';
import { fmt, fmtPt, type CopiedProps, type Tool, type ToolHost } from './tool';

const DEG = Math.PI / 180;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const angleOf = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x) / DEG;
const norm = (a: number) => ((a % 360) + 360) % 360;

export const ModifyCmd = {
  MovePoint: 8053,
  Slide: 8055,
  Corner: 8056,
  Chamfer: 8057,
  Radius: 8058,
  Split: 8059,
  EditObject: 8051,
  CopyProperties: 8052,
} as const;

/** The same line object with new ends; every other stored value is kept. */
export function withEnds(e: DcEntity, a: Pt, b: Pt): DcEntity {
  const { rect, flags } = lineRectAndFlags(a, b, e.flags);
  return { ...e, rect, flags, rectRaw: undefined, size: sizeOf(rect) } as DcEntity;
}

/** Copy colour, line type, weight and layer from one object onto another. */
function sameLook<T extends DcEntity>(e: T, from: DcEntity): T {
  return { ...e, color: from.color, lineType: from.lineType, lineWeight: from.lineWeight, layer: from.layer };
}

/** Where two infinite lines cross, or null if they are parallel. */
export function lineIntersection(a1: Pt, a2: Pt, b1: Pt, b2: Pt): Pt | null {
  const d1 = sub(a2, a1);
  const d2 = sub(b2, b1);
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-12) return null;
  const s = ((b1.x - a1.x) * d2.y - (b1.y - a1.y) * d2.x) / den;
  return { x: a1.x + s * d1.x, y: a1.y + s * d1.y };
}

function shapeSegments(pts: Pt[]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const n = pts.length;
  const closed = n > 2 && dist(pts[0], pts[n - 1]) > 1e-12;
  for (let i = 0; i + 1 < n; i++) out.push([pts[i], pts[i + 1]]);
  if (closed) out.push([pts[n - 1], pts[0]]);
  return out.filter(([a, b]) => dist(a, b) > 1e-12);
}

function nearestOnSegment(p: Pt, a: Pt, b: Pt): number {
  const d = sub(b, a);
  const L2 = dot(d, d);
  const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)) : 0;
  return dist(p, add(a, { x: d.x * t, y: d.y * t }));
}

/**
 * The line under a pick. A shape is first replaced by its edges as line
 * objects (one undo step), and the edge nearest the pick is returned.
 */
function pickLine(host: ToolHost, index: number, at: Pt): number | null {
  const doc = host.doc;
  const e = doc.drawing.entities[index];
  if (!e) return null;
  if (e.type === EntityType.Line) return index;
  if (e.type !== EntityType.Shape) return null;
  const segs = shapeSegments(e.points);
  if (!segs.length) return null;
  const lines = segs.map(([a, b]) => withEnds({ ...e, type: EntityType.Line, flags: 0 } as unknown as DcEntity, a, b));
  for (const l of lines) delete (l as { points?: unknown }).points;
  let best = 0;
  segs.forEach(([a, b], i) => {
    if (nearestOnSegment(at, a, b) < nearestOnSegment(at, segs[best][0], segs[best][1])) best = i;
  });
  const ents = [...doc.drawing.entities];
  ents.splice(index, 1, ...lines);
  doc.commit('Convert to Lines', ents);
  return index + best;
}

const isLineLike = (e: DcEntity) => e.type === EntityType.Line || e.type === EntityType.Shape;

/** Trim or extend a line so it ends at x, keeping the part on the pick's side. */
function cornerEnds(e: DcEntity, pick: Pt, x: Pt): [Pt, Pt] {
  const [a, b] = lineEndpoints(e);
  const u = sub(b, a);
  const s = (p: Pt) => dot(sub(p, x), u);
  const side = Math.sign(s(pick)) || 1;
  // Keep the endpoint on the pick's side that is farthest from the corner.
  const cands = [a, b].filter((p) => Math.sign(s(p)) === side);
  const keep = cands.length ? cands.reduce((m, p) => (dist(p, x) > dist(m, x) ? p : m)) : dist(a, pick) < dist(b, pick) ? a : b;
  return [keep, x];
}

/** Move an object point (8053): pick near a point of the object, then its new place. */
export class MovePointTool implements Tool {
  readonly id = ModifyCmd.MovePoint;
  readonly tab = 'Edit';
  private target: { index: number; from: Pt } | null = null;
  private lastOffset: Pt | null = null;

  constructor(private host: ToolHost) {}

  prompt(): string {
    if (!this.target) return 'Select object point to move';
    const enter = this.lastOffset ? `, or press ENTER for ${fmtPt(this.lastOffset)}` : '';
    return `Select new location or enter X,Y offset${enter}`;
  }

  picksObjects(): boolean {
    return !this.target;
  }

  anchor(): Pt | null {
    return this.target?.from ?? null;
  }

  object(index: number, at: Pt): void {
    const e = this.host.doc.drawing.entities[index];
    if (!e) return;
    const pts = e.type === EntityType.Line ? lineEndpoints(e) : e.type === EntityType.Shape ? e.points : objectPoints(e, this.host.doc.drawing);
    if (!pts.length) return;
    const from = pts.reduce((m, p) => (dist(p, at) < dist(m, at) ? p : m));
    this.target = { index, from: { ...from } };
    this.host.refresh();
  }

  enter(): void {
    if (this.target && this.lastOffset) this.point(add(this.target.from, this.lastOffset));
  }

  cancel(): boolean {
    if (!this.target) return false;
    this.target = null;
    return true;
  }

  private moved(to: Pt): DcEntity | null {
    const t = this.target;
    if (!t) return null;
    const e = this.host.doc.drawing.entities[t.index];
    if (!e) return null;
    if (e.type === EntityType.Line) {
      const [a, b] = lineEndpoints(e);
      return dist(a, t.from) <= dist(b, t.from) ? withEnds(e, to, b) : withEnds(e, a, to);
    }
    if (e.type === EntityType.Shape) {
      let k = 0;
      e.points.forEach((p, i) => {
        if (dist(p, t.from) < dist(e.points[k], t.from)) k = i;
      });
      const points = e.points.map((p, i) => (i === k ? { ...to } : p));
      const rect = rectOf(points);
      return { ...e, points, rect, rectRaw: undefined, size: sizeOf(rect) };
    }
    // Other objects move as a whole with the picked point.
    return translateEntity(e, to.x - t.from.x, to.y - t.from.y);
  }

  point(p: Pt): void {
    const t = this.target;
    if (!t) return;
    const ne = this.moved(p);
    this.lastOffset = sub(p, t.from);
    this.target = null;
    if (ne) {
      const doc = this.host.doc;
      doc.commit('Move Point', doc.drawing.entities.map((e, i) => (i === t.index ? ne : e)));
    }
    this.host.refresh();
  }

  preview(cursor: Pt): DcEntity[] {
    const ne = this.moved(cursor);
    return ne ? [ne] : [];
  }
}

/** Slide an endpoint (8055): pick a line near the end to move, then a point, an object or a length. */
export class SlideTool implements Tool {
  readonly id = ModifyCmd.Slide;
  readonly tab = 'Edit';
  private target: { index: number; end: 0 | 1 } | null = null;

  constructor(private host: ToolHost) {}

  prompt(): string {
    if (!this.target) return 'Select line near the end to slide';
    return 'Select new endpoint or intersecting object, enter X,Y or length, or press ENTER to swap ends';
  }

  picksObjects(): boolean {
    return true;
  }

  accepts(e: DcEntity, index: number): boolean {
    return this.target ? index !== this.target.index && e.type === EntityType.Line : isLineLike(e);
  }

  private ends(): [Pt, Pt] | null {
    const e = this.target && this.host.doc.drawing.entities[this.target.index];
    if (!e || e.type !== EntityType.Line) return null;
    const [a, b] = lineEndpoints(e);
    return this.target!.end === 0 ? [a, b] : [b, a];
  }

  anchor(): Pt | null {
    return this.ends()?.[1] ?? null;
  }

  object(index: number, at: Pt): void {
    if (!this.target) {
      const li = pickLine(this.host, index, at);
      if (li === null) return;
      const [a, b] = lineEndpoints(this.host.doc.drawing.entities[li]);
      this.target = { index: li, end: dist(at, a) <= dist(at, b) ? 0 : 1 };
      this.host.refresh();
      return;
    }
    const other = this.host.doc.drawing.entities[index];
    const ends = this.ends();
    if (!ends || other?.type !== EntityType.Line) return;
    const [o1, o2] = lineEndpoints(other);
    const x = lineIntersection(ends[0], ends[1], o1, o2);
    if (x) this.finish(x);
  }

  point(p: Pt): void {
    const ends = this.ends();
    if (!ends) return;
    // The end slides along the line: use the click's projection onto it.
    const [m, f] = ends;
    const u = sub(m, f);
    const L = Math.hypot(u.x, u.y);
    if (L < 1e-12) return;
    const t = dot(sub(p, f), u) / (L * L);
    this.finish(add(f, { x: u.x * t, y: u.y * t }));
  }

  number(v: number): boolean {
    const ends = this.ends();
    if (!ends || v <= 0) return false;
    const [m, f] = ends;
    const L = dist(m, f);
    if (L < 1e-12) return false;
    this.finish(add(f, { x: ((m.x - f.x) / L) * v, y: ((m.y - f.y) / L) * v }));
    return true;
  }

  enter(): void {
    if (this.target) {
      this.target.end = this.target.end === 0 ? 1 : 0;
      this.host.refresh();
    }
  }

  cancel(): boolean {
    if (!this.target) return false;
    this.target = null;
    return true;
  }

  private finish(to: Pt): void {
    const t = this.target!;
    const ends = this.ends()!;
    this.target = null;
    if (dist(to, ends[1]) < 1e-12) return this.host.refresh();
    const doc = this.host.doc;
    doc.commit('Slide Endpoint', doc.drawing.entities.map((e, i) => (i === t.index ? withEnds(e, to, ends[1]) : e)));
    this.host.refresh();
  }
}

/** Corner (8056), chamfer (8057) and radius (8058): pick two lines, then a length for chamfer and radius. */
export class CornerTool implements Tool {
  readonly id: number;
  readonly tab = 'Edit';
  private picks: { index: number; at: Pt }[] = [];
  private static lastChamfer: number | null = null;
  private static lastRadius: number | null = null;

  constructor(
    private host: ToolHost,
    private kind: 'corner' | 'chamfer' | 'radius',
  ) {
    this.id = { corner: ModifyCmd.Corner, chamfer: ModifyCmd.Chamfer, radius: ModifyCmd.Radius }[kind];
  }

  private get last(): number | null {
    return this.kind === 'chamfer' ? CornerTool.lastChamfer : CornerTool.lastRadius;
  }

  prompt(): string {
    if (!this.picks.length) return 'Select first line';
    if (this.picks.length === 1) return 'Select second line';
    const what = this.kind === 'chamfer' ? 'chamfer length' : 'radius';
    return this.last !== null ? `Enter ${what}, or press ENTER for ${fmt(this.last)}` : `Enter ${what}`;
  }

  picksObjects(): boolean {
    return this.picks.length < 2;
  }

  accepts(e: DcEntity, index: number): boolean {
    return isLineLike(e) && !this.picks.some((p) => p.index === index);
  }

  object(index: number, at: Pt): void {
    if (this.picks.length >= 2) return;
    const before = this.host.doc.drawing.entities.length;
    const li = pickLine(this.host, index, at);
    if (li === null) return;
    // Converting a shape to lines shifts the indices of objects after it.
    const grew = this.host.doc.drawing.entities.length - before;
    if (grew) for (const p of this.picks) if (p.index > index) p.index += grew;
    this.picks.push({ index: li, at });
    if (this.picks.length === 2 && this.kind === 'corner') this.apply(0);
    this.host.refresh();
  }

  number(v: number): boolean {
    if (this.picks.length !== 2 || this.kind === 'corner' || v <= 0) return false;
    this.apply(v);
    return true;
  }

  enter(): void {
    if (this.picks.length === 2 && this.last !== null) this.apply(this.last);
  }

  cancel(): boolean {
    if (!this.picks.length) return false;
    this.picks = [];
    return true;
  }

  private apply(size: number): void {
    const [p1, p2] = this.picks;
    this.picks = [];
    const doc = this.host.doc;
    const ents = doc.drawing.entities;
    const e1 = ents[p1.index];
    const e2 = ents[p2.index];
    if (e1?.type !== EntityType.Line || e2?.type !== EntityType.Line) return this.host.refresh();
    const [a1, b1] = lineEndpoints(e1);
    const [a2, b2] = lineEndpoints(e2);
    const x = lineIntersection(a1, b1, a2, b2);
    if (!x) {
      this.host.message('The lines are parallel');
      return this.host.refresh();
    }
    const [k1] = cornerEnds(e1, p1.at, x);
    const [k2] = cornerEnds(e2, p2.at, x);
    const u1 = unit(sub(k1, x));
    const u2 = unit(sub(k2, x));
    let n1 = withEnds(e1, k1, x);
    let n2 = withEnds(e2, k2, x);
    const extra: DcEntity[] = [];
    if (this.kind === 'chamfer') {
      CornerTool.lastChamfer = size;
      const c1 = add(x, scale(u1, size));
      const c2 = add(x, scale(u2, size));
      n1 = withEnds(e1, k1, c1);
      n2 = withEnds(e2, k2, c2);
      extra.push(withEnds(e1, c1, c2));
    } else if (this.kind === 'radius') {
      CornerTool.lastRadius = size;
      const half = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2)))) / 2;
      if (half < 1e-9 || Math.abs(half - Math.PI / 2) < 1e-9) return this.host.refresh();
      const tlen = size / Math.tan(half);
      const t1 = add(x, scale(u1, tlen));
      const t2 = add(x, scale(u2, tlen));
      const bis = unit(add(u1, u2));
      const c = add(x, scale(bis, size / Math.sin(half)));
      n1 = withEnds(e1, k1, t1);
      n2 = withEnds(e2, k2, t2);
      let s0 = norm(angleOf(c, t1));
      let s1 = norm(angleOf(c, t2));
      if (norm(s1 - s0) > 180) [s0, s1] = [s1, s0];
      const arc = makeArc(doc.drawing, { color: 0, lineType: 0, lineWeight: 1, layer: e1.layer }, c, size, s0, s1);
      extra.push(sameLook(arc, e1));
    }
    const label = { corner: 'Corner', chamfer: 'Chamfer', radius: 'Radius' }[this.kind];
    doc.commit(label, [...ents.map((e, i) => (i === p1.index ? n1 : i === p2.index ? n2 : e)), ...extra]);
    this.host.refresh();
  }
}

const unit = (v: Pt): Pt => {
  const L = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / L, y: v.y / L };
};
const scale = (v: Pt, s: number): Pt => ({ x: v.x * s, y: v.y * s });

/** Split (8059): pick a line, circle or arc, then where to split it. */
export class SplitTool implements Tool {
  readonly id = ModifyCmd.Split;
  readonly tab = 'Edit';
  private target: number | null = null;

  constructor(private host: ToolHost) {}

  prompt(): string {
    return this.target === null ? 'Select object to split' : 'Select location to split the object';
  }

  picksObjects(): boolean {
    return this.target === null;
  }

  accepts(e: DcEntity): boolean {
    return isLineLike(e) || !!circleOf(e);
  }

  object(index: number, at: Pt): void {
    const e = this.host.doc.drawing.entities[index];
    if (!e) return;
    this.target = e.type === EntityType.Shape ? pickLine(this.host, index, at) : index;
    this.host.refresh();
  }

  cancel(): boolean {
    if (this.target === null) return false;
    this.target = null;
    return true;
  }

  point(p: Pt): void {
    const i = this.target;
    if (i === null) return;
    this.target = null;
    const doc = this.host.doc;
    const e = doc.drawing.entities[i];
    let parts: DcEntity[] | null = null;
    if (e?.type === EntityType.Line) {
      const [a, b] = lineEndpoints(e);
      const u = sub(b, a);
      const t = dot(sub(p, a), u) / dot(u, u);
      if (t > 1e-9 && t < 1 - 1e-9) {
        const m = add(a, scale(u, t));
        parts = [withEnds(e, a, m), withEnds(e, m, b)];
      }
    } else if (e) {
      const c = circleOf(e);
      if (c) {
        const at = norm(angleOf(c.c, p));
        const look = { color: 0, lineType: 0, lineWeight: 1, layer: e.layer };
        const arc = (a0: number, a1: number) => sameLook(makeArc(doc.drawing, look, c.c, c.r, a0, a1), e);
        if (e.type === EntityType.Arc) {
          const a0 = norm(angleOf(c.c, e.start));
          const a1 = norm(angleOf(c.c, e.end));
          const sweep = norm(a1 - a0) || 360;
          const off = norm(at - a0);
          if (off > 1e-6 && off < sweep - 1e-6) parts = [arc(a0, at), arc(at, a1)];
        } else {
          // A circle splits into two half circles, starting at the picked point.
          parts = [arc(at, at + 180), arc(at + 180, at + 360)];
        }
      }
    }
    if (parts) {
      const ents = [...doc.drawing.entities];
      ents.splice(i, 1, ...parts);
      doc.commit('Split', ents);
    }
    this.host.refresh();
  }
}

/** Apply copied properties to one object. Text, dimensions and points keep their own line type and weight. */
export function applyCopiedProps(drawing: DcDrawing, e: DcEntity, p: CopiedProps): DcEntity {
  const out = { ...e };
  const linear = e.type !== EntityType.Text && e.type !== EntityType.Dimension && e.type !== EntityType.Point;
  if (p.color !== undefined) out.color = colorFor(drawing, p.color);
  if (p.layer !== undefined) out.layer = p.layer;
  if (linear && p.lineWeight !== undefined) out.lineWeight = p.lineWeight;
  if (linear && p.lineType !== undefined) {
    // Fills and hatches only make sense on closed objects.
    const closed = e.type !== EntityType.Line && e.type !== EntityType.Arc && e.type !== EntityType.RotatedArc;
    out.lineType = p.lineType >= 9 && !closed ? 0 : p.lineType;
  }
  return out;
}

/** Edit Object (8051): pick an object to open its Edit dialog. */
export class EditObjectTool implements Tool {
  readonly id = ModifyCmd.EditObject;
  readonly tab = 'Edit';
  private busy = false;

  constructor(private host: ToolHost) {}

  prompt(): string {
    return 'Select object to edit';
  }

  picksObjects(): boolean {
    return !this.busy;
  }

  object(index: number): void {
    this.busy = true;
    void this.host.editObject(index).finally(() => {
      this.busy = false;
      this.host.refresh();
    });
  }
}

/** Copy Properties (8052): pick the object to copy from, adjust the dialog, then click objects to change. */
export class CopyPropertiesTool implements Tool {
  readonly id = ModifyCmd.CopyProperties;
  readonly tab = 'Edit';
  private props: CopiedProps | null = null;
  private busy = false;

  constructor(private host: ToolHost) {}

  prompt(): string {
    return this.props ? 'Select object to copy the properties to' : 'Select object to copy the properties from';
  }

  picksObjects(): boolean {
    return !this.busy;
  }

  object(index: number): void {
    const doc = this.host.doc;
    const e = doc.drawing.entities[index];
    if (!e) return;
    if (!this.props) {
      this.busy = true;
      void this.host.copyProperties(e).then((p) => {
        this.busy = false;
        this.props = p;
        this.host.refresh();
      });
      return;
    }
    const p = this.props;
    doc.commit('Copy Properties', doc.drawing.entities.map((x, i) => (i === index ? applyCopiedProps(doc.drawing, x, p) : x)));
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.props) return false;
    this.props = null;
    return true;
  }
}
