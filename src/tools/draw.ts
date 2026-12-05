/**
 * Drawing commands: points, lines, circles and arcs, shapes, splines and text.
 * Each one stays active after it makes an object and goes back to its first step.
 */
import {
  fontIndexFor,
  makeArc,
  makeBox,
  makeCircle,
  makeEllipseInBox,
  makeLine,
  makePoint,
  makeRotatedEllipse,
  makeShape,
  makeSpline,
  makeText,
  makeCText,
  makeSpText,
  rectOf,
  sizeOf,
  spTextOn,
  type NewText,
} from '../edit/entities';
import type { DcEntity, DcFont } from '../format/types';
import { EntityType } from '../format/types';
import { bezierPoints, lineEndpoints, type Pt } from '../render/geometry';
import { fmt, fmtPt, type Tool, type ToolHost } from './tool';

const DEG = Math.PI / 180;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const angleOf = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x) / DEG;
const polar = (c: Pt, r: number, deg: number): Pt => ({ x: c.x + r * Math.cos(deg * DEG), y: c.y + r * Math.sin(deg * DEG) });

/** Centre of the circle through three points, or null if they are in a line. */
export function circumcenter(a: Pt, b: Pt, c: Pt): Pt | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  return {
    x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
    y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d,
  };
}

/** Angles (start, end) of the counter-clockwise arc from a through m to b. */
export function threePointArc(a: Pt, m: Pt, b: Pt): { c: Pt; r: number; a0: number; a1: number } | null {
  const c = circumcenter(a, m, b);
  if (!c) return null;
  const norm = (x: number) => ((x % 360) + 360) % 360;
  const sa = norm(angleOf(c, a));
  const sm = norm(angleOf(c, m) - sa);
  const sb = norm(angleOf(c, b) - sa);
  // Going counter-clockwise from a, do we meet m before b?
  return sm < sb ? { c, r: dist(c, a), a0: sa, a1: sa + sb } : { c, r: dist(c, a), a0: norm(angleOf(c, b)), a1: norm(angleOf(c, b)) + (360 - sb) };
}

/** A command with a list of collected points. */
abstract class StepTool implements Tool {
  pts: Pt[] = [];
  protected cursor: Pt | null = null;

  constructor(
    protected host: ToolHost,
    readonly id: number,
    readonly tab: string,
  ) {}

  abstract prompt(): string;

  protected get d() {
    return this.host.doc.drawing;
  }

  protected get props() {
    return this.host.props(this.tab);
  }

  protected create(label: string, ...ents: DcEntity[]): void {
    this.host.doc.add(label, ents);
  }

  point(p: Pt): void {
    this.pts.push(p);
    this.step();
    this.host.refresh();
  }

  /** Called after each point; make the object when there are enough. */
  protected step(): void {}

  cancel(): boolean {
    if (!this.pts.length) return false;
    this.pts = [];
    return true;
  }

  anchor(): Pt | null {
    return this.pts[this.pts.length - 1] ?? null;
  }

  preview(cursor: Pt): DcEntity[] {
    this.cursor = cursor;
    return this.rubber(cursor);
  }

  protected rubber(_cursor: Pt): DcEntity[] {
    return [];
  }

  /**
   * A typed length: the next point is that far from the last one, in the
   * direction the cursor points (straight right if the cursor gives no direction).
   */
  protected pointAtLength(v: number): Pt | null {
    const a = this.anchor();
    if (!a) return null;
    const c = this.cursor;
    const d = c ? dist(a, c) : 0;
    const u = c && d > 1e-12 ? { x: (c.x - a.x) / d, y: (c.y - a.y) / d } : { x: 1, y: 0 };
    return { x: a.x + u.x * v, y: a.y + u.y * v };
  }

  /** Steps after the first take a typed length toward the cursor. */
  protected lengthNumber(v: number): boolean {
    if (!this.pts.length) return false;
    const p = this.pointAtLength(v);
    if (!p) return false;
    this.host.lastPoint = p;
    this.point(p);
    return true;
  }
}

// ---- Points ----

export class PointTool extends StepTool {
  private lastOffset: Pt | null = null;

  constructor(host: ToolHost) {
    super(host, 8064, 'Point');
  }

  prompt(): string {
    const last = this.host.lastPoint;
    return last && this.lastOffset
      ? `Select point, enter X,Y, or press ENTER for ${fmtPt(this.lastOffset)}`
      : 'Select point or enter X,Y';
  }

  point(p: Pt): void {
    const prev = this.host.lastPoint;
    if (prev) this.lastOffset = sub(p, prev);
    this.create('Point', makePoint(this.d, this.props, p));
    this.host.refresh();
  }

  enter(): void {
    const last = this.host.lastPoint;
    if (!last || !this.lastOffset) return;
    const p = add(last, this.lastOffset);
    this.host.lastPoint = p;
    this.create('Point', makePoint(this.d, this.props, p));
    this.host.refresh();
  }

  cancel(): boolean {
    return false;
  }
}

// ---- Lines ----

export class LineTool extends StepTool {
  private lastOffset: Pt | null = null;

  constructor(host: ToolHost) {
    super(host, 8070, 'Line');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select first point or enter X,Y';
    return this.lastOffset
      ? `Select second point, enter length or X,Y, or press ENTER for ${fmtPt(this.lastOffset)}`
      : 'Select second point, or enter length or X,Y';
  }

  number(v: number): boolean {
    return this.lengthNumber(v);
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [];
    if (dist(a, b) < 1e-12) return;
    this.lastOffset = sub(b, a);
    this.create('Line', makeLine(this.d, this.props, a, b));
  }

  enter(): void {
    if (this.pts.length === 1 && this.lastOffset) this.point(add(this.pts[0], this.lastOffset));
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 ? [makeLine(this.d, this.props, this.pts[0], c)] : [];
  }
}

export class ContinuedLineTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8071, 'Line');
  }

  prompt(): string {
    return this.pts.length ? 'Select next point, enter length or X,Y, or press ENTER to finish' : 'Select first point or enter X,Y';
  }

  number(v: number): boolean {
    return this.lengthNumber(v);
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [b];
    if (dist(a, b) > 1e-12) this.create('Continued line', makeLine(this.d, this.props, a, b));
  }

  enter(): void {
    this.pts = [];
    this.host.refresh();
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 ? [makeLine(this.d, this.props, this.pts[0], c)] : [];
  }
}

/** Horizontal (8072) and vertical (8073) lines. */
export class AxisLineTool extends StepTool {
  private lastLength: number | null = null;

  constructor(
    host: ToolHost,
    private vertical: boolean,
  ) {
    super(host, vertical ? 8073 : 8072, 'Line');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select first point or enter X,Y';
    const base = 'Select second point, enter length';
    return this.lastLength !== null ? `${base}, or press ENTER for ${fmt(this.lastLength)}` : base;
  }

  private end(a: Pt, p: Pt): Pt {
    return this.vertical ? { x: a.x, y: p.y } : { x: p.x, y: a.y };
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const a = this.pts[0];
    const b = this.end(a, this.pts[1]);
    this.pts = [];
    const len = this.vertical ? b.y - a.y : b.x - a.x;
    if (Math.abs(len) < 1e-12) return;
    this.lastLength = Math.abs(len);
    this.create(this.vertical ? 'Vertical line' : 'Horizontal line', makeLine(this.d, this.props, a, b));
  }

  number(v: number): boolean {
    if (!this.pts.length) return false;
    const a = this.pts[0];
    // A typed length goes the way the cursor points.
    const c = this.cursor ?? add(a, { x: 1, y: 1 });
    const sign = (this.vertical ? c.y - a.y : c.x - a.x) < 0 ? -1 : 1;
    const len = Math.abs(v) * sign * (v < 0 ? -1 : 1);
    this.point(this.vertical ? { x: a.x, y: a.y + len } : { x: a.x + len, y: a.y });
    return true;
  }

  enter(): void {
    if (this.pts.length && this.lastLength !== null) this.number(this.lastLength);
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 ? [makeLine(this.d, this.props, this.pts[0], this.end(this.pts[0], c))] : [];
  }
}

/** Angled (8074) and perpendicular (8075) lines: first end, angle, then the other end or a length. */
export class AngledLineTool extends StepTool {
  private angle: number | null = null;
  private lastLength: number | null = null;

  constructor(
    host: ToolHost,
    private perpendicular: boolean,
  ) {
    super(host, perpendicular ? 8075 : 8074, 'Line');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select first point or enter X,Y';
    if (this.angle === null)
      return this.perpendicular
        ? 'Select a line or a point to give the reference angle, or enter the angle in degrees'
        : 'Select a line or a point to give the angle, or enter the angle in degrees';
    const base = 'Select second point, enter length';
    return this.lastLength !== null ? `${base}, or press ENTER for ${fmt(this.lastLength)}` : base;
  }

  picksObjects(): boolean {
    return this.pts.length === 1 && this.angle === null;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Line;
  }

  private setAngle(deg: number): void {
    this.angle = this.perpendicular ? deg + 90 : deg;
    this.host.refresh();
  }

  object(index: number): void {
    const e = this.host.doc.drawing.entities[index];
    if (e?.type !== EntityType.Line) return;
    const [a, b] = lineEndpoints(e);
    this.setAngle(angleOf(a, b));
  }

  point(p: Pt): void {
    if (!this.pts.length) {
      this.pts = [p];
      this.host.refresh();
      return;
    }
    const a = this.pts[0];
    if (this.angle === null) {
      if (dist(a, p) > 1e-12) this.setAngle(angleOf(a, p));
      return;
    }
    // Project the click onto the line's direction.
    const u = { x: Math.cos(this.angle * DEG), y: Math.sin(this.angle * DEG) };
    this.finish((p.x - a.x) * u.x + (p.y - a.y) * u.y);
  }

  private finish(len: number): void {
    const a = this.pts[0];
    const b = polar(a, len, this.angle!);
    this.pts = [];
    this.angle = null;
    if (Math.abs(len) > 1e-12) {
      this.lastLength = Math.abs(len);
      this.create(this.perpendicular ? 'Perpendicular line' : 'Angled line', makeLine(this.d, this.props, a, b));
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.pts.length) return false;
    if (this.angle === null) this.setAngle(v);
    else this.finish(v);
    return true;
  }

  enter(): void {
    if (this.angle !== null && this.lastLength !== null) this.finish(this.lastLength);
  }

  cancel(): boolean {
    this.angle = null;
    return super.cancel();
  }

  protected rubber(c: Pt): DcEntity[] {
    if (this.pts.length !== 1) return [];
    const a = this.pts[0];
    if (this.angle === null) return [makeLine(this.d, this.props, a, c)];
    const u = { x: Math.cos(this.angle * DEG), y: Math.sin(this.angle * DEG) };
    const len = (c.x - a.x) * u.x + (c.y - a.y) * u.y;
    return [makeLine(this.d, this.props, a, polar(a, len, this.angle))];
  }
}

/** Parallel line (8076): pick a line, then an offset toward the cursor side. */
export class ParallelLineTool extends StepTool {
  private line: [Pt, Pt] | null = null;
  private lastOffset: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8076, 'Line');
  }

  prompt(): string {
    if (!this.line) return 'Select line to make a parallel line from';
    const base = 'Select point for the parallel line or enter offset';
    return this.lastOffset !== null ? `${base}, or press ENTER for ${fmt(this.lastOffset)}` : base;
  }

  picksObjects(): boolean {
    return !this.line;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Line;
  }

  object(index: number): void {
    const e = this.host.doc.drawing.entities[index];
    if (e?.type !== EntityType.Line) return;
    this.line = lineEndpoints(e);
    this.host.refresh();
  }

  /** Signed distance of p from the line (positive on the left). */
  private side(p: Pt): number {
    const [a, b] = this.line!;
    const L = dist(a, b) || 1;
    return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L;
  }

  private make(off: number): DcEntity {
    const [a, b] = this.line!;
    const L = dist(a, b) || 1;
    const n = { x: (-(b.y - a.y) / L) * off, y: ((b.x - a.x) / L) * off };
    return makeLine(this.d, this.props, add(a, n), add(b, n));
  }

  point(p: Pt): void {
    if (!this.line) return;
    this.apply(this.side(p));
  }

  private apply(off: number): void {
    if (Math.abs(off) < 1e-12) return;
    this.lastOffset = Math.abs(off);
    this.create('Parallel line', this.make(off));
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.line) return false;
    const s = this.cursor && this.side(this.cursor) < 0 ? -1 : 1;
    this.apply(v * s);
    return true;
  }

  enter(): void {
    if (this.line && this.lastOffset !== null) this.number(this.lastOffset);
  }

  cancel(): boolean {
    if (!this.line) return false;
    this.line = null;
    return true;
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.line ? [this.make(this.side(c))] : [];
  }
}

// ---- Circles and arcs ----

export class CircleTool extends StepTool {
  private lastRadius: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8079, 'Circle');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select center point or enter X,Y';
    const base = 'Select point on the circle or enter radius';
    return this.lastRadius !== null ? `${base}, or press ENTER for ${fmt(this.lastRadius)}` : base;
  }

  protected step(): void {
    if (this.pts.length === 2) this.finish(dist(this.pts[0], this.pts[1]));
  }

  private finish(r: number): void {
    const c = this.pts[0];
    this.pts = [];
    if (r > 1e-12) {
      this.lastRadius = r;
      this.create('Circle', makeCircle(this.d, this.props, c, r));
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (this.pts.length !== 1) return false;
    this.finish(Math.abs(v));
    return true;
  }

  enter(): void {
    if (this.pts.length === 1 && this.lastRadius !== null) this.finish(this.lastRadius);
  }

  protected rubber(c: Pt): DcEntity[] {
    const r = this.pts.length === 1 ? dist(this.pts[0], c) : 0;
    return r > 0 ? [makeCircle(this.d, this.props, this.pts[0], r)] : [];
  }
}

export class CircleBoxTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8080, 'Circle');
  }

  prompt(): string {
    return this.pts.length ? 'Select opposite corner of the box or enter X,Y' : 'Select first corner of the box or enter X,Y';
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [];
    if (Math.abs(a.x - b.x) > 1e-12 && Math.abs(a.y - b.y) > 1e-12) this.create('Circle', makeEllipseInBox(this.d, this.props, a, b));
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 ? [makeEllipseInBox(this.d, this.props, this.pts[0], c)] : [];
  }
}

export class CircleThreePointTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8081, 'Circle');
  }

  prompt(): string {
    return ['Select first point on the circle or enter X,Y', 'Select second point on the circle or enter X,Y', 'Select third point on the circle or enter X,Y'][this.pts.length];
  }

  protected step(): void {
    if (this.pts.length < 3) return;
    const [a, b, c] = this.pts;
    this.pts = [];
    const o = circumcenter(a, b, c);
    if (o) this.create('Circle', makeCircle(this.d, this.props, o, dist(o, a)));
  }

  protected rubber(c: Pt): DcEntity[] {
    if (this.pts.length === 1) return [makeLine(this.d, this.props, this.pts[0], c)];
    if (this.pts.length !== 2) return [];
    const o = circumcenter(this.pts[0], this.pts[1], c);
    return o ? [makeCircle(this.d, this.props, o, dist(o, c))] : [];
  }
}

export class TwoPointCircleTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8089, 'Circle');
  }

  prompt(): string {
    return this.pts.length ? 'Select second point or enter X,Y' : 'Select first point or enter X,Y';
  }

  private circle(a: Pt, b: Pt): DcEntity {
    return makeCircle(this.d, this.props, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist(a, b) / 2);
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [];
    if (dist(a, b) > 1e-12) this.create('Circle', this.circle(a, b));
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 && dist(this.pts[0], c) > 0 ? [this.circle(this.pts[0], c)] : [];
  }
}

export class ArcCenterTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8083, 'Circle');
  }

  prompt(): string {
    return [
      'Select center point or enter X,Y',
      'Select first end of the arc or enter X,Y',
      'Select second end of the arc or enter the swept angle',
    ][this.pts.length];
  }

  protected step(): void {
    if (this.pts.length === 3) {
      const [c, a] = this.pts;
      this.finish(angleOf(c, this.pts[2]) - angleOf(c, a));
    }
  }

  private finish(sweep: number): void {
    const [c, a] = this.pts;
    this.pts = [];
    const r = dist(c, a);
    if (r > 1e-12 && Math.abs(sweep) > 1e-9) {
      const a0 = angleOf(c, a);
      // A negative swept angle runs clockwise.
      const [s, e] = sweep > 0 ? [a0, a0 + sweep] : [a0 + sweep, a0];
      this.create('Arc', makeArc(this.d, this.props, c, r, s, e));
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (this.pts.length !== 2) return false;
    this.finish(v);
    return true;
  }

  protected rubber(cur: Pt): DcEntity[] {
    if (this.pts.length === 1) return [makeLine(this.d, this.props, this.pts[0], cur)];
    if (this.pts.length !== 2) return [];
    const [c, a] = this.pts;
    const r = dist(c, a);
    if (r <= 0) return [];
    return [makeArc(this.d, this.props, c, r, angleOf(c, a), angleOf(c, cur))];
  }
}

export class ArcThreePointTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8084, 'Circle');
  }

  prompt(): string {
    return ['Select first end of the arc or enter X,Y', 'Select a point on the arc or enter X,Y', 'Select second end of the arc or enter X,Y'][this.pts.length];
  }

  private arc(a: Pt, m: Pt, b: Pt): DcEntity | null {
    const t = threePointArc(a, m, b);
    return t ? makeArc(this.d, this.props, t.c, t.r, t.a0, t.a1) : null;
  }

  protected step(): void {
    if (this.pts.length < 3) return;
    const [a, m, b] = this.pts;
    this.pts = [];
    const e = this.arc(a, m, b);
    if (e) this.create('Arc', e);
  }

  protected rubber(c: Pt): DcEntity[] {
    if (this.pts.length === 1) return [makeLine(this.d, this.props, this.pts[0], c)];
    if (this.pts.length !== 2) return [];
    const e = this.arc(this.pts[0], this.pts[1], c);
    return e ? [e] : [];
  }
}

/** Two point arc (8090): a half circle running clockwise from the first point. */
export class TwoPointArcTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8090, 'Circle');
  }

  prompt(): string {
    return this.pts.length ? 'Select second end of the arc or enter X,Y' : 'Select first end of the arc or enter X,Y';
  }

  private arc(a: Pt, b: Pt): DcEntity {
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const s = angleOf(c, b);
    return makeArc(this.d, this.props, c, dist(a, b) / 2, s, s + 180);
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [];
    if (dist(a, b) > 1e-12) this.create('Arc', this.arc(a, b));
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 && dist(this.pts[0], c) > 0 ? [this.arc(this.pts[0], c)] : [];
  }
}

/** Ellipse (8085): centre, angle, first radius, second radius. */
export class EllipseTool extends StepTool {
  private angle: number | null = null;
  private r1: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8085, 'Circle');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select center point or enter X,Y';
    if (this.angle === null) return 'Select a point to give the angle, or enter the angle in degrees';
    if (this.r1 === null) return 'Select end of the first axis or enter the first radius';
    return 'Select end of the second axis or enter the second radius';
  }

  point(p: Pt): void {
    if (!this.pts.length) {
      this.pts = [p];
    } else if (this.angle === null) {
      this.angle = angleOf(this.pts[0], p);
    } else if (this.r1 === null) {
      this.r1 = this.axisDistance(p, 0);
    } else {
      this.finish(this.axisDistance(p, 90));
      return;
    }
    this.host.refresh();
  }

  /** Distance of p from the centre along the axis at angle + extra. */
  private axisDistance(p: Pt, extra: number): number {
    const c = this.pts[0];
    const a = ((this.angle ?? 0) + extra) * DEG;
    return Math.abs((p.x - c.x) * Math.cos(a) + (p.y - c.y) * Math.sin(a)) || dist(c, p);
  }

  number(v: number): boolean {
    if (!this.pts.length) return false;
    if (this.angle === null) this.angle = v;
    else if (this.r1 === null) this.r1 = Math.abs(v);
    else {
      this.finish(Math.abs(v));
      return true;
    }
    this.host.refresh();
    return true;
  }

  private finish(r2: number): void {
    const c = this.pts[0];
    const { angle, r1 } = this;
    this.cancel();
    if (r1 && r2 > 1e-12) this.create('Ellipse', makeRotatedEllipse(this.d, this.props, c, r1, r2, angle ?? 0));
    this.host.refresh();
  }

  cancel(): boolean {
    this.angle = null;
    this.r1 = null;
    return super.cancel();
  }

  protected rubber(cur: Pt): DcEntity[] {
    if (!this.pts.length) return [];
    const c = this.pts[0];
    if (this.angle === null) return [makeLine(this.d, this.props, c, cur)];
    if (this.r1 === null) {
      const r = this.axisDistance(cur, 0);
      return r > 0 ? [makeLine(this.d, this.props, polar(c, -r, this.angle), polar(c, r, this.angle))] : [];
    }
    const r2 = this.axisDistance(cur, 90);
    return r2 > 0 ? [makeRotatedEllipse(this.d, this.props, c, this.r1, r2, this.angle)] : [];
  }
}

/** Parallel circle (8088): pick a circle or arc, then an offset. */
export class ParallelCircleTool extends StepTool {
  private target: number | null = null;
  private lastOffset: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8088, 'Circle');
  }

  prompt(): string {
    if (this.target === null) return 'Select circle or arc to make a parallel circle from';
    const base = 'Select point for the parallel circle or enter offset';
    return this.lastOffset !== null ? `${base}, or press ENTER for ${fmt(this.lastOffset)}` : base;
  }

  picksObjects(): boolean {
    return this.target === null;
  }

  accepts(e: DcEntity): boolean {
    return circleOf(e) !== null;
  }

  object(index: number): void {
    if (!circleOf(this.host.doc.drawing.entities[index])) return;
    this.target = index;
    this.host.refresh();
  }

  private make(newR: number): DcEntity | null {
    const e = this.host.doc.drawing.entities[this.target!];
    const c = e && circleOf(e);
    if (!c || newR <= 1e-12) return null;
    if (e.type === EntityType.Arc) {
      return makeArc(this.d, this.props, c.c, newR, angleOf(c.c, e.start), angleOf(c.c, e.start) + e.angle);
    }
    return makeCircle(this.d, this.props, c.c, newR);
  }

  point(p: Pt): void {
    if (this.target === null) return;
    const c = circleOf(this.host.doc.drawing.entities[this.target]);
    if (!c) return;
    const r = dist(c.c, p);
    this.apply(r, Math.abs(r - c.r));
  }

  private apply(newR: number, off: number): void {
    const e = this.make(newR);
    if (!e) return;
    this.lastOffset = off;
    this.create('Parallel circle', e);
    this.host.refresh();
  }

  number(v: number): boolean {
    if (this.target === null) return false;
    const c = circleOf(this.host.doc.drawing.entities[this.target]);
    if (!c) return false;
    // Outward unless the cursor is inside the circle.
    const inward = this.cursor ? dist(c.c, this.cursor) < c.r : false;
    this.apply(c.r + (inward ? -v : v), Math.abs(v));
    return true;
  }

  enter(): void {
    if (this.target !== null && this.lastOffset !== null) this.number(this.lastOffset);
  }

  cancel(): boolean {
    if (this.target === null) return false;
    this.target = null;
    return true;
  }

  protected rubber(cur: Pt): DcEntity[] {
    if (this.target === null) return [];
    const c = circleOf(this.host.doc.drawing.entities[this.target]);
    const e = c && this.make(dist(c.c, cur));
    return e ? [e] : [];
  }
}

/** Centre and radius of a circle or circular arc. */
export function circleOf(e: DcEntity | undefined): { c: Pt; r: number } | null {
  if (!e) return null;
  const r = e.rect;
  if (e.type === EntityType.Ellipse) {
    const w = Math.abs(r.x2 - r.x1);
    const h = Math.abs(r.y1 - r.y2);
    if (Math.abs(w - h) > 1e-6 * Math.max(w, h, 1)) return null;
    return { c: { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 }, r: w / 2 };
  }
  if (e.type === EntityType.Arc && Math.abs(e.rx - e.ry) < 1e-9) return { c: e.center, r: e.rx };
  return null;
}

// ---- Shapes ----

export class RectangleTool extends StepTool {
  private lastOffset: Pt | null = null;

  constructor(
    host: ToolHost,
    private fromCenter: boolean,
  ) {
    super(host, fromCenter ? 8094 : 8093, 'Shapes');
  }

  prompt(): string {
    if (!this.pts.length) return this.fromCenter ? 'Select center point or enter X,Y' : 'Select first corner or enter X,Y';
    const base = 'Select opposite corner or enter X,Y';
    return this.lastOffset ? `${base}, or press ENTER for ${fmtPt(this.lastOffset)}` : base;
  }

  private box(a: Pt, b: Pt): DcEntity {
    const first = this.fromCenter ? sub(a, sub(b, a)) : a;
    return makeBox(this.d, this.props, first, b);
  }

  protected step(): void {
    if (this.pts.length < 2) return;
    const [a, b] = this.pts;
    this.pts = [];
    if (Math.abs(a.x - b.x) < 1e-12 || Math.abs(a.y - b.y) < 1e-12) return;
    this.lastOffset = sub(b, a);
    this.create('Rectangle', this.box(a, b));
  }

  enter(): void {
    if (this.pts.length === 1 && this.lastOffset) this.point(add(this.pts[0], this.lastOffset));
  }

  protected rubber(c: Pt): DcEntity[] {
    return this.pts.length === 1 ? [this.box(this.pts[0], c)] : [];
  }
}

/** Parallelogram (8095) and triangle (8096): three points. */
export class ThreePointShapeTool extends StepTool {
  constructor(
    host: ToolHost,
    private triangle: boolean,
  ) {
    super(host, triangle ? 8096 : 8095, 'Shapes');
  }

  prompt(): string {
    const n = ['first', 'second', 'third'][this.pts.length];
    return `Select ${n} corner or enter X,Y`;
  }

  private corners(a: Pt, b: Pt, c: Pt): Pt[] {
    return this.triangle ? [a, b, c] : [a, b, c, add(a, sub(c, b))];
  }

  protected step(): void {
    if (this.pts.length < 3) return;
    const [a, b, c] = this.pts;
    this.pts = [];
    this.create(this.triangle ? 'Triangle' : 'Parallelogram', makeShape(this.d, this.props, this.corners(a, b, c)));
  }

  protected rubber(c: Pt): DcEntity[] {
    if (this.pts.length === 1) return [makeLine(this.d, this.props, this.pts[0], c)];
    if (this.pts.length === 2) return [makeShape(this.d, this.props, this.corners(this.pts[0], this.pts[1], c))];
    return [];
  }
}

/** Multi-sided shape (8097): centre, number of sides, corner. */
export class MultiSidedTool extends StepTool {
  private sides: number | null = null;
  private lastSides = 6;

  constructor(host: ToolHost) {
    super(host, 8097, 'Shapes');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select center point or enter X,Y';
    if (this.sides === null) return `Enter number of sides, or press ENTER for ${this.lastSides}`;
    return 'Select a corner or enter X,Y';
  }

  private corners(c: Pt, corner: Pt, n: number): Pt[] {
    const r = dist(c, corner);
    const a0 = angleOf(c, corner);
    return Array.from({ length: n }, (_, i) => polar(c, r, a0 + (360 * i) / n));
  }

  point(p: Pt): void {
    if (!this.pts.length) this.pts = [p];
    else if (this.sides !== null) {
      const c = this.pts[0];
      const n = this.sides;
      this.pts = [];
      this.sides = null;
      if (dist(c, p) > 1e-12) this.create('Multi-sided shape', makeShape(this.d, this.props, this.corners(c, p, n)));
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.pts.length || this.sides !== null) return false;
    const n = Math.round(v);
    if (n < 3 || n > 1000) {
      this.host.message('The number of sides must be 3 or more');
      return true;
    }
    this.sides = this.lastSides = n;
    this.host.refresh();
    return true;
  }

  enter(): void {
    if (this.pts.length && this.sides === null) this.number(this.lastSides);
  }

  cancel(): boolean {
    this.sides = null;
    return super.cancel();
  }

  anchor(): Pt | null {
    return this.pts[0] ?? null;
  }

  protected rubber(cur: Pt): DcEntity[] {
    if (!this.pts.length || this.sides === null || dist(this.pts[0], cur) <= 0) return [];
    return [makeShape(this.d, this.props, this.corners(this.pts[0], cur, this.sides))];
  }
}

/** Polygon (8098) and splines (8128, 8129): points one after another, Enter finishes. */
export class PolyPointTool extends StepTool {
  constructor(
    host: ToolHost,
    private kind: 'polygon' | 'spline' | 'closedSpline',
  ) {
    super(host, kind === 'polygon' ? 8098 : kind === 'spline' ? 8128 : 8129, kind === 'polygon' ? 'Shapes' : 'Spline');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select first point or enter X,Y';
    const done = this.kind === 'polygon' ? 'close the polygon' : 'finish';
    return `Select next point, enter length or X,Y, or press ENTER to ${done}`;
  }

  number(v: number): boolean {
    return this.lengthNumber(v);
  }

  private make(pts: Pt[]): DcEntity | null {
    if (this.kind === 'polygon') return pts.length >= 2 ? makeShape(this.d, this.props, pts) : null;
    if (pts.length < 2) return null;
    return makeSpline(this.d, this.props, pts, this.kind === 'closedSpline' && pts.length >= 3);
  }

  enter(): void {
    const pts = this.pts.filter((p, i) => i === 0 || dist(p, this.pts[i - 1]) > 1e-12);
    this.pts = [];
    const e = pts.length >= (this.kind === 'polygon' ? 3 : 2) ? this.make(pts) : null;
    if (e) this.create(this.kind === 'polygon' ? 'Polygon' : 'Spline', e);
    this.host.refresh();
  }

  protected rubber(c: Pt): DcEntity[] {
    if (!this.pts.length) return [];
    if (this.pts.length === 1) return [makeLine(this.d, this.props, this.pts[0], c)];
    const e = this.make([...this.pts, c]);
    return e ? [e] : [];
  }
}

// ---- Text ----

/** The text options of the Text tab, ready for the entity makers. */
function newText(host: ToolHost, text: string, extra: Partial<NewText> = {}): { t: NewText; index: number; fonts: DcFont[] } {
  const ts = host.textSettings();
  const { index, fonts } = fontIndexFor(host.doc.drawing.header.fonts, ts.font);
  const t: NewText = {
    text,
    height: ts.height,
    angle: ts.angle,
    font: ts.font,
    flags: ts.flags,
    charSpacing: ts.charSpacing,
    lineSpacing: ts.lineSpacing,
    ...extra,
  };
  return { t, index, fonts };
}

/** A short upright bar where the text will go. */
function caret(ctx: CanvasRenderingContext2D, w: import('../ui/drawingWindow').DrawingWindow, p: Pt): void {
  const s = w.view.toScreen(p);
  ctx.save();
  ctx.strokeStyle = w.background === 'black' ? '#fff' : '#000';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(s.x) + 0.5, s.y - 12);
  ctx.lineTo(Math.round(s.x) + 0.5, s.y + 3);
  ctx.stroke();
  ctx.restore();
}

/** Single line text (8105): insertion point, then type the text and press Enter. */
export class TextTool extends StepTool {
  constructor(host: ToolHost) {
    super(host, 8105, 'Text');
  }

  prompt(): string {
    return this.pts.length
      ? 'Type the text and press ENTER (CTRL+ENTER starts a new line)'
      : 'Select text insertion point or enter X,Y';
  }

  takesText(): boolean {
    return this.pts.length === 1;
  }

  point(p: Pt): void {
    this.pts = [p];
    this.host.refresh();
  }

  text(s: string): void {
    if (!this.pts.length || !s) return;
    const at = this.pts[0];
    this.pts = [];
    const doc = this.host.doc;
    const { t, index, fonts } = newText(this.host, s);
    doc.add('Text', [makeText(doc.drawing, this.props, at, t, index)], fonts);
    this.host.refresh();
  }

  overlay(ctx: CanvasRenderingContext2D, w: import('../ui/drawingWindow').DrawingWindow): void {
    if (this.pts.length) caret(ctx, w, this.pts[0]);
  }
}

/** Multi line text (8106): insertion point, width to the right margin, then the text, wrapped to that width. */
export class MultiTextTool extends StepTool {
  private width: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8106, 'Text');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select text insertion point or enter X,Y';
    if (this.width === null) return 'Select the right margin or enter the width';
    return 'Type the text and press ENTER (CTRL+ENTER starts a new line)';
  }

  takesText(): boolean {
    return this.width !== null;
  }

  /** Width from the insertion point to p, measured along the text direction. */
  private widthTo(p: Pt): number {
    const a = this.host.textSettings().angle * DEG;
    const o = this.pts[0];
    return Math.abs((p.x - o.x) * Math.cos(a) + (p.y - o.y) * Math.sin(a));
  }

  point(p: Pt): void {
    if (!this.pts.length) this.pts = [p];
    else if (this.width === null) {
      const w = this.widthTo(p);
      if (w > 1e-9) this.width = w;
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.pts.length || this.width !== null || !(v > 0)) return false;
    this.width = v;
    this.host.refresh();
    return true;
  }

  text(s: string): void {
    if (!this.pts.length || this.width === null || !s) return;
    const at = this.pts[0];
    const doc = this.host.doc;
    const { t, index, fonts } = newText(this.host, s, { wrap: this.width });
    this.pts = [];
    this.width = null;
    doc.add('Multi line text', [makeText(doc.drawing, this.props, at, t, index)], fonts);
    this.host.refresh();
  }

  cancel(): boolean {
    if (this.width !== null) {
      this.width = null;
      return true;
    }
    return super.cancel();
  }

  protected rubber(c: Pt): DcEntity[] {
    if (!this.pts.length || this.width !== null) return [];
    const a = this.host.textSettings().angle * DEG;
    const o = this.pts[0];
    const w = this.widthTo(c);
    return [makeLine(this.d, this.props, o, { x: o.x + w * Math.cos(a), y: o.y + w * Math.sin(a) })];
  }

  overlay(ctx: CanvasRenderingContext2D, w: import('../ui/drawingWindow').DrawingWindow): void {
    if (this.pts.length) caret(ctx, w, this.pts[0]);
  }
}

/** Curved text (8107): insertion point, then the centre (or a typed radius), then the text. */
export class CurvedTextTool extends StepTool {
  private radius: number | null = null;
  private angle = 0;

  constructor(host: ToolHost) {
    super(host, 8107, 'Text');
  }

  prompt(): string {
    if (!this.pts.length) return 'Select text insertion point or enter X,Y';
    if (this.radius === null) return 'Select the center point, or enter the radius';
    return 'Type the text and press ENTER';
  }

  takesText(): boolean {
    return this.radius !== null;
  }

  /** Radius and text angle for a centre at c: the text stands on the circle, facing away from c. */
  private fromCenter(c: Pt): { radius: number; angle: number } {
    const o = this.pts[0];
    return { radius: dist(o, c), angle: angleOf(c, o) - 90 };
  }

  point(p: Pt): void {
    if (!this.pts.length) this.pts = [p];
    else if (this.radius === null) {
      const r = this.fromCenter(p);
      if (r.radius > 1e-9) {
        this.radius = r.radius;
        this.angle = r.angle;
      }
    }
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.pts.length || this.radius !== null || Math.abs(v) < 1e-12) return false;
    this.radius = v;
    this.angle = this.host.textSettings().angle;
    this.host.refresh();
    return true;
  }

  text(s: string): void {
    if (!this.pts.length || this.radius === null || !s) return;
    const doc = this.host.doc;
    const { t, index, fonts } = newText(this.host, s, { angle: this.angle });
    const e = makeCText(doc.drawing, this.props, this.pts[0], this.radius, t, index);
    this.pts = [];
    this.radius = null;
    doc.add('Curved text', [e], fonts);
    this.host.refresh();
  }

  cancel(): boolean {
    if (this.radius !== null) {
      this.radius = null;
      return true;
    }
    return super.cancel();
  }

  protected rubber(c: Pt): DcEntity[] {
    if (!this.pts.length) return [];
    const o = this.pts[0];
    if (this.radius === null) {
      const r = dist(o, c);
      return r > 1e-9 ? [makeCircle(this.d, this.props, c, r), makeLine(this.d, this.props, c, o)] : [];
    }
    const a = this.angle * DEG;
    const centre = { x: o.x + this.radius * Math.sin(a), y: o.y - this.radius * Math.cos(a) };
    return [makeCircle(this.d, this.props, centre, Math.abs(this.radius))];
  }

  overlay(ctx: CanvasRenderingContext2D, w: import('../ui/drawingWindow').DrawingWindow): void {
    if (this.pts.length) caret(ctx, w, this.pts[0]);
  }
}

/** Spline text (8108): the spline's points, ENTER, then the text. */
export class SplineTextTool extends StepTool {
  private done = false;

  constructor(host: ToolHost) {
    super(host, 8108, 'Text');
  }

  prompt(): string {
    if (this.done) return 'Type the text and press ENTER';
    if (!this.pts.length) return 'Select first point of the spline or enter X,Y';
    return 'Select next point, enter length or X,Y, or press ENTER to end entering the spline points';
  }

  takesText(): boolean {
    return this.done;
  }

  point(p: Pt): void {
    if (this.done) return;
    super.point(p);
  }

  number(v: number): boolean {
    return !this.done && this.lengthNumber(v);
  }

  private through(): Pt[] {
    return this.pts.filter((p, i) => i === 0 || dist(p, this.pts[i - 1]) > 1e-12);
  }

  enter(): void {
    if (this.done) return;
    if (this.through().length >= 2) this.done = true;
    else this.pts = [];
    this.host.refresh();
  }

  text(s: string): void {
    if (!this.done || !s) return;
    const doc = this.host.doc;
    const { t, index, fonts } = newText(this.host, s);
    const e = makeSpText(doc.drawing, this.props, this.through(), t, index);
    this.pts = [];
    this.done = false;
    doc.add('Spline text', [e], fonts);
    this.host.refresh();
  }

  cancel(): boolean {
    if (this.done) {
      this.done = false;
      return true;
    }
    return super.cancel();
  }

  protected rubber(c: Pt): DcEntity[] {
    const pts = this.done ? this.through() : [...this.through(), c];
    if (pts.length < 2) return [];
    return [makeSpline(this.d, this.props, pts)];
  }
}

/** Bezier points offset sideways by `off` (positive to the left of the direction of travel). */
export function offsetBezier(pts: Pt[], off: number): Pt[] {
  const n = pts.length;
  const normalAt = (i: number): Pt => {
    // Anchors use the chord between their neighbours; control points follow their anchor.
    const k = i % 3 === 0 ? i : i % 3 === 1 ? i - 1 : i + 1;
    const a = pts[Math.max(0, k - 1)];
    const b = pts[Math.min(n - 1, k + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy) || 1;
    return { x: -dy / L, y: dx / L };
  };
  return pts.map((p, i) => {
    const nrm = normalAt(i);
    return { x: p.x + nrm.x * off, y: p.y + nrm.y * off };
  });
}

/** Parallel spline text (8109): pick a spline or spline text, place the copy, then type its text. */
export class ParallelSplineTextTool extends StepTool {
  private source: Pt[] | null = null;
  private placed: Pt[] | null = null;
  private lastOffset: number | null = null;

  constructor(host: ToolHost) {
    super(host, 8109, 'Text');
  }

  prompt(): string {
    if (!this.source) return 'Select an existing spline or spline text';
    if (!this.placed) {
      const base = 'Select the new location or enter the offset distance';
      return this.lastOffset !== null ? `${base}, or press ENTER for ${fmt(this.lastOffset)}` : base;
    }
    return 'Type the text and press ENTER';
  }

  picksObjects(): boolean {
    return !this.source;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Spline || e.type === EntityType.SpText;
  }

  takesText(): boolean {
    return !!this.placed;
  }

  object(index: number): void {
    const e = this.host.doc.drawing.entities[index];
    if (!e || (e.type !== EntityType.Spline && e.type !== EntityType.SpText) || e.points.length < 4) return;
    this.source = e.points.map((p) => ({ ...p }));
    this.host.refresh();
  }

  /** Signed distance from the curve to p (positive on the left). */
  private side(p: Pt): number {
    const curve = bezierPoints(this.source!);
    let best = Infinity;
    let sign = 1;
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1];
      const b = curve[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
      const q = { x: a.x + dx * t, y: a.y + dy * t };
      const d = dist(p, q);
      if (d < best) {
        best = d;
        sign = dx * (p.y - a.y) - dy * (p.x - a.x) >= 0 ? 1 : -1;
      }
    }
    return best * sign;
  }

  private place(off: number): void {
    if (Math.abs(off) < 1e-12) return;
    this.lastOffset = Math.abs(off);
    this.placed = offsetBezier(this.source!, off);
    this.host.refresh();
  }

  point(p: Pt): void {
    if (this.source && !this.placed) this.place(this.side(p));
  }

  number(v: number): boolean {
    if (!this.source || this.placed) return false;
    const s = this.cursor && this.side(this.cursor) < 0 ? -1 : 1;
    this.place(v * s);
    return true;
  }

  enter(): void {
    if (this.source && !this.placed && this.lastOffset !== null) this.number(this.lastOffset);
  }

  text(s: string): void {
    if (!this.placed || !s) return;
    const doc = this.host.doc;
    const { t, index, fonts } = newText(this.host, s);
    const e = spTextOn(doc.drawing, this.props, this.placed, t, index);
    this.placed = null;
    this.source = null;
    doc.add('Parallel spline text', [e], fonts);
    this.host.refresh();
  }

  cancel(): boolean {
    if (this.placed) {
      this.placed = null;
      return true;
    }
    if (this.source) {
      this.source = null;
      return true;
    }
    return false;
  }

  protected rubber(c: Pt): DcEntity[] {
    if (!this.source) return [];
    const pts = this.placed ?? offsetBezier(this.source, this.side(c));
    const e = makeSpline(this.d, this.props, [pts[0], pts[pts.length - 1]]);
    const rect = rectOf(bezierPoints(pts));
    return [{ ...e, points: pts, rect, size: sizeOf(rect) } as DcEntity];
  }
}
