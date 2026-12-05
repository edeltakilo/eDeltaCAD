/**
 * Dimension objects: the text DeltaCad writes for a measurement, and the
 * stored record for each kind of dimension (dcCreateDim's layout).
 */
import type { DcDimensionEntity, DcDrawing } from '../format/types';
import { EntityType } from '../format/types';
import { DIM_ARROWS_OUT, DIM_NO_EXT_A, DIM_NO_EXT_B, DimType, dimDisplayText, dimensionGeometry, type Pt } from '../render/geometry';
import { measureTextWidth, type FontInfo } from '../render/renderer';
import { base, rectOf, sizeOf, type NewProps } from './entities';

export interface DimSettings {
  /** Index into the Precision drop-down (DIM_PRECISIONS). */
  precision: number;
  arrowsIn: boolean;
  font: FontInfo;
  fontIndex: number;
  /** Text height in points. */
  height: number;
}

const FRACTION_STEPS = [2, 4, 8, 16, 32, 64];

function fraction(v: number, den: number): { whole: number; num: number; den: number } {
  let n = Math.round(Math.abs(v) * den);
  let whole = Math.floor(n / den);
  n -= whole * den;
  let d = den;
  while (n && n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  if (v < 0) whole = -whole;
  return { whole, num: n, den: d };
}

/**
 * A length as DeltaCad writes it for the given precision: 2.40, 3 1/2 or
 * 4'-3 1/2" (stacked fractions are stored as \\FR(1/2) codes).
 */
export function formatLength(v: number, precision: number): { text: string; fractional: boolean } {
  if (precision <= 4) return { text: v.toFixed(precision), fractional: false };
  if (precision <= 10) {
    const f = fraction(v, FRACTION_STEPS[precision - 5]);
    if (!f.num) return { text: String(f.whole), fractional: false };
    const sign = v < 0 && f.whole === 0 ? '-' : '';
    return { text: `${sign}${f.whole ? f.whole + ' ' : ''}\\\\FR(${f.num}/${f.den})`, fractional: true };
  }
  // Feet and inches.
  const den = precision === 11 ? 1 : FRACTION_STEPS[precision - 12];
  const sign = v < 0 ? '-' : '';
  const units = Math.round(Math.abs(v) * den);
  const feet = Math.floor(units / (12 * den));
  const rest = units - feet * 12 * den;
  const f = fraction(rest / den, den);
  const inches = f.num ? `${f.whole} \\\\FR(${f.num}/${f.den})\\\\FR(")` : `${f.whole}"`;
  return { text: feet ? `${sign}${feet}'-${inches}` : `${sign}${inches}`, fractional: !!f.num };
}

/** An angle in degrees, shown with as many decimals as a decimal precision asks for. */
export function formatAngle(deg: number, precision: number): string {
  return `${deg.toFixed(precision <= 4 ? Math.min(precision, 2) : 0)}°`;
}

export interface NewDim {
  kind: number;
  a: Pt;
  b: Pt;
  text: Pt;
  /** Dimension-line angle (or arc start), degrees. */
  dimAngle: number;
  /** Extension-line angle (or arc end), degrees. */
  extAngle: number;
  label: string;
  fractional?: boolean;
  extA?: boolean;
  extB?: boolean;
}

const normDeg = (a: number) => ((a % 360) + 360) % 360;

export function makeDim(d: DcDrawing, p: NewProps, s: DimSettings, n: NewDim): DcDimensionEntity {
  const cell = (s.height / 72) * (d.header.scale || 1);
  const lines = dimDisplayText(n.label).split('\n');
  const width = Math.max(...lines.map((l) => measureTextWidth(l, s.font, cell)));
  const geom = [n.a.x, n.a.y, n.b.x, n.b.y, n.text.x, n.text.y, s.height, normDeg(n.dimAngle), normDeg(n.extAngle)];
  let flags = s.arrowsIn ? 0 : DIM_ARROWS_OUT;
  if (n.extA === false) flags |= DIM_NO_EXT_A;
  if (n.extB === false) flags |= DIM_NO_EXT_B;
  const pts: Pt[] = [n.a, n.b];
  if (n.kind <= DimType.AngledAngled) {
    const g = dimensionGeometry(geom);
    pts.push(g.dimA, g.dimB);
  } else if (n.kind === DimType.Angle || n.kind === DimType.ArcLength) {
    const r = Math.hypot(n.text.x - n.a.x, n.text.y - n.a.y);
    pts.push({ x: n.a.x - r, y: n.a.y - r }, { x: n.a.x + r, y: n.a.y + r });
  }
  const hw = width / 2 + cell * 0.2;
  const hh = (cell * lines.length) / 2;
  pts.push({ x: n.text.x - hw, y: n.text.y - hh }, { x: n.text.x + hw, y: n.text.y + hh });
  const rect = rectOf(pts);
  const label = n.label.split('\n').join('\r\n');
  return {
    ...base(d, p, rect),
    type: EntityType.Dimension,
    lineType: n.kind,
    lineWeight: flags,
    flags: n.fractional ? 1 : 0,
    size: sizeOf(rect),
    i1: s.fontIndex,
    d1: width,
    i2: lines.length,
    geom,
    i3: 0,
    d2: 0,
    text: { text: label, raw: label + '\0' },
  };
}
