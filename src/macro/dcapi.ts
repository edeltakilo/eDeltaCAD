/**
 * DeltaCad's macro functions (dcCreateLine, dcGetFirstObject, ...), working on
 * the open drawings. Every change a macro makes to a drawing becomes one undo
 * step, "Macro", when the macro ends.
 */
import { layerIsOn, setLayerOn, type DrawingDocument } from '../document';
import {
  colorFor,
  fontIndexFor,
  makeArc,
  makeBox,
  makeCircle,
  makeCText,
  makeLine,
  makePoint,
  makeRotatedEllipse,
  makeShape,
  makeSpline,
  makeSpText,
  makeText,
  mirrorAcross,
  rectOf,
  rotationAbout,
  scaleAbout,
  sizeOf,
  transformEntity,
  translation,
  withBounds,
  type NewProps,
  type Similarity,
} from '../edit/entities';
import { makeDim } from '../edit/dims';
import type { DcColor, DcDrawing, DcEntity, DcInsertEntity, DcView } from '../format/types';
import { EntityType } from '../format/types';
import { PALETTE_BGR } from '../format/writer';
import { bezierPoints, type Bounds, type Pt } from '../render/geometry';
import { fontsFromDrawing, type FontInfo } from '../render/renderer';
import { objectArea, objectLength } from '../tools/dim';
import type { Clipboard } from '../tools/select';
import type { ToolHost } from '../tools/tool';
import type { DrawingWindow } from '../ui/drawingWindow';
import { UNITS, unitsIndex } from '../ui/drawingOptions';
import { MAX_LAYERS } from '../ui/layers';
import { newRegion } from '../ui/printing';
import type { Toolbar } from '../ui/toolbar';
import { addSymbol, deleteSymbol, newSymbolFile, symbolClipboard } from '../ui/symbolEdit';
import { BasicError } from './parser';
import { BArr, bround, toBool, toNum, toStr, type Ref } from './runtime';

/** What the macro functions need from the application. */
export interface MacroAppHost {
  readonly toolbar: Toolbar;
  windows(): DrawingWindow[];
  active(): DrawingWindow | null;
  activate(w: DrawingWindow): void;
  basePoint: Pt | null;
  clipboard: Clipboard | null;
  refresh(): void;
  newDrawing(template: string): Promise<DrawingWindow | null>;
  openDrawing(name: string): Promise<DrawingWindow | null>;
  closeWindow(w: DrawingWindow, ask: boolean): Promise<void>;
  save(doc: DrawingDocument, saveAs: boolean, name?: string): Promise<boolean>;
  print(kind: 'dialog' | 'direct' | 'preview'): Promise<void>;
  windowMode(w: DrawingWindow, mode: number): void;
  readInput(s: string): number;
  pickTolerance(w: DrawingWindow): number;
  setCopyMode(on: boolean): void;
  copyMode(): boolean;
  /** Save the window as shown to a BMP or JPG file (Windows version only). */
  exportScreen?(w: DrawingWindow, path: string, kind: 'bmp' | 'jpg', dpi: number): Promise<void>;
  /** Run a command line (Windows version only). */
  execute?(command: string, wait: boolean): Promise<void>;
}

const DC = { None: 0, Point: 1, Line: 2, Spline: 3, Circle: 4, Shape: 5, Text: 6, Dimension: 7, Group: 8, Picture: 9, CText: 10, SPText: 11 };

/** Macro object types of the stored entity types. */
function macroType(e: DcEntity): number {
  switch (e.type) {
    case EntityType.Point:
      return DC.Point;
    case EntityType.Line:
      return DC.Line;
    case EntityType.Spline:
      return DC.Spline;
    case EntityType.Ellipse:
    case EntityType.Arc:
    case EntityType.RotatedEllipse:
    case EntityType.RotatedArc:
      return DC.Circle;
    case EntityType.Box:
    case EntityType.Shape:
      return DC.Shape;
    case EntityType.Text:
      return DC.Text;
    case EntityType.Dimension:
      return DC.Dimension;
    case EntityType.Insert:
      return DC.Group;
    case EntityType.Picture:
      return DC.Picture;
    case EntityType.CText:
      return DC.CText;
    case EntityType.SpText:
      return DC.SPText;
  }
  return DC.None;
}

const DEG = Math.PI / 180;
const TABS: Record<string, string> = { line: 'Line', circle: 'Circle', shapes: 'Shapes', spline: 'Spline' };

function colorIndex(c: DcColor): number {
  if (c.kind === 'index') return c.value & 15;
  const i = PALETTE_BGR.indexOf(c.value & 0xffffff);
  if (i >= 0) return i;
  // Nearest palette colour.
  let best = 0;
  let bestD = Infinity;
  PALETTE_BGR.forEach((p, k) => {
    const d = [0, 8, 16].reduce((s, sh) => s + (((p >> sh) & 255) - ((c.value >> sh) & 255)) ** 2, 0);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  });
  return best;
}

/** The style text DeltaCad uses for a font: Regular, Bold, Italic or Bold Italic. */
const styleOf = (f: FontInfo) => (f.bold ? (f.italic ? 'Bold Italic' : 'Bold') : f.italic ? 'Italic' : 'Regular');
const fontOf = (face: string, style: string): FontInfo => ({ face: face || 'Arial', bold: /bold/i.test(style), italic: /italic/i.test(style) });

function set(r: Ref | undefined, v: unknown): void {
  r?.set(v);
}

/** Read `count` numbers starting at an array element (or the first element of a whole array). */
function readArray(r: Ref | undefined, count: number): number[] {
  if (!r) throw new BasicError('An array of points is needed');
  let arr: BArr;
  let start: number;
  if (r.arr) {
    arr = r.arr;
    start = r.flat!;
  } else {
    const v = r.get();
    if (!(v instanceof BArr)) throw new BasicError('Type mismatch: an array of points is needed');
    arr = v;
    start = 0;
  }
  if (start + count > arr.data.length) throw new BasicError(`Subscript out of range: the array holds fewer than ${count / 2} points`);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(toNum(arr.data[start + i]));
  return out;
}

function writeArray(r: Ref | undefined, values: number[]): void {
  if (!r) return;
  let arr: BArr;
  let start: number;
  if (r.arr) {
    arr = r.arr;
    start = r.flat!;
  } else {
    const v = r.get();
    if (!(v instanceof BArr)) {
      // A plain variable gets the first value, as the original wrote through the pointer.
      if (values.length) r.set(values[0]);
      return;
    }
    arr = v;
    start = 0;
  }
  if (start + values.length > arr.data.length) throw new BasicError('Subscript out of range: the array is too small for the object points');
  values.forEach((x, i) => (arr.data[start + i] = arr.type === 'variant' ? x : x));
}

const pairs = (v: number[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push({ x: v[i], y: v[i + 1] });
  return out;
};

const flat = (pts: Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);

interface SavedParms {
  props: [string, { color: number; lineType: number; lineWeight: number }][];
  toggles: [string, boolean][];
  text: Toolbar['text'];
  dim: Toolbar['dim'];
  arrowsIn: boolean;
  pointWeight: number;
}

export class DcApi {
  /** Documents this run has changed (each gets one undo step at the end). */
  private touched = new Set<DrawingDocument>();
  /** The object list being walked by dcGetFirstObject and friends. */
  private list: { doc: DrawingDocument; group: number | null; indices: number[]; pos: number; selected: boolean } | null = null;
  private current: { doc: DrawingDocument; group: number | null; index: number } | null = null;
  private groupNames: string[] = [];
  private groupPos = 0;
  private saved: SavedParms | null = null;
  private alwaysHoriz = false;
  /** Display updates: false while the macro has turned them off. */
  displayOn = true;
  /** Called to show changes: redraw now and let the browser paint. */
  constructor(
    private host: MacroAppHost,
    private frame: () => Promise<void>,
  ) {}

  // -------------------------------------------------------------- plumbing

  private win(): DrawingWindow {
    const w = this.host.active();
    if (!w) throw new BasicError('No drawing is open');
    return w;
  }

  private doc(): DrawingDocument {
    const d = this.win().doc;
    if (!this.touched.has(d)) {
      d.beginBatch('Macro');
      this.touched.add(d);
    }
    return d;
  }

  private get dwg(): DcDrawing {
    return this.doc().drawing;
  }

  /** Redraw every changed drawing. */
  publish(): void {
    for (const d of this.touched) d.publish();
    this.host.refresh();
  }

  /** The macro has ended: each changed drawing gets one undo step. */
  finish(): void {
    for (const d of this.touched) d.endBatch();
    this.touched.clear();
    this.host.refresh();
  }

  /** Time to let the browser paint (called every few milliseconds while a macro runs). */
  idle(): void {
    if (this.displayOn) this.publish();
  }

  private props(kind: string): NewProps {
    const p = this.host.toolbar.props.get(TABS[kind] ?? kind) ?? { color: 0, lineType: 0, lineWeight: 1 };
    return { ...p, layer: this.dwg.header.currentLayer };
  }

  private add(...ents: DcEntity[]): boolean {
    const d = this.doc();
    d.commit('Macro', [...d.drawing.entities, ...ents], { selection: d.selection });
    return true;
  }

  private layerIndex(name: unknown): number {
    const n = toStr(name).trim().toLowerCase();
    return this.dwg.header.layers.findIndex((l) => l.name.text.toLowerCase() === n);
  }

  private layerName(d: DcDrawing, i: number): string {
    return d.header.layers[i]?.name.text ?? '';
  }

  private textNew(text: string): { font: FontInfo; height: number; angle: number; flags: number; charSpacing: number; lineSpacing: number; text: string } {
    const t = this.host.toolbar.text;
    return {
      text,
      font: fontOf(t.font, t.style),
      height: parseFloat(t.height) || 12,
      angle: t.angle,
      flags: t.flags,
      charSpacing: t.charSpacing,
      lineSpacing: t.lineSpacing,
    };
  }

  private textProps(): NewProps {
    return { ...this.props('Text'), lineType: 0, lineWeight: 0 };
  }

  // -------------------------------------------------------------- object creation

  dccreatepoint(x: unknown, y: unknown): boolean {
    const t = this.host.toolbar;
    const p = this.props('Point');
    const perm = !!t.toggles.get('perm');
    return this.add(makePoint(this.dwg, { ...p, lineType: perm ? 1 : 0, lineWeight: t.pointWeight }, { x: toNum(x), y: toNum(y) }));
  }

  dccreateline(xa: unknown, ya: unknown, xb: unknown, yb: unknown): boolean {
    const p = this.props('line');
    // Lines are never filled or hatched.
    if (p.lineType > 8) p.lineType = 0;
    return this.add(makeLine(this.dwg, p, { x: toNum(xa), y: toNum(ya) }, { x: toNum(xb), y: toNum(yb) }));
  }

  dccreatespline(pt: Ref, n: unknown, closed: unknown): boolean {
    const num = bround(toNum(n));
    if (num < 2) return false;
    const pts = pairs(readArray(pt, num * 2));
    const p = this.props('spline');
    return this.add(makeSpline(this.dwg, p, pts, toBool(closed)));
  }

  dccreatecircle(x: unknown, y: unknown, r: unknown): boolean {
    const rad = Math.abs(toNum(r));
    if (!(rad > 0)) return false;
    return this.add(makeCircle(this.dwg, this.props('circle'), { x: toNum(x), y: toNum(y) }, rad));
  }

  dccreatecircleex(cx: unknown, cy: unknown, xa: unknown, ya: unknown, xb: unknown, yb: unknown, hrad: unknown, wrad: unknown, angle: unknown, arrow: unknown): boolean {
    const c = { x: toNum(cx), y: toNum(cy) };
    const a = { x: toNum(xa), y: toNum(ya) };
    const b = { x: toNum(xb), y: toNum(yb) };
    const hr = Math.abs(toNum(hrad));
    const wr = Math.abs(toNum(wrad));
    const ang = toNum(angle);
    if (!(hr > 0) || !(wr > 0)) return false;
    const p = this.props('circle');
    const full = Math.hypot(a.x - b.x, a.y - b.y) < 1e-12;
    let e: DcEntity;
    if (Math.abs(hr - wr) < 1e-12) {
      if (full) e = makeCircle(this.dwg, p, c, wr);
      else {
        const a0 = Math.atan2(a.y - c.y, a.x - c.x) / DEG;
        const a1 = Math.atan2(b.y - c.y, b.x - c.x) / DEG;
        e = makeArc(this.dwg, p, c, wr, a0, a1);
      }
    } else if (full) e = makeRotatedEllipse(this.dwg, p, c, wr, hr, ang);
    else {
      // Elliptical arc: an arc of the unit circle, stretched and turned.
      const cs = Math.cos(ang * DEG);
      const sn = Math.sin(ang * DEG);
      const local = (q: Pt) => {
        const dx = q.x - c.x;
        const dy = q.y - c.y;
        return Math.atan2((-dx * sn + dy * cs) / hr, (dx * cs + dy * sn) / wr) / DEG;
      };
      const arc = makeArc(this.dwg, p, c, 1, local(a), local(b)) as Extract<DcEntity, { type: 0x09 }>;
      const at = (t: number) => ({ x: c.x + wr * Math.cos(t * DEG) * cs - hr * Math.sin(t * DEG) * sn, y: c.y + wr * Math.cos(t * DEG) * sn + hr * Math.sin(t * DEG) * cs });
      e = withBounds(this.dwg, {
        ...arc,
        type: EntityType.RotatedArc,
        rx: wr,
        ry: hr,
        start: at(local(a)),
        end: at(local(a) + arc.angle),
        cos: cs,
        sin: sn,
      } as DcEntity);
    }
    const ar = bround(toNum(arrow));
    if (ar === 2 && 'start' in e) e = { ...e, i: 1 } as DcEntity;
    return this.add(e);
  }

  dccreatebox(l: unknown, b: unknown, r: unknown, t: unknown): boolean {
    return this.add(makeBox(this.dwg, this.props('shapes'), { x: toNum(l), y: toNum(t) }, { x: toNum(r), y: toNum(b) }));
  }

  dccreatetriangle(xa: unknown, ya: unknown, xb: unknown, yb: unknown, xc: unknown, yc: unknown): boolean {
    const pts = pairs([xa, ya, xb, yb, xc, yc].map(toNum));
    return this.add(makeShape(this.dwg, this.props('shapes'), pts));
  }

  dccreateshape(pt: Ref, n: unknown): boolean {
    const num = bround(toNum(n));
    if (num < 2) return false;
    return this.add(makeShape(this.dwg, this.props('shapes'), pairs(readArray(pt, num * 2))));
  }

  private withFont(t: { font: FontInfo }): number {
    const d = this.doc();
    const r = fontIndexFor(d.drawing.header.fonts, t.font);
    if (r.fonts !== d.drawing.header.fonts) d.drawing.header = { ...d.drawing.header, fonts: r.fonts };
    return r.index;
  }

  dccreatetext(x: unknown, y: unknown, w: unknown, c: unknown): boolean {
    const t = this.textNew(toStr(c).replace(/\r?\n/g, '\r\n'));
    const wrap = toNum(w);
    const fi = this.withFont(t);
    return this.add(makeText(this.dwg, this.textProps(), { x: toNum(x), y: toNum(y) }, { ...t, wrap: wrap > 0 ? wrap : undefined }, fi));
  }

  dccreatectext(x: unknown, y: unknown, r: unknown, c: unknown): boolean {
    const t = this.textNew(toStr(c));
    const fi = this.withFont(t);
    return this.add(makeCText(this.dwg, this.textProps(), { x: toNum(x), y: toNum(y) }, toNum(r), t, fi));
  }

  dccreatesptext(pt: Ref, n: unknown, c: unknown): boolean {
    const num = bround(toNum(n));
    if (num < 2) return false;
    const t = this.textNew(toStr(c));
    const fi = this.withFont(t);
    return this.add(makeSpText(this.dwg, this.textProps(), pairs(readArray(pt, num * 2)), t, fi));
  }

  dccreatedim(xa: unknown, ya: unknown, xb: unknown, yb: unknown, xt: unknown, yt: unknown, aa: unknown, ea: unknown, dimtype: unknown, extline: unknown, c: unknown): boolean {
    const tb = this.host.toolbar;
    const font = fontOf(tb.dim.font, tb.dim.style);
    const fi = this.withFont({ font });
    const ext = bround(toNum(extline));
    const e = makeDim(
      this.dwg,
      { ...this.props('Dimension'), lineType: 0, lineWeight: 0 },
      { precision: tb.dimPrecision, arrowsIn: tb.arrowsIn, font, fontIndex: fi, height: tb.dim.height },
      {
        kind: Math.max(0, Math.min(7, bround(toNum(dimtype)))),
        a: { x: toNum(xa), y: toNum(ya) },
        b: { x: toNum(xb), y: toNum(yb) },
        text: { x: toNum(xt), y: toNum(yt) },
        dimAngle: toNum(aa),
        extAngle: toNum(ea),
        label: toStr(c),
        extA: (ext & 1) !== 0,
        extB: (ext & 2) !== 0,
      },
    );
    return this.add(e);
  }

  // -------------------------------------------------------------- display

  dcupdatedisplay(on: unknown): Promise<void> | void {
    this.displayOn = toBool(on);
    if (this.displayOn) {
      this.publish();
      return this.frame();
    }
  }

  dcerasetemppoints(): void {
    const d = this.doc();
    const keep = d.drawing.entities.filter((e) => !(e.type === EntityType.Point && e.lineType === 0));
    if (keep.length !== d.drawing.entities.length) d.commit('Macro', keep);
  }

  // -------------------------------------------------------------- parameters

  dcsaveallparms(): void {
    const t = this.host.toolbar;
    this.saved = {
      props: [...t.props].map(([k, v]) => [k, { ...v }]),
      toggles: [...t.toggles],
      text: { ...t.text },
      dim: { ...t.dim },
      arrowsIn: t.arrowsIn,
      pointWeight: t.pointWeight,
    };
  }

  dcrestoreallparms(): void {
    const s = this.saved;
    if (!s) return;
    const t = this.host.toolbar;
    for (const [k, v] of s.props) t.props.set(k, { ...v });
    for (const [k, v] of s.toggles) t.toggles.set(k, v);
    t.text = { ...s.text };
    t.dim = { ...s.dim };
    t.arrowsIn = s.arrowsIn;
    t.pointWeight = s.pointWeight;
    t.render();
  }

  private setTab(tab: string, c: unknown, lt: unknown, lw: unknown, fills: boolean): void {
    const t = this.host.toolbar;
    let type = bround(toNum(lt));
    if (!fills && type > 8) type = 0;
    t.props.set(tab, { color: bround(toNum(c)) & 15, lineType: Math.max(0, type), lineWeight: Math.max(0, Math.min(4, bround(toNum(lw)))) });
    t.render();
  }

  private getTab(tab: string, a: Ref, b: Ref, c: Ref): void {
    const p = this.host.toolbar.props.get(tab)!;
    set(a, p.color);
    set(b, p.lineType);
    set(c, p.lineWeight);
  }

  dcsetpointparms(c: unknown, perm: unknown): void {
    const t = this.host.toolbar;
    const p = t.props.get('Point')!;
    t.props.set('Point', { ...p, color: bround(toNum(c)) & 15 });
    const on = toBool(perm);
    t.toggles.set('perm', on);
    t.toggles.set('temp', !on);
    t.render();
  }
  dcgetpointparms(a: Ref, b: Ref): void {
    const t = this.host.toolbar;
    set(a, t.props.get('Point')!.color);
    set(b, !!t.toggles.get('perm'));
  }
  dcsetlineparms(c: unknown, lt: unknown, lw: unknown): void {
    this.setTab('Line', c, lt, lw, false);
  }
  dcsetcircleparms(c: unknown, lt: unknown, lw: unknown): void {
    this.setTab('Circle', c, lt, lw, true);
  }
  dcsetshapesparms(c: unknown, lt: unknown, lw: unknown): void {
    this.setTab('Shapes', c, lt, lw, true);
  }
  dcsetsplineparms(c: unknown, lt: unknown, lw: unknown): void {
    // The original accepts a fill for splines too (Spiral.bas draws a filled one).
    this.setTab('Spline', c, lt, lw, true);
  }
  dcgetlineparms(a: Ref, b: Ref, c: Ref): void {
    this.getTab('Line', a, b, c);
  }
  dcgetcircleparms(a: Ref, b: Ref, c: Ref): void {
    this.getTab('Circle', a, b, c);
  }
  dcgetshapesparms(a: Ref, b: Ref, c: Ref): void {
    this.getTab('Shapes', a, b, c);
  }
  dcgetsplineparms(a: Ref, b: Ref, c: Ref): void {
    this.getTab('Spline', a, b, c);
  }

  dcsettextparms(c: unknown, name: unknown, style: unknown, angle: unknown, height: unknown, flags: unknown, xchar: unknown, xline: unknown): void {
    const t = this.host.toolbar;
    const p = t.props.get('Text')!;
    t.props.set('Text', { ...p, color: bround(toNum(c)) & 15 });
    const f = bround(toNum(flags));
    // Macro flags are the stored insertion and justification bits halved.
    t.text = {
      ...t.text,
      font: toStr(name) || t.text.font,
      style: toStr(style) || 'Regular',
      angle: toNum(angle),
      height: String(toNum(height) || 12),
      flags: (f & 0x3f) * 2,
      charSpacing: toNum(xchar),
      lineSpacing: toNum(xline),
    };
    t.render();
  }

  dcgettextparms(c: Ref, name: Ref, style: Ref, angle: Ref, height: Ref, flags: Ref, xchar: Ref, xline: Ref): void {
    const t = this.host.toolbar;
    set(c, t.props.get('Text')!.color);
    set(name, t.text.font);
    set(style, t.text.style);
    set(angle, t.text.angle);
    set(height, parseFloat(t.text.height) || 12);
    set(flags, t.text.flags >> 1);
    set(xchar, t.text.charSpacing);
    set(xline, t.text.lineSpacing);
  }

  dcsetdimparms(c: unknown, name: unknown, style: unknown, height: unknown, inOut: unknown, horiz: unknown): void {
    const t = this.host.toolbar;
    const p = t.props.get('Dimension')!;
    t.props.set('Dimension', { ...p, color: bround(toNum(c)) & 15 });
    t.dim = { ...t.dim, font: toStr(name) || t.dim.font, style: toStr(style) || 'Regular', height: toNum(height) || t.dim.height };
    t.arrowsIn = toBool(inOut);
    this.alwaysHoriz = toBool(horiz);
    t.render();
  }

  dcgetdimparms(c: Ref, name: Ref, style: Ref, height: Ref, inOut: Ref, horiz: Ref): void {
    const t = this.host.toolbar;
    set(c, t.props.get('Dimension')!.color);
    set(name, t.dim.font);
    set(style, t.dim.style);
    set(height, t.dim.height);
    set(inOut, t.arrowsIn);
    set(horiz, this.alwaysHoriz);
  }

  // -------------------------------------------------------------- selection

  dcselectall(): boolean {
    const d = this.doc();
    d.flush();
    d.selection = new Set(d.drawing.entities.map((_, i) => i).filter((i) => d.isVisible(d.drawing.entities[i])));
    this.host.basePoint = null;
    return d.selection.size > 0;
  }

  dcunselectall(): void {
    const d = this.doc();
    d.selection = new Set();
    this.host.basePoint = null;
  }

  dcselectobjinbox(l: unknown, b: unknown, r: unknown, t: unknown): boolean {
    const d = this.doc();
    const box: Bounds = {
      minX: Math.min(toNum(l), toNum(r)),
      maxX: Math.max(toNum(l), toNum(r)),
      minY: Math.min(toNum(b), toNum(t)),
      maxY: Math.max(toNum(b), toNum(t)),
    };
    const inBox = (p: Pt) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
    const found = d.hits.inside(box);
    // A group is selected when its insertion point is in the box (Gears.bas turns its gears this way).
    d.drawing.entities.forEach((e, i) => {
      if (e.type === EntityType.Insert && d.isVisible(e) && inBox({ x: e.x, y: e.y })) found.add(i);
    });
    // A new selection replaces the old one, and its base point has to be set again
    // (the macro help: dcSetSelectBase "must be called after the objects are selected").
    d.selection = found;
    this.host.basePoint = null;
    d.lastSelectBox = box;
    return found.size > 0;
  }

  dcsetselectbase(x: unknown, y: unknown): void {
    this.host.basePoint = { x: toNum(x), y: toNum(y) };
  }

  /** Base point for rotate and scale: the set base point, a lone group's insertion point, or the centre. */
  private base(d: DrawingDocument): Pt {
    if (this.host.basePoint) return this.host.basePoint;
    const sel = [...d.selection];
    if (sel.length && sel.every((i) => d.drawing.entities[i]?.type === EntityType.Insert)) {
      const e = d.drawing.entities[sel[0]] as DcInsertEntity;
      return { x: e.x, y: e.y };
    }
    const b = d.hits.boundsOf(d.selection);
    return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: 0, y: 0 };
  }

  private transform(m: Similarity): void {
    const d = this.doc();
    const sel = [...d.selection].sort((a, b) => a - b);
    if (!sel.length) return;
    const out = [...d.drawing.entities];
    if (this.host.copyMode()) {
      const copies = sel.map((i) => transformEntity(d.drawing, out[i], m, false));
      const start = out.length;
      out.push(...copies);
      d.commit('Macro', out, { selection: copies.map((_, k) => start + k) });
    } else {
      for (const i of sel) out[i] = transformEntity(d.drawing, out[i], m, false);
      d.commit('Macro', out, { selection: sel });
    }
    if (this.host.basePoint) {
      const bp = this.host.basePoint;
      const c = m.angle ? Math.cos(m.angle * DEG) : 1;
      const s = m.angle ? Math.sin(m.angle * DEG) : 0;
      this.host.basePoint = { x: m.scale * (bp.x * c - bp.y * s) + m.dx, y: m.scale * (bp.x * s + bp.y * c) + m.dy };
      if (m.mirror) this.host.basePoint = bp;
    }
  }

  dcmoveselobjs(dx: unknown, dy: unknown): void {
    this.transform(translation(toNum(dx), toNum(dy)));
  }
  dcrotateselobjs(a: unknown): void {
    const d = this.doc();
    this.transform(rotationAbout(this.base(d), toNum(a)));
  }
  dcmirrorselobjs(xa: unknown, ya: unknown, xb: unknown, yb: unknown): void {
    this.transform(mirrorAcross({ x: toNum(xa), y: toNum(ya) }, { x: toNum(xb), y: toNum(yb) }));
  }
  dcscaleselobjs(s: unknown): void {
    const f = toNum(s);
    if (!(f > 0)) return;
    const d = this.doc();
    this.transform(scaleAbout(this.base(d), f));
  }

  dcgroupselobjs(name: unknown): void {
    const d = this.doc();
    const dw = d.drawing;
    const sel = [...d.selection].sort((a, b) => a - b);
    if (!sel.length) return;
    let gname = toStr(name).trim();
    if (!gname) {
      let n = 1;
      const names = new Set(dw.groups.map((g) => g.name.text.toLowerCase()));
      while (names.has(`group${n}`)) n++;
      gname = `Group${n}`;
    }
    if (dw.groups.some((g) => g.name.text.toLowerCase() === gname.toLowerCase())) throw new BasicError(`There is already a group named ${gname}`);
    const base = this.host.basePoint ?? this.base(d);
    const m = translation(-base.x, -base.y);
    const id = Math.max(51, ...dw.groups.map((g) => g.id)) + 1;
    const group = { id, name: { text: gname, raw: gname }, entities: sel.map((i) => transformEntity(dw, dw.entities[i], m, false)) };
    const groups = [...dw.groups, group];
    const insert = withBounds({ ...dw, groups }, {
      lineType: 0,
      lineWeight: 0,
      flags: 0,
      color: dw.entities[sel[0]].color,
      layer: dw.header.currentLayer,
      size: 0,
      rect: { x1: base.x, y1: base.y, x2: base.x, y2: base.y },
      type: EntityType.Insert,
      group: id,
      x: base.x,
      y: base.y,
      scale: 1,
      angle: 0,
      i: 0,
    } as DcEntity);
    const keep = dw.entities.filter((_, i) => !d.selection.has(i));
    d.commit('Macro', [...keep, insert], { groups, selection: [keep.length] });
  }

  dceraseselobjs(): void {
    const d = this.doc();
    if (!d.selection.size) return;
    d.commit('Macro', d.drawing.entities.filter((_, i) => !d.selection.has(i)));
  }

  private changeSelected(f: (e: DcEntity) => DcEntity): void {
    const d = this.doc();
    const sel = [...d.selection];
    if (!sel.length) return;
    const out = [...d.drawing.entities];
    for (const i of sel) out[i] = f(out[i]);
    d.commit('Macro', out, { selection: sel });
  }

  dcchglayerselobjs(name: unknown): void {
    const i = this.layerIndex(name);
    if (i < 0) throw new BasicError(`There is no layer named ${toStr(name)}`);
    this.changeSelected((e) => ({ ...e, layer: i }));
  }
  dcchgcolorselobjs(c: unknown): void {
    const col = colorFor(this.dwg, bround(toNum(c)) & 15);
    this.changeSelected((e) => ({ ...e, color: col }));
  }
  dcchglinetypeselobjs(lt: unknown): void {
    const t = bround(toNum(lt));
    this.changeSelected((e) => {
      if (e.type === EntityType.Text || e.type === EntityType.CText || e.type === EntityType.SpText || e.type === EntityType.Dimension || e.type === EntityType.Insert) return e;
      if (t > 8 && (e.type === EntityType.Line || e.type === EntityType.Point)) return e;
      return { ...e, lineType: t };
    });
  }
  dcchglineweightselobjs(lw: unknown): void {
    const w = Math.max(0, Math.min(4, bround(toNum(lw))));
    this.changeSelected((e) => {
      if (e.type === EntityType.Text || e.type === EntityType.CText || e.type === EntityType.SpText || e.type === EntityType.Dimension || e.type === EntityType.Insert) return e;
      return { ...e, lineWeight: w };
    });
  }

  dcsetselcopymode(on: unknown): void {
    this.host.setCopyMode(toBool(on));
  }
  dcgetselcopymode(): boolean {
    return this.host.copyMode();
  }
  dcisselected(): boolean {
    return this.doc().selection.size > 0;
  }

  // -------------------------------------------------------------- view

  dcviewall(): void {
    const w = this.win();
    this.doc().flush();
    w.viewAll();
  }
  dcviewcenteredonxy(x: unknown, y: unknown): void {
    this.win().centerOn({ x: toNum(x), y: toNum(y) });
  }
  dcviewbox(l: unknown, b: unknown, r: unknown, t: unknown): void {
    this.win().viewBox({ minX: Math.min(toNum(l), toNum(r)), maxX: Math.max(toNum(l), toNum(r)), minY: Math.min(toNum(b), toNum(t)), maxY: Math.max(toNum(b), toNum(t)) });
  }
  dcviewprevious(): void {
    this.win().previous();
  }
  dcsetviewscale(s: unknown): void {
    this.win().setViewScale(toNum(s));
  }
  dcgetviewscaleandrect(s: Ref, l: Ref, b: Ref, r: Ref, t: Ref): void {
    const w = this.win();
    const v = w.view.visibleBounds();
    set(s, w.view.viewScale);
    set(l, v.minX);
    set(b, v.minY);
    set(r, v.maxX);
    set(t, v.maxY);
  }

  dcsetdrawingscale(s: unknown): void {
    const ratio = toNum(s);
    if (!(ratio > 0)) return;
    const d = this.doc();
    const h = d.drawing.header;
    d.commitHeader('Macro', { scale: ratio * (h.unitScale ?? 1) });
    for (const w of this.host.windows()) if (w.doc === d) w.view.drawingScale = d.scale;
  }
  dcgetdrawingscale(): number {
    const h = this.dwg.header;
    return (h.scale || 1) / (h.unitScale ?? 1);
  }
  dcsetdrawingunits(u: unknown): void {
    const i = bround(toNum(u));
    const unit = UNITS[i];
    if (!unit) return;
    const d = this.doc();
    if (d.drawing.version < 800) return;
    const h = d.drawing.header;
    const ratio = (h.scale || 1) / (h.unitScale ?? 1);
    d.commitHeader('Macro', { units: { text: unit.name, raw: unit.name }, unitScale: unit.perInch, scale: ratio * unit.perInch });
    for (const w of this.host.windows()) if (w.doc === d) w.view.drawingScale = d.scale;
  }
  dcgetdrawingunits(): number {
    return this.dwg.version < 800 ? 4 : unitsIndex(this.dwg.header);
  }
  dcgetdrawingunitsname(): string {
    return this.dwg.header.units?.text || 'Inches';
  }

  // -------------------------------------------------------------- files and windows

  private settle(): void {
    // Finish undo steps before a window goes away or another one opens.
    this.publish();
  }

  async dcopen(name: unknown): Promise<void> {
    this.settle();
    const w = await this.host.openDrawing(toStr(name));
    if (!w) throw new BasicError(`Can't open ${toStr(name)}`);
  }
  async dcnew(name: unknown): Promise<void> {
    this.settle();
    const w = await this.host.newDrawing(toStr(name));
    if (!w) throw new BasicError('Can\'t create a new drawing (too many windows are open)');
  }
  private async closeActive(ask: boolean): Promise<void> {
    const w = this.host.active();
    if (!w) return;
    if (this.touched.has(w.doc)) {
      w.doc.endBatch();
      this.touched.delete(w.doc);
    }
    if (this.list?.doc === w.doc) this.list = null;
    if (this.current?.doc === w.doc) this.current = null;
    await this.host.closeWindow(w, ask);
  }
  dcclose(): Promise<void> {
    return this.closeActive(true);
  }
  dcclosewithoutsaving(): Promise<void> {
    return this.closeActive(false);
  }
  dcsetdrawingwindowmode(m: unknown): void {
    this.host.windowMode(this.win(), bround(toNum(m)));
  }
  dcopengroupwindow(name: unknown): boolean {
    // Groups are edited in place in this version: the call only reports whether the group exists.
    const n = toStr(name).toLowerCase();
    return this.dwg.groups.some((g) => g.name.text.toLowerCase() === n);
  }
  dcgetfirstgroupname(r: Ref): boolean {
    this.groupNames = this.dwg.groups.map((g) => g.name.text);
    this.groupPos = 0;
    return this.dcgetnextgroupname(r);
  }
  dcgetnextgroupname(r: Ref): boolean {
    if (this.groupPos >= this.groupNames.length) return false;
    set(r, this.groupNames[this.groupPos++]);
    return true;
  }
  async dcsave(): Promise<void> {
    this.settle();
    await this.host.save(this.win().doc, false);
  }
  async dcsaveas(name: unknown): Promise<void> {
    this.settle();
    await this.host.save(this.win().doc, true, toStr(name));
  }
  dcchangedsincelastsave(): boolean {
    return this.win().doc.modified;
  }
  dcmarkassavedwithoutsaving(): void {
    this.win().doc.modified = false;
    this.win().updateTitle();
  }
  dcsetactivewindow(name: unknown): void {
    const n = toStr(name).toLowerCase();
    const w = this.host.windows().find((x) => x.doc.name.toLowerCase() === n || x.doc.name.toLowerCase().replace(/\.dc$/, '') === n.replace(/\.dc$/, ''));
    if (!w) throw new BasicError(`There is no open drawing named ${toStr(name)}`);
    this.host.activate(w);
  }
  dcgetactivewindow(r: Ref): void {
    set(r, this.host.active()?.doc.name ?? '');
  }
  dcgetdeltacadwindowhandle(): number {
    return 1;
  }
  dcgetdrawingwindowhandle(): number {
    const w = this.host.active();
    return w ? this.host.windows().indexOf(w) + 2 : 0;
  }
  dcgetdeltacadversion(major: Ref, minor: Ref, month: Ref, day: Ref, year: Ref): void {
    // The version this clone follows: DeltaCad 8.0.
    set(major, 8);
    set(minor, 0);
    set(month, 1);
    set(day, 1);
    set(year, 2016);
  }
  async dcprint(): Promise<void> {
    this.settle();
    await this.host.print('dialog');
  }
  async dcprintwithoutprompt(): Promise<void> {
    this.settle();
    await this.host.print('direct');
  }
  async dcprintpreview(): Promise<void> {
    this.settle();
    await this.host.print('preview');
  }
  dcendprintpreview(): void {
    document.querySelector('.print-preview')?.dispatchEvent(new CustomEvent('close-preview'));
  }

  // -------------------------------------------------------------- layers

  private setLayers(layers = this.dwg.header.layers, on = this.dwg.header.ints8, current = this.dwg.header.currentLayer, ents?: DcEntity[]): void {
    this.doc().commitLayers('Macro', { layers, layersOn: on, currentLayer: current }, ents);
    this.host.refresh();
  }

  dcaddlayer(name: unknown): void {
    const n = toStr(name).trim();
    if (!n || this.layerIndex(n) >= 0) return;
    const h = this.dwg.header;
    let id = -1;
    for (let k = 0; k < MAX_LAYERS; k++) if (!h.layers.some((l) => l.flags === k)) {
      id = k;
      break;
    }
    if (id < 0) throw new BasicError(`A drawing can have at most ${MAX_LAYERS} layers`);
    this.setLayers([...h.layers, { flags: id, name: { text: n, raw: n } }], setLayerOn(h.ints8, id, true));
  }
  dcrenamelayer(newName: unknown, oldName: unknown): void {
    const i = this.layerIndex(oldName);
    const n = toStr(newName).trim();
    if (i < 0 || !n) return;
    this.setLayers(this.dwg.header.layers.map((l, k) => (k === i ? { ...l, name: { text: n, raw: n } } : l)));
  }
  dcdeletelayer(name: unknown): void {
    const i = this.layerIndex(name);
    const h = this.dwg.header;
    if (i < 0 || h.layers.length <= 1 || i === h.currentLayer) return;
    // Objects on the layer move to the current layer; later layers move down one place.
    const ents = this.dwg.entities.map((e) => (e.layer === i ? { ...e, layer: h.currentLayer } : e)).map((e) => (e.layer > i ? { ...e, layer: e.layer - 1 } : e));
    const layers = h.layers.filter((_, k) => k !== i);
    this.setLayers(layers, setLayerOn(h.ints8, h.layers[i].flags, false), h.currentLayer > i ? h.currentLayer - 1 : h.currentLayer, ents);
  }
  dcsetcurrentlayer(name: unknown): void {
    const i = this.layerIndex(name);
    if (i < 0) return;
    const h = this.dwg.header;
    this.setLayers(h.layers, setLayerOn(h.ints8, h.layers[i].flags, true), i);
    this.host.toolbar.currentLayer = i;
  }
  dcturnlayeron(name: unknown): void {
    const i = this.layerIndex(name);
    if (i < 0) return;
    this.setLayers(undefined, setLayerOn(this.dwg.header.ints8, this.dwg.header.layers[i].flags, true));
  }
  dcturnlayeroff(name: unknown): void {
    const i = this.layerIndex(name);
    // The current layer can't be turned off.
    if (i < 0 || i === this.dwg.header.currentLayer) return;
    this.setLayers(undefined, setLayerOn(this.dwg.header.ints8, this.dwg.header.layers[i].flags, false));
  }
  dcislayeron(name: unknown): boolean {
    const i = this.layerIndex(name);
    return i >= 0 && layerIsOn(this.dwg.header.ints8, this.dwg.header.layers[i].flags);
  }
  dcgetcurrentlayer(r: Ref): void {
    set(r, this.layerName(this.dwg, this.dwg.header.currentLayer));
  }
  dcgetnumberoflayers(): number {
    return this.dwg.header.layers.length;
  }
  dcgetlayername(n: unknown, r: Ref): void {
    // Layer numbers start at one.
    set(r, this.layerName(this.dwg, bround(toNum(n)) - 1));
  }
  dcdoeslayerexist(name: unknown): boolean {
    return this.layerIndex(name) >= 0;
  }

  // -------------------------------------------------------------- print regions

  private regions(): DcView[] {
    const v = this.dwg.header.views;
    return v.length ? v : [newRegion('default')];
  }
  private regionIndex(name: unknown): number {
    const n = toStr(name).trim().toLowerCase();
    return this.regions().findIndex((v) => v.name.text.toLowerCase() === n);
  }
  private setRegions(views: DcView[], current = this.dwg.header.current): void {
    this.doc().commitHeader('Macro', { views, current: Math.max(0, Math.min(current, views.length - 1)) });
  }

  dcaddprintregion(name: unknown, scale: unknown, l: unknown, b: unknown, r: unknown, t: unknown, orient: unknown): void {
    const n = toStr(name).trim();
    if (!n) return;
    const v = newRegion(n);
    const s = toNum(scale);
    v.scale = s > 0 ? (this.dwg.header.scale || 1) / s : 0;
    v.rect = { x1: toNum(l), y1: toNum(t), x2: toNum(r), y2: toNum(b) };
    v.bytes3 = [0, 0, bround(toNum(orient)) === 1 ? 1 : 0];
    const list = this.regions().filter((x) => x.name.text.toLowerCase() !== n.toLowerCase());
    this.setRegions([...list, v], list.length);
  }
  dcdeleteprintregion(name: unknown): void {
    const i = this.regionIndex(name);
    const list = this.regions();
    if (i < 0 || list.length <= 1) return;
    this.setRegions(list.filter((_, k) => k !== i), this.dwg.header.current > i ? this.dwg.header.current - 1 : this.dwg.header.current);
  }
  dcrenameprintregion(newName: unknown, oldName: unknown): void {
    const i = this.regionIndex(oldName);
    const n = toStr(newName).trim();
    if (i < 0 || !n) return;
    this.setRegions(this.regions().map((v, k) => (k === i ? { ...v, name: { text: n, raw: n } } : v)));
  }
  dcsetcurrentprintregion(name: unknown): void {
    const i = this.regionIndex(name);
    if (i >= 0) this.setRegions(this.regions(), i);
  }
  dcgetcurrentprintregion(r: Ref): void {
    const list = this.regions();
    set(r, list[Math.min(this.dwg.header.current, list.length - 1)]?.name.text ?? '');
  }
  private regionLayer(region: unknown, layer: unknown, on: boolean): void {
    const i = this.regionIndex(region);
    const li = this.layerIndex(layer);
    if (i < 0 || li < 0) return;
    const id = this.dwg.header.layers[li].flags;
    this.setRegions(this.regions().map((v, k) => (k === i ? { ...v, ints: setLayerOn(v.ints, id, on) } : v)));
  }
  dcturnprintregionlayeron(region: unknown, layer: unknown): void {
    this.regionLayer(region, layer, true);
  }
  dcturnprintregionlayeroff(region: unknown, layer: unknown): void {
    this.regionLayer(region, layer, false);
  }
  dcisprintregionlayeron(region: unknown, layer: unknown): boolean {
    const i = this.regionIndex(region);
    const li = this.layerIndex(layer);
    return i >= 0 && li >= 0 && layerIsOn(this.regions()[i].ints, this.dwg.header.layers[li].flags);
  }
  dcgetnumberofprintregions(): number {
    return this.regions().length;
  }
  dcgetprintregionname(n: unknown, r: Ref): number {
    const v = this.regions()[bround(toNum(n)) - 1];
    set(r, v?.name.text ?? '');
    return v ? 1 : 0;
  }
  dcgetprintregiondata(name: unknown, s: Ref, l: Ref, b: Ref, r: Ref, t: Ref, orient: Ref): void {
    const i = this.regionIndex(name);
    if (i < 0) return;
    const v = this.regions()[i];
    set(s, v.scale ? (this.dwg.header.scale || 1) / v.scale : 0);
    set(l, Math.min(v.rect.x1, v.rect.x2));
    set(b, Math.min(v.rect.y1, v.rect.y2));
    set(r, Math.max(v.rect.x1, v.rect.x2));
    set(t, Math.max(v.rect.y1, v.rect.y2));
    set(orient, v.bytes3[2] === 1 ? 1 : 0);
  }

  // -------------------------------------------------------------- misc

  dcgetdeltacadprogramdirectory(r: Ref): void {
    set(r, 'C:\\Program Files\\DeltaCad');
  }
  dcgetnumberofdeltacaddwgs(): number {
    return this.host.windows().length;
  }
  dcgetdeltacaddwgname(n: unknown, r: Ref): void {
    set(r, this.host.windows()[bround(toNum(n)) - 1]?.doc.name ?? '');
  }
  dcgetbookmark(n: unknown, x: Ref, y: Ref, s: Ref): void {
    const b = this.win().bookmarks.get(bround(toNum(n)));
    set(x, b?.cx ?? 0);
    set(y, b?.cy ?? 0);
    set(s, b?.viewScale ?? 0);
  }
  dcsetbookmark(n: unknown, x: unknown, y: unknown, s: unknown): void {
    const w = this.win();
    const cur = w.view.snapshot();
    w.bookmarks.set(bround(toNum(n)), { ...cur, cx: toNum(x), cy: toNum(y), viewScale: toNum(s) || cur.viewScale });
  }
  dcrestorebookmark(n: unknown): void {
    this.win().bookmark(bround(toNum(n)), false);
  }
  dcgetinitialsizeandpos(x: Ref, y: Ref, s: Ref): void {
    const o = this.dwg.header.origin;
    set(x, o.x);
    set(y, o.y);
    set(s, this.dwg.header.settingsF[0] ?? 0);
  }
  dcsetinitialsizeandpos(x: unknown, y: unknown, s: unknown): void {
    const h = this.dwg.header;
    const F = [...h.settingsF];
    F[0] = toNum(s);
    this.doc().commitHeader('Macro', { origin: { x: toNum(x), y: toNum(y) }, settingsF: F });
  }

  /** Drawing data items, in dcDimGap ... dcAtLeastOnePixBigger order. */
  private dataItem(i: number): { get: () => number; put: (v: number) => Partial<DcDrawing['header']> } | null {
    const h = () => this.dwg.header;
    const F = (k: number) => ({ get: () => h().settingsF[k] ?? 0, put: (v: number) => ({ settingsF: Object.assign([...h().settingsF], { [k]: v }) }) });
    const G = (k: number) => ({ get: () => h().settingsG[k] ?? 0, put: (v: number) => ({ settingsG: Object.assign([...h().settingsG], { [k]: v }) }) });
    const D = (k: number) => ({
      get: () => h().settingsD?.[k] ?? [0.075, 0.15][k],
      put: (v: number) => {
        const d: [number, number] = [...(h().settingsD ?? [0.075, 0.15])] as [number, number];
        d[k] = v;
        return { settingsD: d };
      },
    });
    const items = [
      G(0), G(1), G(2), G(3), G(4),
      F(4), F(5), F(6), F(7), F(8), F(9), F(10), F(11), F(12), F(13), F(14), F(15), F(16), F(17),
      { get: () => h().settingsA, put: (v: number) => ({ settingsA: v }) },
      { get: () => h().settingsG0, put: (v: number) => ({ settingsG0: v }) },
      { get: () => h().settingsC?.c ?? 0.1, put: (v: number) => (h().settingsC ? { settingsC: { ...h().settingsC!, c: v } } : {}) },
      F(1), F(2), F(3), D(0), D(1),
      { get: () => (h().settingsH ? 1 : 0), put: (v: number) => ({ settingsH: v ? 1 : 0 }) },
      { get: () => (h().settingsB ? 0 : 1), put: (v: number) => ({ settingsB: v ? 0 : 1 }) },
    ];
    return items[i] ?? null;
  }
  dcgetdrawingdata(i: unknown, r: Ref): void {
    const it = this.dataItem(bround(toNum(i)));
    set(r, it ? it.get() : 0);
  }
  dcsetdrawingdata(i: unknown, v: unknown): void {
    const it = this.dataItem(bround(toNum(i)));
    if (it) this.doc().commitHeader('Macro', it.put(toNum(v)));
  }

  private async symbolCall<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw e instanceof BasicError ? e : new BasicError((e as Error).message);
    }
  }
  private symbolClip(): Clipboard {
    const c = this.host.clipboard;
    if (!c) throw new BasicError('There is nothing on the clipboard');
    return c;
  }
  async dcaddsymbol(file: unknown, section: unknown, name: unknown): Promise<void> {
    const clip = this.symbolClip();
    await this.symbolCall(() => addSymbol(toStr(file), toStr(section), toStr(name), clip, this.doc().drawing));
  }
  async dcdeletesymbol(file: unknown, section: unknown, name: unknown): Promise<void> {
    await this.symbolCall(() => deleteSymbol(toStr(file), toStr(section), toStr(name)));
  }
  async dcnewsymbolfile(file: unknown, section: unknown, name: unknown): Promise<void> {
    const clip = this.symbolClip();
    await this.symbolCall(() => newSymbolFile(toStr(file), toStr(section), toStr(name), clip, this.doc().drawing));
  }
  async dccopysymboltoclipboard(file: unknown, section: unknown, name: unknown): Promise<void> {
    const clip = await this.symbolCall(() => symbolClipboard(toStr(file), toStr(section), toStr(name)));
    if (!clip) throw new BasicError(`There is no symbol ${toStr(name)} in section ${toStr(section)} of ${toStr(file)}`);
    this.host.clipboard = clip;
  }

  dcpasteclipboarddata(x: unknown, y: unknown): void {
    const clip = this.host.clipboard;
    if (!clip) return;
    const d = this.doc();
    const m = translation(toNum(x) - clip.base.x, toNum(y) - clip.base.y);
    const ents = clip.entities.filter((e) => e.type !== EntityType.Insert || clip.source === d.drawing).map((e) => transformEntity(d.drawing, e, m, false));
    const start = d.drawing.entities.length;
    d.commit('Macro', [...d.drawing.entities, ...ents], { selection: ents.map((_, i) => start + i) });
  }
  dcpastespecialclipboarddata(x: unknown, y: unknown): void {
    this.dcpasteclipboarddata(x, y);
  }
  dccopyselobjstoclipboard(): void {
    const d = this.doc();
    if (!d.selection.size) return;
    const sel = [...d.selection].sort((a, b) => a - b);
    const base = this.host.basePoint ?? this.base(d);
    this.host.clipboard = { entities: sel.map((i) => d.drawing.entities[i]), base, source: d.drawing, fonts: d.drawing.header.fonts };
  }

  // -------------------------------------------------------------- walking objects

  private groupId(name: string): number | null {
    const n = name.trim().toLowerCase();
    if (!n) return null;
    const g = this.dwg.groups.find((x) => x.name.text.toLowerCase() === n);
    if (!g) throw new BasicError(`There is no group named ${name}`);
    return g.id;
  }

  private entitiesOf(doc: DrawingDocument, group: number | null): DcEntity[] {
    if (group === null) return doc.drawing.entities;
    return doc.drawing.groups.find((g) => g.id === group)?.entities ?? [];
  }

  private step(): number {
    const l = this.list;
    if (!l) return DC.None;
    const ents = this.entitiesOf(l.doc, l.group);
    while (l.pos < l.indices.length) {
      const i = l.indices[l.pos++];
      const e = ents[i];
      if (!e) continue;
      if (l.selected && !l.doc.selection.has(i)) continue;
      this.current = { doc: l.doc, group: l.group, index: i };
      return macroType(e);
    }
    this.current = null;
    return DC.None;
  }

  dcgetfirstobject(name: unknown): number {
    const doc = this.doc();
    const group = this.groupId(toStr(name));
    const n = this.entitiesOf(doc, group).length;
    this.list = { doc, group, indices: Array.from({ length: n }, (_, i) => i), pos: 0, selected: false };
    return this.step();
  }
  dcgetnextobject(): number {
    return this.step();
  }
  dcgetfirstselectedobject(): number {
    const doc = this.doc();
    this.list = { doc, group: null, indices: [...doc.selection].sort((a, b) => a - b), pos: 0, selected: true };
    return this.step();
  }
  dcgetnextselectedobject(): number {
    return this.step();
  }
  dcgetobjectat(x: unknown, y: unknown, n: unknown): number {
    const doc = this.doc();
    const tol = Math.max(toNum(n), 0);
    const i = doc.hits.hit({ x: toNum(x), y: toNum(y) }, tol);
    if (i === null) {
      this.current = null;
      return DC.None;
    }
    this.list = null;
    this.current = { doc, group: null, index: i };
    return macroType(doc.drawing.entities[i]);
  }

  private cur(): { e: DcEntity; doc: DrawingDocument; group: number | null; index: number } {
    const c = this.current;
    if (!c) throw new BasicError('There is no current object: call dcGetFirstObject first');
    const e = this.entitiesOf(c.doc, c.group)[c.index];
    if (!e) throw new BasicError('The current object no longer exists');
    return { e, ...c };
  }

  /** Replace the current object's list (the drawing or a group's objects). */
  private replaceList(c: { doc: DrawingDocument; group: number | null }, ents: DcEntity[], sel?: Set<number>): void {
    const d = c.doc;
    if (c.group === null) d.commit('Macro', ents, { selection: sel ?? d.selection });
    else d.commit('Macro', d.drawing.entities, { groups: d.drawing.groups.map((g) => (g.id === c.group ? { ...g, entities: ents } : g)), selection: d.selection });
  }

  dcselectcurrentobject(): void {
    const c = this.cur();
    if (c.group === null) c.doc.selection.add(c.index);
  }
  dcunselectcurrentobject(): void {
    const c = this.cur();
    if (c.group === null) c.doc.selection.delete(c.index);
  }
  dciscurrentobjectselected(): boolean {
    const c = this.cur();
    return c.group === null && c.doc.selection.has(c.index);
  }

  dcerasecurrentobject(): void {
    const c = this.cur();
    const ents = this.entitiesOf(c.doc, c.group).filter((_, i) => i !== c.index);
    // Selection and the walk refer to positions: shift those after the erased object.
    const sel = new Set<number>();
    if (c.group === null) for (const i of c.doc.selection) if (i !== c.index) sel.add(i > c.index ? i - 1 : i);
    this.replaceList(c, ents, c.group === null ? sel : undefined);
    if (this.list && this.list.doc === c.doc && this.list.group === c.group) {
      this.list.indices = this.list.indices.filter((i) => i !== c.index).map((i) => (i > c.index ? i - 1 : i));
      this.list.pos = Math.max(0, this.list.pos - 1);
    }
    this.current = null;
  }

  dcungroupcurrentobject(): void {
    const c = this.cur();
    if (c.e.type !== EntityType.Insert) return;
    const g = c.doc.drawing.groups.find((x) => x.id === (c.e as DcInsertEntity).group);
    if (!g) return;
    const ins = c.e as DcInsertEntity;
    const m: Similarity = { angle: ins.angle, scale: ins.scale, mirror: false, dx: ins.x, dy: ins.y };
    const parts = g.entities.map((x) => transformEntity(c.doc.drawing, x, m, false));
    const list = this.entitiesOf(c.doc, c.group);
    const ents = [...list.slice(0, c.index), ...parts, ...list.slice(c.index + 1)];
    const shift = parts.length - 1;
    const sel = new Set<number>();
    if (c.group === null) for (const i of c.doc.selection) if (i !== c.index) sel.add(i > c.index ? i + shift : i);
    this.replaceList(c, ents, c.group === null ? sel : undefined);
    if (this.list && this.list.doc === c.doc && this.list.group === c.group) {
      // The new objects are not walked again.
      this.list.indices = this.list.indices.filter((i) => i !== c.index).map((i) => (i > c.index ? i + shift : i));
      this.list.pos = Math.max(0, this.list.pos - 1);
    }
    this.current = null;
  }

  dcungroupallgroups(): void {
    const d = this.doc();
    let ents = d.drawing.entities;
    // Nested groups come apart too.
    for (let pass = 0; pass < 16 && ents.some((e) => e.type === EntityType.Insert); pass++) {
      ents = ents.flatMap((e) => {
        if (e.type !== EntityType.Insert) return [e];
        const g = d.drawing.groups.find((x) => x.id === e.group);
        if (!g) return [];
        const m: Similarity = { angle: e.angle, scale: e.scale, mirror: false, dx: e.x, dy: e.y };
        return g.entities.map((x) => transformEntity(d.drawing, x, m, false));
      });
    }
    d.commit('Macro', ents);
    this.list = null;
    this.current = null;
  }

  dcgetareaofcurrentobject(): number {
    const c = this.cur();
    if (![EntityType.Ellipse, EntityType.RotatedEllipse, EntityType.Shape, EntityType.Box, EntityType.Spline].includes(c.e.type as never)) return 0;
    return objectArea(c.e, { doc: c.doc } as unknown as ToolHost);
  }
  dcgetlengthofcurrentobject(): number {
    const c = this.cur();
    if (![EntityType.Line, EntityType.Ellipse, EntityType.Arc, EntityType.RotatedEllipse, EntityType.RotatedArc, EntityType.Shape, EntityType.Box, EntityType.Spline].includes(c.e.type as never)) return 0;
    return objectLength(c.e, { doc: c.doc } as unknown as ToolHost);
  }

  private common(e: DcEntity, d: DcDrawing): { color: number; layer: string } {
    return { color: colorIndex(e.color), layer: this.layerName(d, e.layer) };
  }

  dcgetpointdata(x: Ref, y: Ref, color: Ref, layer: Ref, perm: Ref): void {
    const { e, doc } = this.cur();
    const k = this.common(e, doc.drawing);
    set(x, e.rect.x1);
    set(y, e.rect.y1);
    set(color, k.color);
    set(layer, k.layer);
    set(perm, e.lineType !== 0);
  }

  dcgetlinedata(xa: Ref, ya: Ref, xb: Ref, yb: Ref, color: Ref, lt: Ref, lw: Ref, layer: Ref, arrow: Ref): void {
    const { e, doc } = this.cur();
    const k = this.common(e, doc.drawing);
    const r = e.rect;
    // The direction bits say which diagonal of the rect the line is.
    const dir = e.flags & 3;
    let a = { x: r.x1, y: r.y1 };
    let b = { x: r.x2, y: r.y2 };
    if (dir === 0) b = { x: r.x2, y: r.y1 };
    else if (dir === 1) b = { x: r.x1, y: r.y2 };
    else if (dir === 2) {
      a = { x: r.x1, y: r.y2 };
      b = { x: r.x2, y: r.y1 };
    }
    if (e.flags & 4) [a, b] = [b, a];
    set(xa, a.x);
    set(ya, a.y);
    set(xb, b.x);
    set(yb, b.y);
    set(color, k.color);
    set(lt, e.lineType);
    set(lw, e.lineWeight);
    set(layer, k.layer);
    set(arrow, e.lineType === 7 ? 2 : 0);
  }

  dcgetsplinedata(vert: Ref, num: Ref, color: Ref, lt: Ref, lw: Ref, layer: Ref, open: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.Spline) return;
    const k = this.common(e, doc.drawing);
    // The points the spline passes through: every third Bezier point.
    const through = e.points.filter((_, i) => i % 3 === 0);
    const first = through[0];
    const last = through[through.length - 1];
    const closed = through.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9;
    const pts = closed ? through.slice(0, -1) : through;
    const max = bround(toNum(num.get()));
    const use = max > 0 ? pts.slice(0, max) : pts;
    writeArray(vert, flat(use));
    set(num, use.length);
    set(color, k.color);
    set(lt, e.lineType);
    set(lw, e.lineWeight);
    set(layer, k.layer);
    set(open, !closed);
  }

  dcgetcircledata(cx: Ref, cy: Ref, xa: Ref, ya: Ref, xb: Ref, yb: Ref, hrad: Ref, wrad: Ref, angle: Ref, arrow: Ref, color: Ref, lt: Ref, lw: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    const k = this.common(e, doc.drawing);
    let c: Pt;
    let a: Pt;
    let b: Pt;
    let hr: number;
    let wr: number;
    let ang = 0;
    switch (e.type) {
      case EntityType.Ellipse: {
        const r = e.rect;
        c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
        wr = Math.abs(r.x2 - r.x1) / 2;
        hr = Math.abs(r.y1 - r.y2) / 2;
        a = b = { x: c.x + wr, y: c.y };
        break;
      }
      case EntityType.RotatedEllipse: {
        const r = e.rect;
        c = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
        wr = e.radiusX;
        hr = e.radiusY;
        ang = Math.atan2(e.sin, e.cos) / DEG;
        a = b = { x: c.x + wr * e.cos, y: c.y + wr * e.sin };
        break;
      }
      case EntityType.Arc:
        c = e.center;
        a = e.start;
        b = e.end;
        wr = e.rx;
        hr = e.ry;
        break;
      case EntityType.RotatedArc:
        c = e.center;
        a = e.start;
        b = e.end;
        wr = e.rx;
        hr = e.ry;
        ang = Math.atan2(e.sin, e.cos) / DEG;
        break;
      default:
        return;
    }
    set(cx, c.x);
    set(cy, c.y);
    set(xa, a.x);
    set(ya, a.y);
    set(xb, b.x);
    set(yb, b.y);
    set(hrad, hr);
    set(wrad, wr);
    set(angle, ang);
    set(arrow, 'i' in e && e.i ? 1 : 2);
    set(color, k.color);
    set(lt, e.lineType);
    set(lw, e.lineWeight);
    set(layer, k.layer);
  }

  dcgetshapedata(vert: Ref, num: Ref, color: Ref, lt: Ref, lw: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    const k = this.common(e, doc.drawing);
    let pts: Pt[];
    if (e.type === EntityType.Shape) pts = e.points;
    else if (e.type === EntityType.Box) {
      const r = e.rect;
      pts = [
        { x: r.x1, y: r.y2 },
        { x: r.x2, y: r.y2 },
        { x: r.x2, y: r.y1 },
        { x: r.x1, y: r.y1 },
      ];
    } else return;
    const max = bround(toNum(num.get()));
    const use = max > 0 ? pts.slice(0, max) : pts;
    writeArray(vert, flat(use));
    set(num, use.length);
    set(color, k.color);
    set(lt, e.lineType);
    set(lw, e.lineWeight);
    set(layer, k.layer);
  }

  private fontInfo(d: DcDrawing, i: number): FontInfo {
    return fontsFromDrawing(d)[i] ?? { face: 'Arial', bold: false, italic: false };
  }

  dcgettextdata(x: Ref, y: Ref, c: Ref, xchar: Ref, xline: Ref, angle: Ref, height: Ref, width: Ref, font: Ref, style: Ref, flags: Ref, color: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.Text) return;
    const k = this.common(e, doc.drawing);
    const f = this.fontInfo(doc.drawing, e.i1);
    set(x, e.x);
    set(y, e.y);
    set(c, e.text.text);
    set(xchar, e.charSpacing);
    set(xline, e.lineSpacing);
    set(angle, e.angle);
    set(height, e.height);
    set(width, e.width);
    set(font, f.face);
    set(style, styleOf(f));
    set(flags, e.textFlags >> 1);
    set(color, k.color);
    set(layer, k.layer);
  }

  dcgetctextdata(x: Ref, y: Ref, c: Ref, xchar: Ref, angle: Ref, height: Ref, rad: Ref, font: Ref, style: Ref, flags: Ref, color: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.CText) return;
    const k = this.common(e, doc.drawing);
    const f = this.fontInfo(doc.drawing, e.i1);
    const g = e.geom;
    set(x, g[0]);
    set(y, g[1]);
    set(c, e.text.text);
    set(xchar, g[2]);
    set(angle, g[4]);
    set(height, g[5]);
    set(rad, g[3]);
    set(font, f.face);
    set(style, styleOf(f));
    set(flags, e.i3 >> 1);
    set(color, k.color);
    set(layer, k.layer);
  }

  dcgetsptextdata(vert: Ref, num: Ref, c: Ref, xchar: Ref, height: Ref, font: Ref, style: Ref, flags: Ref, color: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.SpText) return;
    const k = this.common(e, doc.drawing);
    const f = this.fontInfo(doc.drawing, e.i1);
    const through = e.points.filter((_, i) => i % 3 === 0);
    const max = bround(toNum(num.get()));
    const use = max > 0 ? through.slice(0, max) : through;
    writeArray(vert, flat(use));
    set(num, use.length);
    set(c, e.text.text);
    set(xchar, e.geom[0]);
    set(height, e.geom[1]);
    set(font, f.face);
    set(style, styleOf(f));
    set(flags, e.i2 >> 1);
    set(color, k.color);
    set(layer, k.layer);
  }

  dcgetdimdata(xa: Ref, ya: Ref, xb: Ref, yb: Ref, xt: Ref, yt: Ref, c: Ref, dimtype: Ref, extline: Ref, dimangle: Ref, extangle: Ref, height: Ref, font: Ref, style: Ref, color: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.Dimension) return;
    const k = this.common(e, doc.drawing);
    const f = this.fontInfo(doc.drawing, e.i1);
    const g = e.geom;
    set(xa, g[0]);
    set(ya, g[1]);
    set(xb, g[2]);
    set(yb, g[3]);
    set(xt, g[4]);
    set(yt, g[5]);
    set(c, e.text.text);
    set(dimtype, e.lineType);
    set(extline, (e.lineWeight & 8 ? 0 : 1) | (e.lineWeight & 16 ? 0 : 2));
    set(dimangle, g[7]);
    set(extangle, g[8]);
    set(height, g[6]);
    set(font, f.face);
    set(style, styleOf(f));
    set(color, k.color);
    set(layer, k.layer);
  }

  dcgetgroupdata(x: Ref, y: Ref, name: Ref, scale: Ref, angle: Ref, mirror: Ref, layer: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.Insert) return;
    const g = doc.drawing.groups.find((q) => q.id === e.group);
    set(x, e.x);
    set(y, e.y);
    set(name, g?.name.text ?? '');
    set(scale, e.scale);
    set(angle, e.angle);
    set(mirror, (e.i & 1) !== 0);
    set(layer, this.layerName(doc.drawing, e.layer));
  }

  dcgetpicturedata(type: Ref, x: Ref, y: Ref, w: Ref, h: Ref, ow: Ref, oh: Ref, layer: Ref, angle: Ref, mirror: Ref): void {
    const { e, doc } = this.cur();
    if (e.type !== EntityType.Picture) return;
    const r = e.rect;
    set(type, 1);
    set(x, Math.min(r.x1, r.x2));
    set(y, Math.min(r.y1, r.y2));
    set(w, Math.abs(r.x2 - r.x1));
    set(h, Math.abs(r.y1 - r.y2));
    set(ow, e.i2[0]);
    set(oh, e.i2[1]);
    set(layer, this.layerName(doc.drawing, e.layer));
    set(angle, e.d3[0] ?? 0);
    set(mirror, false);
  }

  dcgetobjectbox(l: Ref, b: Ref, r: Ref, t: Ref): void {
    const { e } = this.cur();
    let box = e.rect;
    if (e.type === EntityType.Spline) box = rectOf(bezierPoints(e.points));
    set(l, Math.min(box.x1, box.x2));
    set(b, Math.min(box.y1, box.y2));
    set(r, Math.max(box.x1, box.x2));
    set(t, Math.max(box.y1, box.y2));
  }

  dcgetobjectlayer(r: Ref): void {
    const { e, doc } = this.cur();
    set(r, this.layerName(doc.drawing, e.layer));
  }

  dcgetextentrect(l: Ref, b: Ref, r: Ref, t: Ref): void {
    const d = this.doc();
    d.flush();
    const bb = d.bounds;
    set(l, bb?.minX ?? 0);
    set(b, bb?.minY ?? 0);
    set(r, bb?.maxX ?? 0);
    set(t, bb?.maxY ?? 0);
  }

  dccopycurrentpicturetofile(): void {
    throw new BasicError('Pictures cannot be saved to files from a macro in this version');
  }
  private async exportScreen(path: unknown, dpi: unknown, kind: 'bmp' | 'jpg'): Promise<void> {
    const w = this.host.active();
    if (!w) throw new BasicError('No drawing is open');
    if (!this.host.exportScreen) throw new BasicError('Screen export to a file needs the Windows version of eDeltaCAD');
    this.doc().flush();
    await this.symbolCall(() => this.host.exportScreen!(w, toStr(path), kind, bround(toNum(dpi))));
  }
  async dcexportscreentobmpfile(path: unknown, dpi: unknown): Promise<void> {
    await this.exportScreen(path, dpi, 'bmp');
  }
  async dcexportscreentojpgfile(path: unknown, dpi: unknown): Promise<void> {
    await this.exportScreen(path, dpi, 'jpg');
  }
  dccopybmpfiletoclipboard(): void {
    throw new BasicError('Picture files cannot be read from a macro in this version');
  }
  dccopyjpgfiletoclipboard(): void {
    throw new BasicError('Picture files cannot be read from a macro in this version');
  }
  async dcexecutecommand(cmd: unknown, wait: unknown): Promise<void> {
    if (!this.host.execute) throw new BasicError('A web browser cannot run Windows commands: use the Windows version of eDeltaCAD');
    await this.symbolCall(() => this.host.execute!(toStr(cmd), toBool(wait)));
  }

  dcreadinput(s: unknown): number {
    return this.host.readInput(toStr(s));
  }

  dcclearundo(): void {
    for (const w of this.host.windows()) w.doc.clearUndo();
  }
}

export { sizeOf };
