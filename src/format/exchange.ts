/**
 * File > Import and File > Export for DXF and DXB: DeltaCad drawings to and
 * from the plain CAD objects those formats hold.
 */
import { LineType } from '../render/geometry';
import { settingsFromDrawing } from '../render/renderer';
import { exportCad } from './cadExport';
import { importCad, type ImportResult } from './cadImport';
import { readDxb, writeDxb } from './dxb';
import { decodeDxfBytes, readDxf, writeDxf, type DxfLineType } from './dxf';
import type { DcDrawing } from './types';

/** DeltaCad's line types as DXF line types, with dash lengths at the drawing scale. */
function lineTypes(d: DcDrawing): DxfLineType[] {
  const s = settingsFromDrawing(d);
  const k = d.header.scale || 1;
  const pat = (lt: number) => (s.dash[lt] ?? []).map((v, i) => (i % 2 ? -v : v) * k);
  return [
    { name: 'CONTINUOUS', description: 'Solid line', pattern: [] },
    { name: 'HIDDEN', description: 'Hidden __ __ __', pattern: pat(LineType.Hidden) },
    { name: 'CENTER', description: 'Center ____ _ ____ _', pattern: pat(LineType.Center) },
    { name: 'PHANTOM', description: 'Phantom ____ _ _ ____', pattern: pat(LineType.Phantom) },
    { name: 'DASHDOT', description: 'Cutting plane ____ __ ____', pattern: pat(LineType.Cutting) },
    { name: 'DOT', description: 'Stitch . . . .', pattern: pat(LineType.Stitch) },
  ];
}

export function exportDxf(d: DcDrawing): Uint8Array {
  return new TextEncoder().encode(writeDxf(exportCad(d), lineTypes(d)));
}

export function exportDxb(d: DcDrawing): Uint8Array {
  return writeDxb(exportCad(d));
}

export function importDxf(bytes: Uint8Array, template: DcDrawing): ImportResult {
  return importCad(readDxf(decodeDxfBytes(bytes)), template);
}

export function importDxb(bytes: Uint8Array, template: DcDrawing): ImportResult {
  return importCad(readDxb(bytes), template);
}
