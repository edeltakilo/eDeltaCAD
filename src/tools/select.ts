/**
 * Select tab and Edit tab commands: selecting, moving, rotating, scaling,
 * mirroring, erasing, z-order and pasting.
 */
import {
  applySim,
  fontIndexFor,
  mirrorAcross,
  rotationAbout,
  scaleAbout,
  transformEntity,
  translation,
  withBounds,
  type Similarity,
} from '../edit/entities';
import type { DcDrawing, DcEntity, DcFont } from '../format/types';
import { EntityType } from '../format/types';
import type { Bounds, Pt } from '../render/geometry';
import { lineEndpoints } from '../render/geometry';
import type { DrawingWindow } from '../ui/drawingWindow';
import { fmt, fmtPt, type Modifiers, type Tool, type ToolHost } from './tool';

/** Command ids used here. */
export const SelectCmd = {
  Select: 8037,
  SelectPolygon: 8049,
  BasePoint: 8038,
  Move: 8039,
  Rotate: 8040,
  Mirror: 8041,
  Scale: 8042,
  Group: 8043,
  EraseSelected: 8044,
  Paste: 8030,
  EraseObject: 8054,
  ZTop: 8060,
  ZBottom: 8061,
} as const;

function dashedBox(ctx: CanvasRenderingContext2D, w: DrawingWindow, a: Pt, b: Pt): void {
  const p = w.view.toScreen(a);
  const q = w.view.toScreen(b);
  ctx.save();
  ctx.strokeStyle = w.background === 'black' ? '#fff' : '#000';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.min(p.x, q.x) + 0.5, Math.min(p.y, q.y) + 0.5, Math.abs(q.x - p.x), Math.abs(q.y - p.y));
  ctx.restore();
}

function dashedPath(ctx: CanvasRenderingContext2D, w: DrawingWindow, pts: Pt[], closed: boolean): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = w.background === 'black' ? '#fff' : '#000';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  pts.forEach((p, i) => {
    const s = w.view.toScreen(p);
    if (i) ctx.lineTo(s.x, s.y);
    else ctx.moveTo(s.x, s.y);
  });
  if (closed) ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** Select objects (8037): click objects, or two corners of a box. Ctrl+click toggles. */
export class SelectTool implements Tool {
  readonly id = SelectCmd.Select;
  readonly tab = 'Select';
  private corner: Pt | null = null;
  private toggle = false;

  constructor(private host: ToolHost) {}

  prompt(): string {
    return this.corner ? 'Select second corner of the box' : 'Select objects, or select first corner of a box around objects';
  }

  picksObjects(): boolean {
    return !this.corner;
  }

  object(index: number, _at: Pt, mods: Modifiers): void {
    const sel = this.host.doc.selection;
    if (mods.ctrl && sel.has(index)) sel.delete(index);
    else sel.add(index);
    this.host.refresh();
  }

  point(p: Pt, mods: Modifiers): void {
    if (!this.corner) {
      this.corner = p;
      this.toggle = mods.ctrl;
      this.host.refresh();
      return;
    }
    const a = this.corner;
    this.corner = null;
    const box: Bounds = { minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) };
    // Set Print Region's "Set to Last Select" uses this box.
    this.host.doc.lastSelectBox = box;
    const sel = this.host.doc.selection;
    for (const i of this.host.doc.hits.inside(box)) {
      if (this.toggle && sel.has(i)) sel.delete(i);
      else sel.add(i);
    }
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.corner) return false;
    this.corner = null;
    return true;
  }

  overlay(ctx: CanvasRenderingContext2D, w: DrawingWindow, cursor: Pt | null): void {
    if (this.corner && cursor) dashedBox(ctx, w, this.corner, cursor);
  }
}

/** Select objects in polygon (8049): points, Enter selects everything inside. */
export class SelectPolygonTool implements Tool {
  readonly id = SelectCmd.SelectPolygon;
  readonly tab = 'Select';
  private pts: Pt[] = [];

  constructor(private host: ToolHost) {}

  prompt(): string {
    return this.pts.length < 3
      ? 'Select next point of the polygon or enter X,Y'
      : 'Select next point of the polygon, enter X,Y, or press ENTER to select the objects inside';
  }

  point(p: Pt): void {
    this.pts.push(p);
    this.host.refresh();
  }

  enter(): void {
    if (this.pts.length >= 3) for (const i of this.host.doc.hits.insidePolygon(this.pts)) this.host.doc.selection.add(i);
    this.pts = [];
    this.host.refresh();
  }

  cancel(): boolean {
    if (!this.pts.length) return false;
    this.pts = [];
    return true;
  }

  overlay(ctx: CanvasRenderingContext2D, w: DrawingWindow, cursor: Pt | null): void {
    dashedPath(ctx, w, cursor ? [...this.pts, cursor] : this.pts, true);
  }
}

/** Set base point (8038). */
export class BasePointTool implements Tool {
  readonly id = SelectCmd.BasePoint;
  readonly tab = 'Select';

  constructor(private host: ToolHost) {}

  prompt(): string {
    return 'Select base point for move, rotate and scale, or enter X,Y';
  }

  point(p: Pt): void {
    this.host.basePoint = p;
    this.host.startCommand(SelectCmd.Select);
  }
}

/**
 * Apply a transform to the selected objects, or to copies of them when Copy is on.
 * The selection follows the result so a repeat keeps going from there.
 */
export function transformSelection(host: ToolHost, label: string, m: Similarity, times = 1): void {
  const doc = host.doc;
  const d = doc.drawing;
  const sel = [...doc.selection].sort((a, b) => a - b);
  if (!sel.length) return;
  if (host.copyMode()) {
    const out = [...d.entities];
    let src = sel.map((i) => d.entities[i]);
    let newSel: number[] = [];
    for (let k = 0; k < times; k++) {
      src = src.map((e) => transformEntity(d, e, m, false));
      newSel = src.map((_, i) => out.length + i);
      out.push(...src);
    }
    doc.commit(label, out, { selection: newSel });
  } else {
    const out = [...d.entities];
    for (const i of sel) out[i] = transformEntity(d, out[i], m, false);
    doc.commit(label, out, { selection: sel });
  }
  if (host.basePoint) host.basePoint = applySim(m, host.basePoint);
}

/** Base point for Move, Rotate and Scale: the set base point or the centre of the selection. */
export function selectionBase(host: ToolHost): Pt | null {
  if (host.basePoint) return host.basePoint;
  const b = host.doc.hits.boundsOf(host.doc.selection);
  return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : null;
}

abstract class SelectionTool implements Tool {
  abstract readonly id: number;
  readonly tab = 'Select';

  constructor(protected host: ToolHost) {}

  abstract prompt(): string;

  protected get hasSelection(): boolean {
    return this.host.doc.selection.size > 0;
  }

  protected noSelection(): string {
    return 'No objects are selected. Use Select Objects (F3) to select objects first';
  }
}

/** Move selected objects (8039): new location or offset; Enter repeats. */
export class MoveTool extends SelectionTool {
  readonly id = SelectCmd.Move;
  private lastOffset: Pt | null = null;

  prompt(): string {
    if (!this.hasSelection) return this.noSelection();
    return this.lastOffset
      ? `Select new base point, enter X,Y, or press ENTER for ${fmtPt(this.lastOffset)}`
      : 'Select new base point or enter X,Y';
  }

  anchor(): Pt | null {
    return selectionBase(this.host);
  }

  point(p: Pt): void {
    const base = selectionBase(this.host);
    if (!base) return;
    this.apply({ x: p.x - base.x, y: p.y - base.y });
  }

  private apply(off: Pt): void {
    if (!this.hasSelection) return;
    const base = selectionBase(this.host)!;
    transformSelection(this.host, this.host.copyMode() ? 'Copy' : 'Move', translation(off.x, off.y));
    this.lastOffset = off;
    if (!this.host.basePoint) this.host.lastPoint = { x: base.x + off.x, y: base.y + off.y };
    this.host.refresh();
  }

  enter(): void {
    if (this.lastOffset) this.apply(this.lastOffset);
  }

  overlay(ctx: CanvasRenderingContext2D, w: DrawingWindow, cursor: Pt | null): void {
    // An outline box shows where the objects will land.
    const b = this.host.doc.hits.boundsOf(this.host.doc.selection);
    const base = selectionBase(this.host);
    if (!b || !base || !cursor) return;
    const dx = cursor.x - base.x;
    const dy = cursor.y - base.y;
    dashedBox(ctx, w, { x: b.minX + dx, y: b.minY + dy }, { x: b.maxX + dx, y: b.maxY + dy });
  }
}

/** Rotate selected objects (8040): angle, or angle,count with Copy on; Enter repeats. */
export class RotateTool extends SelectionTool {
  readonly id = SelectCmd.Rotate;
  private last: number | null = null;

  prompt(): string {
    if (!this.hasSelection) return this.noSelection();
    const base = 'Enter rotation angle (counter-clockwise is positive), or angle,count to make copies';
    return this.last !== null ? `${base}, or press ENTER for ${fmt(this.last)}` : base;
  }

  private apply(angle: number, times = 1): void {
    const c = selectionBase(this.host);
    if (!c) return;
    transformSelection(this.host, 'Rotate', rotationAbout(c, angle), times);
    this.last = angle;
    this.host.refresh();
  }

  number(v: number): boolean {
    if (!this.hasSelection) return true;
    this.apply(v);
    return true;
  }

  pair(a: number, b: number): boolean {
    if (!this.hasSelection) return true;
    const n = Math.round(b);
    if (!this.host.copyMode() && n > 1) {
      this.host.message('Turn on Copy to rotate several copies');
      return true;
    }
    this.apply(a, Math.max(1, n));
    return true;
  }

  enter(): void {
    if (this.last !== null) this.apply(this.last);
  }

  point(): void {
    this.host.message('Enter the rotation angle in degrees');
  }
}

/** Scale selected objects (8042): factor; Enter repeats. */
export class ScaleTool extends SelectionTool {
  readonly id = SelectCmd.Scale;
  private last: number | null = null;

  prompt(): string {
    if (!this.hasSelection) return this.noSelection();
    const base = 'Enter scale factor';
    return this.last !== null ? `${base}, or press ENTER for ${fmt(this.last)}` : base;
  }

  private apply(f: number): void {
    const c = selectionBase(this.host);
    if (!c) return;
    if (!(f > 0)) {
      this.host.message('The scale factor must be more than 0');
      return;
    }
    transformSelection(this.host, 'Scale', scaleAbout(c, f));
    this.last = f;
    this.host.refresh();
  }

  number(v: number): boolean {
    if (this.hasSelection) this.apply(v);
    return true;
  }

  enter(): void {
    if (this.last !== null) this.apply(this.last);
  }

  point(): void {
    this.host.message('Enter the scale factor');
  }
}

/** Mirror selected objects (8041): pick a mirror line. */
export class MirrorTool extends SelectionTool {
  readonly id = SelectCmd.Mirror;

  prompt(): string {
    return this.hasSelection ? 'Select mirror line' : this.noSelection();
  }

  picksObjects(): boolean {
    return this.hasSelection;
  }

  accepts(e: DcEntity): boolean {
    return e.type === EntityType.Line;
  }

  object(index: number): void {
    const e = this.host.doc.drawing.entities[index];
    if (e?.type !== EntityType.Line) return;
    const [a, b] = lineEndpoints(e);
    transformSelection(this.host, 'Mirror', mirrorAcross(a, b));
    this.host.refresh();
  }
}

/** Erase selected objects (8044): Enter confirms. */
export class EraseSelectedTool extends SelectionTool {
  readonly id = SelectCmd.EraseSelected;

  prompt(): string {
    return this.hasSelection ? 'Press ENTER to erase the selected objects' : this.noSelection();
  }

  enter(): void {
    eraseSelection(this.host);
    this.host.startCommand(SelectCmd.Select);
  }
}

/** Group Selected Objects (8043): the selection becomes one inserted group, named on the Data Entry Line. */
export class GroupTool extends SelectionTool {
  readonly id = SelectCmd.Group;

  private suggested(): string {
    const names = new Set(this.host.doc.drawing.groups.map((g) => g.name.text.toLowerCase()));
    let n = 1;
    while (names.has(`group${n}`)) n++;
    return `Group${n}`;
  }

  prompt(): string {
    return this.hasSelection ? `Enter a name for the group, or press ENTER for ${this.suggested()}` : this.noSelection();
  }

  takesText(): boolean {
    return this.hasSelection;
  }

  text(s: string): void {
    this.make(s.trim() || this.suggested());
  }

  enter(): void {
    if (this.hasSelection) this.make(this.suggested());
  }

  private make(name: string): void {
    const doc = this.host.doc;
    const d = doc.drawing;
    if (d.groups.some((g) => g.name.text.toLowerCase() === name.toLowerCase())) {
      this.host.message(`There is already a group named ${name}`);
      return;
    }
    const base = selectionBase(this.host) ?? { x: 0, y: 0 };
    const sel = [...doc.selection].sort((a, b) => a - b);
    const m = translation(-base.x, -base.y);
    const id = Math.max(51, ...d.groups.map((g) => g.id)) + 1;
    const group = { id, name: { text: name, raw: name }, entities: sel.map((i) => transformEntity(d, d.entities[i], m, false)) };
    const first = d.entities[sel[0]];
    const insert = withBounds({ ...d, groups: [...d.groups, group] }, {
      lineType: 0,
      lineWeight: 0,
      flags: 0,
      color: first.color,
      layer: d.header.currentLayer,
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
    const keep = d.entities.filter((_, i) => !doc.selection.has(i));
    doc.commit('Group', [...keep, insert], { groups: [...d.groups, group], selection: [keep.length] });
    this.host.startCommand(SelectCmd.Select);
  }
}

/** The objects of an inserted group, placed where the insert puts them. */
export function ungroupInsert(d: DcDrawing, e: DcEntity): DcEntity[] {
  if (e.type !== EntityType.Insert) return [e];
  const g = d.groups.find((x) => x.id === e.group);
  if (!g) return [];
  const m = { angle: e.angle, scale: e.scale, mirror: false, dx: e.x, dy: e.y };
  return g.entities.map((c) => transformEntity(d, c, m, false));
}

export function eraseSelection(host: ToolHost): void {
  const doc = host.doc;
  if (!doc.selection.size) return;
  doc.commit('Erase', doc.drawing.entities.filter((_, i) => !doc.selection.has(i)));
}

/** Erase an object (8054). */
export class EraseObjectTool implements Tool {
  readonly id = SelectCmd.EraseObject;
  readonly tab = 'Edit';

  constructor(private host: ToolHost) {}

  prompt(): string {
    return 'Select object to erase';
  }

  picksObjects(): boolean {
    return true;
  }

  object(index: number): void {
    const doc = this.host.doc;
    doc.commit('Erase', doc.drawing.entities.filter((_, i) => i !== index));
    this.host.refresh();
  }
}

/** Z-order top (8060) and bottom (8061). */
export class ZOrderTool implements Tool {
  readonly id: number;
  readonly tab = 'Edit';

  constructor(
    private host: ToolHost,
    private top: boolean,
  ) {
    this.id = top ? SelectCmd.ZTop : SelectCmd.ZBottom;
  }

  prompt(): string {
    return this.top ? 'Select object to bring to the top' : 'Select object to send to the bottom';
  }

  picksObjects(): boolean {
    return true;
  }

  object(index: number): void {
    const doc = this.host.doc;
    const list = doc.drawing.entities;
    const e = list[index];
    const rest = list.filter((_, i) => i !== index);
    doc.commit(this.top ? 'Z-order top' : 'Z-order bottom', this.top ? [...rest, e] : [e, ...rest]);
    this.host.refresh();
  }
}

/** Objects copied with Edit > Copy or Cut, and the point they are pasted by. */
export interface Clipboard {
  entities: DcEntity[];
  base: Pt;
  /** Fonts the text objects refer to. */
  fonts?: DcFont[];
  /** The drawing they came from. Group inserts only paste back into it, where their group exists. */
  source: object;
}

/** Paste (8030): insertion point; repeats until Esc. */
export class PasteTool implements Tool {
  readonly id = SelectCmd.Paste;
  readonly tab = 'Select';

  constructor(
    private host: ToolHost,
    private clip: Clipboard,
  ) {}

  prompt(): string {
    return 'Select insertion point or enter X,Y';
  }

  point(p: Pt): void {
    const doc = this.host.doc;
    const d = doc.drawing;
    const m = translation(p.x - this.clip.base.x, p.y - this.clip.base.y);
    let fonts = d.header.fonts;
    const src = this.clip.fonts;
    // Text keeps its typeface: point it at the same font in this drawing.
    const remap = (e: DcEntity): DcEntity => {
      if (!src || this.clip.source === d) return e;
      if (e.type !== EntityType.Text && e.type !== EntityType.CText && e.type !== EntityType.SpText && e.type !== EntityType.Dimension) return e;
      const f = src[e.i1];
      if (!f) return { ...e, i1: 0 };
      const r = fontIndexFor(fonts, { face: f.face.text, bold: f.logfont[4] >= 600, italic: !!f.logfont[5] });
      fonts = r.fonts;
      return { ...e, i1: r.index };
    };
    const ents = this.clip.entities
      .filter((e) => e.type !== EntityType.Insert || this.clip.source === d)
      .map((e) => transformEntity(d, remap(e), m, false));
    const start = d.entities.length;
    doc.commit('Paste', [...d.entities, ...ents], { selection: ents.map((_, i) => start + i), fonts });
    this.host.refresh();
  }

  overlay(ctx: CanvasRenderingContext2D, w: DrawingWindow, cursor: Pt | null): void {
    if (!cursor) return;
    const b = this.clip.entities.length ? clipBounds(this.clip) : null;
    if (!b) return;
    const dx = cursor.x - this.clip.base.x;
    const dy = cursor.y - this.clip.base.y;
    dashedBox(ctx, w, { x: b.x1 + dx, y: b.y2 + dy }, { x: b.x2 + dx, y: b.y1 + dy });
  }
}

function clipBounds(c: Clipboard) {
  let x1 = Infinity;
  let y1 = -Infinity;
  let x2 = -Infinity;
  let y2 = Infinity;
  for (const e of c.entities) {
    x1 = Math.min(x1, e.rect.x1, e.rect.x2);
    x2 = Math.max(x2, e.rect.x1, e.rect.x2);
    y1 = Math.max(y1, e.rect.y1, e.rect.y2);
    y2 = Math.min(y2, e.rect.y1, e.rect.y2);
  }
  return { x1, y1, x2, y2 };
}
