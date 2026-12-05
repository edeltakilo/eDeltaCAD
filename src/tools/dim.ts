/**
 * Dimension commands (Draw > Dimension and the Dimension tab), following the
 * steps in DeltaCad's manual. Each stays active after it makes a dimension.
 */
import { formatAngle, formatLength, makeDim, type NewDim } from '../edit/dims';
import { fontIndexFor } from '../edit/entities';
import type { DcEntity } from '../format/types';
import { EntityType } from '../format/types';
import { buildContext, DimType, dimensionGeometry, entityPrimitives, lineEndpoints, type Pt } from '../render/geometry';
import { circleOf } from './draw';
import type { Tool, ToolHost } from './tool';

const DEG = Math.PI / 180;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const angleOf = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x) / DEG;
const norm = (a: number) => ((a % 360) + 360) % 360;

export const DimCmd = {
  Horizontal: 8112,
  Vertical: 8113,
  Angled: 8114,
  AngledAngled: 8115,
  Arrow: 8116,
  Diameter: 8117,
  Radius: 8118,
  Angle: 8119,
  PointToPoint: 8120,
  Coordinate: 8121,
  ArcLength: 8122,
  Length: 8123,
  Area: 8124,
} as const;

abstract class DimTool implements Tool {
  readonly tab = 'Dimension';
  protected cursor: Pt | null = null;

  constructor(
    protected host: ToolHost,
    readonly id: number,
  ) {}

  abstract prompt(): string;

  protected get d() {
    return this.host.doc.drawing;
  }

  /** A dimension record from the current Dimension tab settings. */
  protected dim(n: NewDim): DcEntity {
    const s = this.host.dimSettings();
    const { index } = fontIndexFor(this.d.header.fonts, s.font);
    return makeDim(this.d, this.host.props('Dimension'), { ...s, fontIndex: index }, n);
  }

  protected create(n: NewDim): void {
    const s = this.host.dimSettings();
    const { index, fonts } = fontIndexFor(this.d.header.fonts, s.font);
    const e = makeDim(this.d, this.host.props('Dimension'), { ...s, fontIndex: index }, n);
    this.host.doc.add('Dimension', [e], fonts);
  }

  protected length(v: number): { label: string; fractional: boolean } {
    const ds = this.host.dimSettings();
    const f = formatLength(v, ds.precision);
    if (ds.leadingZero === false) f.text = f.text.replace(/^(-?)0\./, '$1.');
    return { label: f.text, fractional: f.fractional };
  }

  preview(cursor: Pt): DcEntity[] {
    this.cursor = cursor;
    const n = this.rubber(cursor);
    return n ? [this.dim(n)] : [];
  }

  protected rubber(_c: Pt): NewDim | null {
    return null;
  }
}

/** Horizontal, vertical, angled, angled-angled and point-to-point dimensions. */
export class LinearDimTool extends DimTool {
  private pts: Pt[] = [];
  private dimAngle: number | null = null;
  private extAngle: number | null = null;

  constructor(
    host: ToolHost,
    private kind: 'horizontal' | 'vertical' | 'angled' | 'angledAngled' | 'pointToPoint',
  ) {
    super(
      host,
      {
        horizontal: DimCmd.Horizontal,
        vertical: DimCmd.Vertical,
        angled: DimCmd.Angled,
        angledAngled: DimCmd.AngledAngled,
        pointToPoint: DimCmd.PointToPoint,
      }[kind],
    );
  }

  private get needsDimAngle() {
    return (this.kind === 'angled' || this.kind === 'angledAngled') && this.dimAngle === null;
  }

  private get needsExtAngle() {
    return this.kind === 'angledAngled' && this.dimAngle !== null && this.extAngle === null;
  }

  prompt(): string {
    const p2p = this.kind === 'pointToPoint';
    if (!this.pts.length) return p2p ? 'Select first end or enter X,Y' : 'Select first point or enter X,Y';
    if (this.pts.length === 1) return p2p ? 'Select second end or enter X,Y offset' : 'Select second point or enter X,Y offset';
    if (this.needsDimAngle) return 'Select line for dimension angle, or enter the angle in degrees';
    if (this.needsExtAngle) return 'Select line for extension line angle, or enter the angle in degrees';
    return 'Select text insertion point or enter X,Y offset';
  }

  anchor(): Pt | null {
    return this.pts[this.pts.length - 1] ?? null;
  }

  picksObjects(): boolean {
    return this.pts.length === 2 && (this.needsDimAngle || this.needsExtAngle);
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Line;
  }

  private setAngle(deg: number): void {
    if (this.needsDimAngle) this.dimAngle = norm(deg);
    else if (this.needsExtAngle) this.extAngle = norm(deg);
    this.host.refresh();
  }

  object(index: number): void {
    const e = this.d.entities[index];
    if (e?.type !== EntityType.Line) return;
    const [a, b] = lineEndpoints(e);
    this.setAngle(angleOf(a, b));
  }

  number(v: number): boolean {
    if (this.pts.length !== 2 || !(this.needsDimAngle || this.needsExtAngle)) return false;
    this.setAngle(v);
    return true;
  }

  point(p: Pt): void {
    if (this.pts.length < 2) {
      this.pts.push(p);
      this.host.refresh();
      return;
    }
    if (this.needsDimAngle || this.needsExtAngle) {
      // A point gives the angle from the second point.
      if (dist(this.pts[1], p) > 1e-12) this.setAngle(angleOf(this.pts[1], p));
      return;
    }
    const n = this.make(p);
    this.reset();
    if (n) this.create(n);
    this.host.refresh();
  }

  private reset(): void {
    this.pts = [];
    this.dimAngle = null;
    this.extAngle = null;
  }

  cancel(): boolean {
    if (!this.pts.length) return false;
    this.reset();
    return true;
  }

  private angles(): [number, number] {
    const [a, b] = this.pts;
    switch (this.kind) {
      case 'horizontal':
        return [0, 90];
      case 'vertical':
        return [90, 0];
      case 'pointToPoint': {
        const t = angleOf(a, b);
        return [t, t + 90];
      }
      case 'angled':
        return [this.dimAngle ?? 0, (this.dimAngle ?? 0) + 90];
      case 'angledAngled':
        return [this.dimAngle ?? 0, this.extAngle ?? (this.dimAngle ?? 0) + 90];
    }
  }

  private make(t: Pt): NewDim | null {
    if (this.pts.length < 2) return null;
    const [a, b] = this.pts;
    const [da, ea] = this.angles();
    const kind =
      this.kind === 'horizontal'
        ? DimType.Horizontal
        : this.kind === 'vertical'
          ? DimType.Vertical
          : this.kind === 'angledAngled'
            ? DimType.AngledAngled
            : DimType.Angled;
    const g = dimensionGeometry([a.x, a.y, b.x, b.y, t.x, t.y, 10, norm(da), norm(ea)]);
    const value = dist(g.dimA, g.dimB);
    const p2p = this.kind === 'pointToPoint';
    return { kind, a, b, text: t, dimAngle: da, extAngle: ea, ...this.length(value), extA: !p2p, extB: !p2p };
  }

  protected rubber(c: Pt): NewDim | null {
    if (this.pts.length === 1) {
      const a = this.pts[0];
      if (dist(a, c) < 1e-12) return null;
      // Show the dimension with its text halfway along while the second point is chosen.
      const save = this.pts;
      this.pts = [a, c];
      const n = this.kind === 'angled' || this.kind === 'angledAngled' ? null : this.make({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 });
      this.pts = save;
      return n;
    }
    if (this.pts.length === 2 && !this.needsDimAngle && !this.needsExtAngle) return this.make(c);
    return null;
  }
}

/** Text pointer arrow and X,Y coordinate dimension: arrow head, other end, text location. */
export class LeaderDimTool extends DimTool {
  private pts: Pt[] = [];
  private offsets: { end: Pt; text: Pt } | null = null;
  private pending: NewDim | null = null;

  constructor(
    host: ToolHost,
    private coordinate: boolean,
  ) {
    super(host, coordinate ? DimCmd.Coordinate : DimCmd.Arrow);
  }

  prompt(): string {
    if (this.pending) return 'Enter text';
    const enter = this.offsets ? `, or press ENTER to use the offset from the last ${this.coordinate ? 'X,Y dimension' : 'arrow drawn'}` : '';
    if (!this.pts.length) return this.coordinate ? 'Select X,Y point or enter X,Y' : 'Select arrow head location or enter X,Y';
    if (this.pts.length === 1) return `Select other end of arrow or enter X,Y offset${enter}`;
    return `Select text location or enter X,Y offset${enter}`;
  }

  anchor(): Pt | null {
    return this.pts[this.pts.length - 1] ?? null;
  }

  takesText(): boolean {
    return !!this.pending;
  }

  text(s: string): void {
    const n = this.pending;
    this.pending = null;
    if (n && s.length) this.create({ ...n, label: s });
    this.host.refresh();
  }

  enter(): void {
    if (this.pending) return this.text('');
    if (!this.offsets) return;
    if (this.pts.length === 1) this.point(add(this.pts[0], this.offsets.end));
    else if (this.pts.length === 2) this.point(add(this.pts[1], this.offsets.text));
  }

  point(p: Pt): void {
    if (this.pending) return;
    this.pts.push(p);
    if (this.pts.length === 3) {
      const [a, b, t] = this.pts;
      this.offsets = { end: sub(b, a), text: sub(t, b) };
      this.pts = [];
      const n = this.make(a, b, t);
      if (this.coordinate) this.create(n);
      else this.pending = n;
    }
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.pts.length && !this.pending) return false;
    this.pts = [];
    this.pending = null;
    return true;
  }

  private make(a: Pt, b: Pt, t: Pt): NewDim {
    const kind = this.coordinate ? DimType.Coordinate : DimType.Arrow;
    let label = '';
    let fractional = false;
    if (this.coordinate) {
      const x = this.length(a.x);
      const y = this.length(a.y);
      label = `${x.label}, ${y.label}`;
      fractional = x.fractional || y.fractional;
    }
    return { kind, a, b, text: t, dimAngle: 0, extAngle: 0, label, fractional, extA: false, extB: false };
  }

  protected rubber(c: Pt): NewDim | null {
    if (this.pending || !this.pts.length) return null;
    const [a, b] = this.pts.length === 1 ? [this.pts[0], c] : this.pts;
    const n = this.make(a, b, this.pts.length === 1 ? c : c);
    return this.coordinate ? n : { ...n, label: this.pts.length === 2 ? 'Text' : '' };
  }
}

/** Diameter and radius dimensions: pick a circle or arc, then the text location. */
export class CircleDimTool extends DimTool {
  private circle: { c: Pt; r: number } | null = null;

  constructor(
    host: ToolHost,
    private diameter: boolean,
  ) {
    super(host, diameter ? DimCmd.Diameter : DimCmd.Radius);
  }

  prompt(): string {
    if (!this.circle) return this.diameter ? 'Select circle' : 'Select arc';
    return 'Select text location or enter X,Y';
  }

  picksObjects(): boolean {
    return !this.circle;
  }

  accepts(e: DcEntity): boolean {
    return !!circleOf(e);
  }

  object(index: number): void {
    this.circle = circleOf(this.d.entities[index]);
    this.host.refresh();
  }

  point(p: Pt): void {
    if (!this.circle) return;
    const n = this.make(p);
    this.circle = null;
    this.create(n);
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.circle) return false;
    this.circle = null;
    return true;
  }

  private make(t: Pt): NewDim {
    const { c, r } = this.circle!;
    const ang = dist(c, t) > 1e-12 ? angleOf(c, t) : 0;
    const u = { x: Math.cos(ang * DEG), y: Math.sin(ang * DEG) };
    const s = this.host.dimSettings();
    const v = this.length(this.diameter ? 2 * r : r);
    const extra = this.diameter ? s.diameterSuffix : s.radiusSuffix;
    const before = this.diameter ? s.diameterBefore : s.radiusBefore;
    const label = before ? `${extra.trim()} ${v.label}` : v.label + extra;
    const a = this.diameter ? { x: c.x - u.x * r, y: c.y - u.y * r } : c;
    const b = { x: c.x + u.x * r, y: c.y + u.y * r };
    return {
      kind: this.diameter ? DimType.Diameter : DimType.Radius,
      a,
      b,
      text: t,
      dimAngle: ang,
      extAngle: ang + 90,
      label,
      fractional: v.fractional,
      extA: false,
      extB: false,
    };
  }

  protected rubber(c: Pt): NewDim | null {
    return this.circle ? this.make(c) : null;
  }
}

/** Angle dimension: two lines picked counter-clockwise, then the text location. */
export class AngleDimTool extends DimTool {
  private lines: { a: Pt; b: Pt; dir: number }[] = [];
  private swapped = false;

  constructor(host: ToolHost) {
    super(host, DimCmd.Angle);
  }

  prompt(): string {
    if (!this.lines.length) return 'Select first line';
    if (this.lines.length === 1) return 'Select second line';
    return 'Select text location or enter X,Y, or press ENTER to swap the direction';
  }

  picksObjects(): boolean {
    return this.lines.length < 2;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Line;
  }

  object(index: number, at: Pt): void {
    const e = this.d.entities[index];
    if (e?.type !== EntityType.Line || this.lines.length >= 2) return;
    const [p, q] = lineEndpoints(e);
    // The angle is that of the end nearest the pick.
    const [far, near] = dist(at, p) < dist(at, q) ? [q, p] : [p, q];
    this.lines.push({ a: far, b: near, dir: angleOf(far, near) });
    this.host.refresh();
  }

  enter(): void {
    if (this.lines.length === 2) {
      this.swapped = !this.swapped;
      this.host.refresh();
    }
  }

  cancel(): boolean {
    if (!this.lines.length) return false;
    this.lines = [];
    this.swapped = false;
    return true;
  }

  private vertex(): Pt | null {
    const [l1, l2] = this.lines;
    const d1 = sub(l1.b, l1.a);
    const d2 = sub(l2.b, l2.a);
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-12) return null;
    const s = ((l2.a.x - l1.a.x) * d2.y - (l2.a.y - l1.a.y) * d2.x) / den;
    return { x: l1.a.x + s * d1.x, y: l1.a.y + s * d1.y };
  }

  private make(t: Pt): NewDim | null {
    if (this.lines.length < 2) return null;
    const v = this.vertex();
    if (!v) return null;
    let a0 = norm(this.lines[0].dir);
    let a1 = norm(this.lines[1].dir);
    if (this.swapped) [a0, a1] = [a1, a0];
    const sweep = norm(a1 - a0);
    return {
      kind: DimType.Angle,
      a: v,
      b: v,
      text: t,
      dimAngle: a0,
      extAngle: a1,
      label: formatAngle(sweep, this.host.dimSettings().anglePrecision ?? this.host.dimSettings().precision),
      extA: false,
      extB: false,
    };
  }

  point(p: Pt): void {
    if (this.lines.length < 2) return;
    const n = this.make(p);
    this.lines = [];
    this.swapped = false;
    if (n) this.create(n);
    this.host.refresh();
  }

  protected rubber(c: Pt): NewDim | null {
    return this.make(c);
  }
}

/** Arc length dimension: pick an arc, then the text location. */
export class ArcLengthDimTool extends DimTool {
  private arc: { c: Pt; r: number; a0: number; a1: number } | null = null;

  constructor(host: ToolHost) {
    super(host, DimCmd.ArcLength);
  }

  prompt(): string {
    return this.arc ? 'Select text location or enter X,Y' : 'Select an arc';
  }

  picksObjects(): boolean {
    return !this.arc;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Arc && !!circleOf(e);
  }

  object(index: number): void {
    const e = this.d.entities[index];
    if (e?.type !== EntityType.Arc) return;
    const c = circleOf(e);
    if (!c) return;
    this.arc = { ...c, a0: norm(angleOf(e.center, e.start)), a1: norm(angleOf(e.center, e.end)) };
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.arc) return false;
    this.arc = null;
    return true;
  }

  private make(t: Pt): NewDim | null {
    const k = this.arc;
    if (!k) return null;
    const sweep = norm(k.a1 - k.a0) || 360;
    return {
      kind: DimType.ArcLength,
      a: k.c,
      b: k.c,
      text: t,
      dimAngle: k.a0,
      extAngle: k.a1,
      ...this.length(k.r * sweep * DEG),
      extA: false,
      extB: false,
    };
  }

  point(p: Pt): void {
    const n = this.make(p);
    if (!n) return;
    this.arc = null;
    this.create(n);
    this.host.refresh();
  }

  protected rubber(c: Pt): NewDim | null {
    return this.make(c);
  }
}

/** Length of an object's outline, in drawing units. */
export function objectLength(e: DcEntity, host: ToolHost): number {
  const c = circleOf(e);
  if (c && e.type === EntityType.Ellipse) return 2 * Math.PI * c.r;
  if (c && e.type === EntityType.Arc) {
    const sweep = norm(angleOf(e.center, e.end) - angleOf(e.center, e.start)) || 360;
    return c.r * sweep * DEG;
  }
  let total = 0;
  for (const p of entityPrimitives(e, buildContext(host.doc.drawing))) {
    if (p.kind === 'pathText' && e.type === EntityType.SpText) {
      for (let i = 1; i < p.path.length; i++) total += dist(p.path[i - 1], p.path[i]);
      continue;
    }
    if (p.kind !== 'stroke' && p.kind !== 'fill') continue;
    const pts = p.kind === 'stroke' && !p.closed ? p.pts : [...p.pts, p.pts[0]];
    for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  }
  return total;
}

/** Area enclosed by an object's outline. */
export function objectArea(e: DcEntity, host: ToolHost): number {
  const c = circleOf(e);
  if (c && e.type === EntityType.Ellipse) return Math.PI * c.r * c.r;
  let area = 0;
  for (const p of entityPrimitives(e, buildContext(host.doc.drawing))) {
    if (p.kind !== 'stroke' && p.kind !== 'fill') continue;
    let s = 0;
    for (let i = 0; i < p.pts.length; i++) {
      const a = p.pts[i];
      const b = p.pts[(i + 1) % p.pts.length];
      s += a.x * b.y - b.x * a.y;
    }
    area += Math.abs(s) / 2;
  }
  return area;
}

/** Length and area of an object: pick it, then the arrow end, then the text location. */
export class MeasureDimTool extends DimTool {
  private target: { at: Pt; value: number } | null = null;
  private end: Pt | null = null;

  constructor(
    host: ToolHost,
    private area: boolean,
  ) {
    super(host, area ? DimCmd.Area : DimCmd.Length);
  }

  prompt(): string {
    if (!this.target) return 'Select the object';
    if (!this.end) return 'Select the arrow end location or enter X,Y';
    return 'Select the dimension text location or enter X,Y offset';
  }

  anchor(): Pt | null {
    return this.end ?? this.target?.at ?? null;
  }

  picksObjects(): boolean {
    return !this.target;
  }

  accepts(e: DcEntity): boolean {
    return e.type !== EntityType.Text && e.type !== EntityType.Dimension && e.type !== EntityType.Point;
  }

  object(index: number, at: Pt): void {
    const e = this.d.entities[index];
    if (!e) return;
    this.target = { at, value: this.area ? objectArea(e, this.host) : objectLength(e, this.host) };
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.target) return false;
    this.target = null;
    this.end = null;
    return true;
  }

  private make(b: Pt, t: Pt): NewDim | null {
    const k = this.target;
    if (!k) return null;
    return {
      kind: this.area ? DimType.Area : DimType.Length,
      a: k.at,
      b,
      text: t,
      dimAngle: 0,
      extAngle: 0,
      ...this.length(k.value),
      extA: false,
      extB: false,
    };
  }

  point(p: Pt): void {
    if (!this.target) return;
    if (!this.end) {
      this.end = p;
      this.host.refresh();
      return;
    }
    const n = this.make(this.end, p);
    this.target = null;
    this.end = null;
    if (n) this.create(n);
    this.host.refresh();
  }

  protected rubber(c: Pt): NewDim | null {
    if (!this.target) return null;
    return this.end ? this.make(this.end, c) : this.make(c, c);
  }
}

