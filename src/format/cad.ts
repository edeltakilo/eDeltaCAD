/**
 * The plain CAD objects that DXF and DXB files hold. Importers read a file into
 * these, and cadImport turns them into DeltaCad objects; exporters get them from
 * cadExport. Coordinates are drawing units; angles are degrees counter-clockwise.
 */
import type { DcPoint } from './types';

export type Pt = DcPoint;

export interface CadProps {
  layer: string;
  /** 0xRRGGBB, or 'layer' / 'block' for ByLayer and ByBlock. */
  color: number | 'layer' | 'block';
  /** Line type name as the file gives it ('' or BYLAYER for the layer's). */
  lineType: string;
  /** Hundredths of a millimetre; negative for ByLayer/default. */
  lineWeight: number;
}

/** A polyline vertex; bulge is tan(sweep / 4) of an arc to the next vertex. */
export interface CadVertex extends Pt {
  bulge?: number;
}

export type CadShape =
  | { t: 'line'; a: Pt; b: Pt }
  | { t: 'point'; p: Pt }
  | { t: 'circle'; c: Pt; r: number }
  | { t: 'arc'; c: Pt; r: number; a0: number; a1: number }
  /** Major radius rx along `rot` degrees; t0..t1 are parameters in radians (0..2π is whole). */
  | { t: 'ellipse'; c: Pt; rx: number; ry: number; rot: number; t0: number; t1: number }
  | { t: 'poly'; pts: CadVertex[]; closed: boolean; width?: number }
  /** A cubic Bezier chain (3n + 1 points), or a curve through points. */
  | { t: 'spline'; bezier?: Pt[]; through?: Pt[]; closed?: boolean }
  /** A filled triangle or quadrilateral, corners in drawing order. */
  | { t: 'solid'; pts: Pt[] }
  | { t: 'hatch'; loops: Pt[][]; solid: boolean }
  | {
      t: 'text';
      at: Pt;
      /** Height of capital letters, drawing units. */
      height: number;
      angle: number;
      text: string;
      /** 0 left, 1 centre, 2 right. */
      h: number;
      /** 0 baseline, 1 bottom, 2 middle, 3 top. */
      v: number;
      font?: string;
      bold?: boolean;
      italic?: boolean;
      /** Multi-line text wrapped to this width (0: no wrapping). */
      wrap?: number;
    }
  | { t: 'insert'; block: string; at: Pt; sx: number; sy: number; angle: number };

export type CadEntity = CadShape & CadProps;

export interface CadLayer {
  name: string;
  color: number;
  on: boolean;
  lineType: string;
}

export interface CadBlock {
  name: string;
  base: Pt;
  entities: CadEntity[];
}

export interface CadDrawing {
  /** Drawing units per paper inch (written as $DIMSCALE). */
  scale?: number;
  /** Units per inch, if the file says (1 inches, 25.4 millimetres ...). */
  unitsPerInch?: number;
  unitsName?: string;
  layers: CadLayer[];
  blocks: CadBlock[];
  entities: CadEntity[];
}

/** DXF $INSUNITS codes to DeltaCad unit names and units per inch. */
export const INSUNITS: Record<number, { name: string; perInch: number }> = {
  1: { name: 'Inches', perInch: 1 },
  2: { name: 'Feet', perInch: 1 / 12 },
  3: { name: 'Miles (statute)', perInch: 1 / 63360 },
  4: { name: 'Millimeters', perInch: 25.4 },
  5: { name: 'Centimeters', perInch: 2.54 },
  6: { name: 'Meters', perInch: 0.0254 },
  7: { name: 'Kilometers', perInch: 0.0000254 },
  8: { name: 'Microinches', perInch: 1e6 },
  9: { name: 'Mils', perInch: 1000 },
  10: { name: 'Yards', perInch: 1 / 36 },
  11: { name: 'Angstroms', perInch: 2.54e8 },
  12: { name: 'Nanometers', perInch: 2.54e7 },
  13: { name: 'Micrometers', perInch: 25400 },
  14: { name: 'Decimeters', perInch: 0.254 },
  15: { name: 'Decameters', perInch: 0.00254 },
  16: { name: 'Hectometers', perInch: 0.000254 },
  17: { name: 'Gigameters', perInch: 2.54e-11 },
  18: { name: 'Astronomical units', perInch: 0.0254 / 1.495978707e11 },
  19: { name: 'Light years', perInch: 0.0254 / 9.4607304725808e15 },
  20: { name: 'Parsecs', perInch: 0.0254 / 3.0856775814914e16 },
};

export function insunitsFor(perInch: number | undefined): number {
  if (!perInch) return 0;
  for (const [k, v] of Object.entries(INSUNITS)) if (Math.abs(v.perInch / perInch - 1) < 1e-6) return Number(k);
  return 0;
}

/** DXF line types as DeltaCad names them (Line type drop-down order). */
export const DXF_LINETYPES = ['CONTINUOUS', 'HIDDEN', 'CENTER', 'PHANTOM', 'DASHDOT', 'CONTINUOUS', 'DOT'];

/** A DeltaCad line type for a DXF line type name. */
export function lineTypeFromName(name: string): number {
  const n = name.toUpperCase();
  if (/HIDDEN|DASHED|DASH$|^ACAD_ISO0[23]/.test(n)) return 1;
  if (/CENTER|^ACAD_ISO0[48]|^ACAD_ISO1[02]/.test(n)) return 2;
  if (/PHANTOM|DIVIDE|^ACAD_ISO0[59]|^ACAD_ISO1[13]/.test(n)) return 3;
  if (/DASHDOT|^ACAD_ISO1[0-5]/.test(n)) return 4;
  if (/DOT/.test(n)) return 6;
  return 0;
}

/** Ratio of a DXF text height (capital letters) to a DeltaCad text cell (ascent + descent). */
export const CAP_PER_CELL = 0.62;
