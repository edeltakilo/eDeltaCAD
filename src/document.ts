/**
 * An open drawing: the parsed file plus the derived primitives used for display.
 */
import type { FileHandleLike } from './files';
import type { DcDrawing } from './format/types';
import type { Bounds, Primitive } from './render/geometry';
import { drawingPrimitives, primitiveBounds } from './render/geometry';
import type { FontInfo, RenderSettings } from './render/renderer';
import { fontsFromDrawing, settingsFromDrawing } from './render/renderer';

export class DrawingDocument {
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
    this.prims = drawingPrimitives(this.drawing);
    this.bounds = primitiveBounds(this.prims);
    this.settings = settingsFromDrawing(this.drawing);
    this.fonts = fontsFromDrawing(this.drawing);
  }

  get scale(): number {
    return this.drawing.header.scale || 1;
  }

  get unitsLabel(): string {
    const units = this.drawing.header.units?.text || 'Inches';
    const s = this.scale;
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
