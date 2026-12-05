/**
 * Commands that take input in the drawing. Each one walks through steps; every
 * step says what it accepts in its prompt, as DeltaCad's Instruction Line does.
 */
import type { DrawingDocument } from '../document';
import type { NewProps } from '../edit/entities';
import type { DcEntity } from '../format/types';
import type { FontInfo } from '../render/renderer';
import type { Pt } from '../render/geometry';
import type { DrawingWindow } from '../ui/drawingWindow';

export interface Modifiers {
  ctrl: boolean;
  shift: boolean;
}

export interface DimensionSettings {
  /** Index into the Precision drop-down. */
  precision: number;
  arrowsIn: boolean;
  font: FontInfo;
  /** Text height in points. */
  height: number;
  /** Text after a diameter (" DIA") and a radius (" R"). */
  diameterSuffix: string;
  radiusSuffix: string;
  /** Put that text before the number instead (Dimension Startup Options). */
  diameterBefore?: boolean;
  radiusBefore?: boolean;
  /** Precision drop-down index for angles (defaults to the length precision). */
  anglePrecision?: number;
  /** Write 0.50 rather than .50 (DeltaCad's default). */
  leadingZero?: boolean;
}

/** What Copy Properties copies: each field is set only when its box was checked. */
export interface CopiedProps {
  lineType?: number;
  lineWeight?: number;
  layer?: number;
  /** Palette index. */
  color?: number;
}

export interface TextSettings {
  font: FontInfo;
  /** Points. */
  height: number;
  angle: number;
  /** Insertion point and justification, in the stored flag bits. */
  flags: number;
  charSpacing: number;
  lineSpacing: number;
}

/** What a tool can ask of the application. */
export interface ToolHost {
  readonly doc: DrawingDocument;
  readonly win: DrawingWindow;
  /** Colour, line type, weight and layer for new objects from the tool's toolbar tab. */
  props(tab: string): NewProps;
  textSettings(): TextSettings;
  /** The Dimension tab's precision, arrow direction and font. */
  dimSettings(): DimensionSettings;
  /** The Select tab's Copy toggle. */
  copyMode(): boolean;
  /** Base point for Move, Rotate and Scale (Set Base Point), or null for the selection centre. */
  basePoint: Pt | null;
  /** The last point entered, for offsets. */
  lastPoint: Pt | null;
  /** Show the next prompt. */
  refresh(): void;
  /** Show a one-off message on the Instruction Line. */
  message(text: string): void;
  /** Leave this command and start another. */
  startCommand(id: number): void;
  /** Open the Edit Object dialog for an object. */
  editObject(index: number): Promise<void>;
  /** The Copy Properties dialog for the object picked first; null if cancelled. */
  copyProperties(from: DcEntity): Promise<CopiedProps | null>;
  /** Ask a yes/no style question in a dialog. */
  askText(title: string, label: string, value: string): Promise<string | null>;
}

export interface Tool {
  /** Menu command id. */
  readonly id: number;
  /** Toolbar tab whose properties new objects take. */
  readonly tab: string;
  prompt(): string;
  /** True when the current step picks an existing object instead of a point. */
  picksObjects?(): boolean;
  /** Which objects can be picked at this step. */
  accepts?(e: DcEntity, index: number): boolean;
  /** A point: a click (after snapping) or typed X,Y. */
  point?(p: Pt, mods: Modifiers): void;
  /** A click on an object, in steps that pick objects. */
  object?(index: number, at: Pt, mods: Modifiers): void;
  /** A single typed number (length, radius, angle, count). Return false if not accepted. */
  number?(v: number): boolean;
  /** Two typed numbers that are not a point, such as angle,count. Return false to treat them as X,Y. */
  pair?(a: number, b: number): boolean;
  /** When true, typed characters are text for the tool, not numbers. */
  takesText?(): boolean;
  text?(s: string): void;
  /** Enter with nothing typed, or a right click. */
  enter?(): void;
  /** Esc: return true if a half-finished object was dropped (the command stays active). */
  cancel?(): boolean;
  /** Objects to draw as a rubber band, given the cursor. */
  preview?(cursor: Pt): DcEntity[];
  /** Extra screen markers. */
  overlay?(ctx: CanvasRenderingContext2D, w: DrawingWindow, cursor: Pt | null): void;
  /** Point the rubber band starts from, so a typed offset knows its origin. */
  anchor?(): Pt | null;
}

export type ToolFactory = (host: ToolHost) => Tool;

/** Format a point the way prompts show defaults: (1, 1). */
export function fmtPt(p: Pt): string {
  return `(${fmt(p.x)}, ${fmt(p.y)})`;
}

export function fmt(v: number): string {
  return String(+v.toFixed(4));
}
