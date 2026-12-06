/**
 * An open drawing: the parsed file plus the derived primitives used for display.
 */
import { objectPoints } from './edit/entities';
import { HitIndex } from './edit/hit';
import type { FileHandleLike } from './files';
import type { DcDrawing, DcEntity, DcFont, DcGroup, DcLayer } from './format/types';
import type { Bounds, Primitive, Pt } from './render/geometry';
import { drawingPrimitives, primitiveBounds } from './render/geometry';
import type { FontInfo, RenderSettings } from './render/renderer';
import { fontsFromDrawing, settingsFromDrawing } from './render/renderer';

/** Everything an edit can change, kept whole so undo and redo are simple swaps. */
interface Snapshot {
  label: string;
  entities: DcEntity[];
  groups: DcGroup[];
  fonts: DcFont[];
  layers: DcLayer[];
  layersOn: number[];
  currentLayer: number;
  /** Everything else in the header (scale, units, line and dimension data). */
  header: DcDrawing['header'];
  selection: number[];
}

/** The layer table and its on/off bits, as a layer edit replaces them. */
export interface LayerState {
  layers: DcLayer[];
  /** 256 bits, one per layer id (DeltaCad's eight 32-bit words). */
  layersOn: number[];
  currentLayer: number;
}

export function layerIsOn(on: readonly number[], id: number): boolean {
  return id < 0 || id > 255 ? true : ((on[id >> 5] ?? 0) >>> (id & 31)) & 1 ? true : false;
}

export function setLayerOn(on: readonly number[], id: number, value: boolean): number[] {
  const out = Array.from({ length: 8 }, (_, i) => on[i] ?? 0);
  if (id < 0 || id > 255) return out;
  const bit = 1 << (id & 31);
  out[id >> 5] = value ? (out[id >> 5] | bit) : (out[id >> 5] & ~bit);
  return out;
}

/** DeltaCad keeps many undo levels; this caps memory on long sessions. */
export const UNDO_LEVELS = 200;

export class DrawingDocument {
  /** Selected entities, by index into drawing.entities. */
  selection = new Set<number>();
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private hitIndex: HitIndex | null = null;
  private snapCache: Pt[] | null = null;
  /** The last box drawn with Select (for Set Print Region). */
  lastSelectBox: Bounds | null = null;
  /** View > View Layer: show only this layer until the next view change (not saved). */
  viewLayer: number | null = null;
  /** Called after every change to the drawing (edits, undo, redo). */
  onChange: (() => void)[] = [];

  prims: Primitive[] = [];
  bounds: Bounds | null = null;
  settings!: RenderSettings;
  fonts!: FontInfo[];
  modified = false;
  /** Where Save writes, when the browser gave us a file handle. */
  handle?: FileHandleLike;

  constructor(
    public drawing: DcDrawing,
    /** File name shown in the title bar, e.g. "HOUSE.DC" or "Sheet1". */
    public name: string,
    /** False for a new drawing that has never been saved. */
    public named: boolean,
  ) {
    this.rebuild();
  }

  rebuild(): void {
    this.prims = drawingPrimitives(this.drawing, (e) => this.isVisible(e));
    this.bounds = primitiveBounds(this.prims);
    this.settings = settingsFromDrawing(this.drawing);
    this.fonts = fontsFromDrawing(this.drawing);
    this.hitIndex = null;
    this.snapCache = null;
  }

  /** Is this object's layer on (and, while viewing a single layer, the one being viewed)? */
  isVisible(e: DcEntity): boolean {
    const id = this.drawing.header.layers[e.layer]?.flags ?? e.layer;
    if (this.viewLayer !== null) return e.layer === this.viewLayer;
    return layerIsOn(this.drawing.header.ints8, id);
  }

  get layerState(): LayerState {
    const h = this.drawing.header;
    return { layers: h.layers, layersOn: h.ints8, currentLayer: h.currentLayer };
  }

  /** Change layers (and optionally objects) as one undoable step. */
  commitLayers(label: string, state: LayerState, entities = this.drawing.entities): void {
    this.pushUndo(label);
    this.applyLayers(state);
    if (entities !== this.drawing.entities) this.selection = new Set();
    this.drawing.entities = entities;
    this.changed();
  }

  /** Replace header values (and optionally the objects) as one undoable step. */
  commitHeader(label: string, changes: Partial<DcDrawing['header']>, entities = this.drawing.entities): void {
    this.pushUndo(label);
    this.drawing.header = { ...this.drawing.header, ...changes };
    if (entities !== this.drawing.entities) this.selection = new Set();
    this.drawing.entities = entities;
    this.changed();
  }

  private applyLayers(s: LayerState): void {
    const h = this.drawing.header;
    h.layers = s.layers;
    h.ints8 = s.layersOn;
    h.currentLayer = s.currentLayer;
  }

  get hits(): HitIndex {
    this.flush();
    return (this.hitIndex ??= new HitIndex(this.prims));
  }

  /** Every object point of the drawing, for Snap to Nearest Point. */
  get snapPoints(): Pt[] {
    if (!this.snapCache) {
      const out: Pt[] = [];
      for (const e of this.drawing.entities) if (this.isVisible(e)) objectPoints(e, this.drawing, out);
      this.snapCache = out;
    }
    return this.snapCache;
  }

  private snapshot(label: string): Snapshot {
    return {
      label,
      entities: this.drawing.entities,
      groups: this.drawing.groups,
      fonts: this.drawing.header.fonts,
      layers: this.drawing.header.layers,
      layersOn: this.drawing.header.ints8,
      currentLayer: this.drawing.header.currentLayer,
      header: { ...this.drawing.header },
      selection: [...this.selection],
    };
  }

  private restore(s: Snapshot): void {
    this.drawing.header = { ...s.header };
    this.drawing.entities = s.entities;
    this.drawing.groups = s.groups;
    this.drawing.header.fonts = s.fonts;
    this.applyLayers(s);
    this.selection = new Set(s.selection);
  }

  /**
   * Replace the drawing's entities as one undoable step. `selection` is the
   * selection afterwards (indices into the new list); it defaults to none.
   */
  commit(label: string, entities: DcEntity[], opts: { selection?: Iterable<number>; fonts?: DcFont[]; groups?: DcGroup[] } = {}): void {
    this.pushUndo(label);
    this.drawing.entities = entities;
    if (opts.fonts) this.drawing.header.fonts = opts.fonts;
    if (opts.groups) this.drawing.groups = opts.groups;
    this.selection = new Set(opts.selection ?? []);
    this.changed();
  }

  /** Add entities at the top of the drawing order. Returns their indices. */
  add(label: string, entities: DcEntity[], fonts?: DcFont[]): number[] {
    const start = this.drawing.entities.length;
    this.commit(label, [...this.drawing.entities, ...entities], { fonts });
    return entities.map((_, i) => start + i);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push(this.snapshot(s.label));
    this.restore(s);
    this.changed();
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push(this.snapshot(s.label));
    this.restore(s);
    this.changed();
    return true;
  }

  private changed(): void {
    this.modified = true;
    if (this.batch) {
      // A macro is running: rebuild the display data only when it is needed.
      this.stale = true;
      this.batchDirty = true;
      return;
    }
    this.rebuild();
    for (const f of this.onChange) f();
  }

  private batch: Snapshot | null = null;
  private batchDirty = false;
  private stale = false;

  /** Start collecting edits into one undo step (a macro run). */
  beginBatch(label: string): void {
    if (this.batch) return;
    this.batch = this.snapshot(label);
    this.batchDirty = false;
  }

  /** Bring the display data up to date with the edits so far. */
  flush(): void {
    if (!this.stale) return;
    this.stale = false;
    this.rebuild();
  }

  /** Show the edits so far (redraw every window of this drawing). */
  publish(): void {
    this.flush();
    for (const f of this.onChange) f();
  }

  /** Finish the batch: everything since beginBatch becomes one undo step. */
  endBatch(): void {
    const b = this.batch;
    if (!b) return;
    this.batch = null;
    if (this.batchDirty) {
      this.undoStack.push(b);
      if (this.undoStack.length > UNDO_LEVELS) this.undoStack.shift();
      this.redoStack = [];
    }
    this.batchDirty = false;
    this.publish();
  }

  /** dcClearUndo. */
  clearUndo(): void {
    this.undoStack = [];
    this.redoStack = [];
    if (this.batch) {
      this.batch = this.snapshot(this.batch.label);
      this.batchDirty = false;
    }
  }

  private pushUndo(label: string): void {
    if (this.batch) return;
    this.undoStack.push(this.snapshot(label));
    if (this.undoStack.length > UNDO_LEVELS) this.undoStack.shift();
    this.redoStack = [];
  }

  get scale(): number {
    return this.drawing.header.scale || 1;
  }

  get unitsLabel(): string {
    const units = this.drawing.header.units?.text || 'Inches';
    // Real size to paper size: the drawing scale is in units per paper inch.
    const s = this.scale / (this.drawing.header.unitScale || 1);
    const ratio = s >= 1 ? `1:${trim(s)}` : `${trim(1 / s)}:1`;
    return `${units} ${ratio}`;
  }

  get layerNames(): string[] {
    return this.drawing.header.layers.map((l) => l.name.text);
  }
}

function trim(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}
