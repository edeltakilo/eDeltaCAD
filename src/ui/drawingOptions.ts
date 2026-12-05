/**
 * Options > Drawing Scale/Units (dialog 2600) and Drawing Data (2700): values
 * stored in the drawing's header. Each OK is one undoable change.
 */
import type { DrawingDocument } from '../document';
import { scaleAbout, transformEntity } from '../edit/entities';
import type { DcEntity, DcHeader } from '../format/types';
import { EntityType } from '../format/types';
import { fmt } from '../tools/tool';
import { evaluateNumber } from './entry';
import { openResDialog, type ResDialog } from './resDialog';

/** DeltaCad's unit list (the dcUnknownUnits ... dcExameters constants), with units per inch. */
export const UNITS: { name: string; perInch: number }[] = [
  { name: 'Unknown', perInch: 1 },
  { name: 'Custom', perInch: 1 },
  { name: 'Microinches', perInch: 1e6 },
  { name: 'Mils', perInch: 1000 },
  { name: 'Inches', perInch: 1 },
  { name: 'Feet', perInch: 1 / 12 },
  { name: 'Yards', perInch: 1 / 36 },
  { name: 'Fathoms', perInch: 1 / 72 },
  { name: 'Miles (statute)', perInch: 1 / 63360 },
  { name: 'Miles (nautical)', perInch: 1 / 72913.3858 },
  { name: 'Astronomical units', perInch: 0.0254 / 1.495978707e11 },
  { name: 'Light years', perInch: 0.0254 / 9.4607304725808e15 },
  { name: 'Parsecs', perInch: 0.0254 / 3.0856775814914e16 },
  { name: 'Attometers', perInch: 2.54e16 },
  { name: 'Femtometers', perInch: 2.54e13 },
  { name: 'Picometers', perInch: 2.54e10 },
  { name: 'Angstroms', perInch: 2.54e8 },
  { name: 'Nanometers', perInch: 2.54e7 },
  { name: 'Micrometers', perInch: 25400 },
  { name: 'Millimeters', perInch: 25.4 },
  { name: 'Centimeters', perInch: 2.54 },
  { name: 'Decimeters', perInch: 0.254 },
  { name: 'Meters', perInch: 0.0254 },
  { name: 'Decameters', perInch: 0.00254 },
  { name: 'Hectometers', perInch: 0.000254 },
  { name: 'Kilometers', perInch: 0.0000254 },
  { name: 'Megameters', perInch: 2.54e-8 },
  { name: 'Gigameters', perInch: 2.54e-11 },
  { name: 'Terameters', perInch: 2.54e-14 },
  { name: 'Petameters', perInch: 2.54e-17 },
  { name: 'Exameters', perInch: 2.54e-20 },
];

/** Drawing scale buttons of dialog 2600: id to scale (drawing units per paper inch). */
const SCALE_BUTTONS: Record<number, number> = {
  208: 0.01, 616: 0.02, 210: 0.05, 209: 0.1, 211: 0.2, 212: 0.5, 213: 1, 201: 2, 204: 5,
  205: 10, 206: 20, 607: 50, 2602: 100, 2603: 200, 219: 500, 220: 1000, 221: 2000, 617: 5000,
  608: 1e4, 618: 1e5, 215: 1e6, 4403: 1e7, 217: 1e8, 5301: 1e9,
  // Architect's scales: inches of drawing per inch of paper.
  3601: 4, 3602: 6, 3603: 8, 3604: 12, 3605: 16, 3606: 24, 3607: 32, 3608: 48, 3609: 64,
  3610: 96, 3611: 128, 3612: 192, 3613: 256, 3614: 384, 3615: 512, 3616: 768, 3617: 1024, 3618: 1536,
};

export function unitsIndex(h: DcHeader): number {
  const name = h.units?.text ?? 'Inches';
  const i = UNITS.findIndex((u) => u.name.toLowerCase() === name.toLowerCase());
  return i >= 0 ? i : 1;
}

/**
 * Text heights are points on paper. When coordinates and the drawing scale grow
 * together the text's size in drawing units grows with them (as transformEntity
 * worked out), but its height in points stays the same.
 */
function keepTextSize(before: DcEntity, after: DcEntity): DcEntity {
  if (before.type === EntityType.Text && after.type === EntityType.Text) return { ...after, height: before.height };
  if (before.type === EntityType.CText && after.type === EntityType.CText) {
    const g = [...after.geom];
    g[5] = before.geom[5];
    return { ...after, geom: g };
  }
  if (before.type === EntityType.SpText && after.type === EntityType.SpText) return { ...after, geom: [after.geom[0], before.geom[1]] };
  return after;
}

/** Options > Drawing Scale/Units. */
export async function drawingScaleDialog(doc: DrawingDocument): Promise<boolean> {
  const h = doc.drawing.header;
  const v8 = doc.drawing.version >= 800;
  let done = false;
  const custom = (d: ResDialog) => {
    const isCustom = d.selected(10011) === 1;
    for (const id of [10012, 10013, 10014, 10015, 10016]) d.el(id).style.visibility = isCustom ? '' : 'hidden';
  };
  await openResDialog(
    '2600',
    (d) => {
      // The scale is shown as real size to paper size, whatever the units.
      d.setText(202, fmt((h.scale || 1) / (h.unitScale ?? 1)));
      d.options(10011, UNITS.map((u) => u.name), unitsIndex(h));
      d.setText(10012, unitsIndex(h) === 1 ? (h.units?.text ?? '') : '');
      d.setText(10013, fmt(h.unitScale ?? 1));
      d.setChecked(10017, true);
      d.hide(2601);
      // Dimension text is kept as it was written.
      d.hide(10018);
      if (!v8) {
        // Version 7 files have no units field: they are always inches.
        (d.el(10011) as HTMLSelectElement).disabled = true;
        d.hide(10017);
      }
      d.el(10011).addEventListener('change', () => custom(d));
      custom(d);
    },
    (id, d) => {
      const s = SCALE_BUTTONS[id];
      if (s !== undefined) d.setText(202, fmt(s));
      return true;
    },
    (d) => {
      try {
        const shown = (h.scale || 1) / (h.unitScale ?? 1);
        const ratio = d.text(202).trim() === fmt(shown) ? shown : evaluateNumber(d.text(202));
        if (!(ratio > 0)) throw new Error('scale');
        const changes: Partial<DcHeader> = { scale: ratio * (h.unitScale ?? 1) };
        let ents = doc.drawing.entities;
        if (v8) {
          const i = d.selected(10011);
          const name = i === 1 ? d.text(10012).trim() || 'Custom' : UNITS[i].name;
          const perInch = i === 1 ? evaluateNumber(d.text(10013)) : UNITS[i].perInch;
          if (!(perInch > 0)) throw new Error('factor');
          const old = h.unitScale ?? 1;
          if (d.checked(10017) && Math.abs(perInch / old - 1) > 1e-12) {
            // Same physical size in the new units: the coordinates grow with the units.
            const m = scaleAbout({ x: 0, y: 0 }, perInch / old);
            ents = ents.map((e) => keepTextSize(e, transformEntity(doc.drawing, e, m)));
          }
          changes.scale = ratio * perInch;
          changes.units = { text: name, raw: name };
          changes.unitScale = perInch;
        }
        doc.commitHeader('Drawing scale', changes, ents);
        done = true;
      } catch {
        return true;
      }
    },
  );
  return done;
}

/** Options > Drawing Data. Field ids follow DeltaCad's dialog; values are paper inches. */
const LINE_FIELDS: [number, number][] = [
  [2701, 4], [2702, 5], [2703, 6], [2704, 7], [2705, 8], [2706, 9], [2707, 10], [2708, 11], [2709, 12], [2710, 13],
  [2711, 15], [2712, 14], [2716, 16], [2717, 17], [2713, 1], [2714, 2], [2715, 3],
];
const DIM_FIELDS = [2720, 2725, 2726, 2727, 2724];

/** The values a new DeltaCad drawing starts with (as in DEFAULT.DC). */
const DEFAULT_F = [1, 0.005, 0.01, 0.02, 0.125, 0.0626, 0.125, 0.0625, 0.125, 0.03125, 0.25, 0.0625, 0.0625, 0.0625, 0.1, 0.25, 0.25, 1.5];
const DEFAULT_G = [0.0625, 0.125, 0.0625, 0.1875, 0.375];

export async function drawingDataDialog(doc: DrawingDocument): Promise<boolean> {
  const h = doc.drawing.header;
  let done = false;
  const fill = (d: ResDialog, F: number[], G: number[], arrow: number, ratio: number, hatch: number, D: [number, number]) => {
    for (const [id, i] of LINE_FIELDS) d.setText(id, fmt(F[i] ?? 0));
    DIM_FIELDS.forEach((id, i) => d.setText(id, fmt(G[i] ?? 0)));
    d.setText(2718, fmt(arrow));
    d.setText(2719, fmt(ratio));
    d.setText(2722, fmt(hatch));
    d.setText(2723, fmt(D[0]));
    d.setText(2728, fmt(D[1]));
  };
  await openResDialog(
    '2700',
    (d) => {
      fill(d, h.settingsF, h.settingsG, h.settingsA, h.settingsG0, h.settingsC?.c ?? 0.1, h.settingsD ?? [0.075, 0.15]);
      d.group([2730, 2731]);
      d.group([3601, 3602]);
      d.setChecked(h.settingsH ? 2730 : 2731, true);
      d.setChecked(h.settingsB ? 3602 : 3601, true);
      d.hide(2601);
      // The drawing footer's settings are not decoded yet.
      for (const id of [2732, 2733, 2734, 2735, 2736, 2737, 2738, 2739, 2740]) d.hide(id);
      d.root.querySelectorAll('.res-group legend, .res-static').forEach((el) => {
        if (/^(Drawing Footer|Check to include)/.test(el.textContent ?? '')) ((el.closest('.res-group') as HTMLElement) ?? (el as HTMLElement)).style.display = 'none';
      });
    },
    (id, d) => {
      if (id === 2721) fill(d, DEFAULT_F, DEFAULT_G, 0.1875, 3, 0.1, [0.075, 0.15]);
      return true;
    },
    (d) => {
      try {
        // A field left as shown keeps its exact stored value (the box shows four decimals).
        const n = (id: number, orig?: number) => {
          if (orig !== undefined && d.text(id).trim() === fmt(orig)) return orig;
          const v = evaluateNumber(d.text(id));
          if (!(v >= 0)) throw new Error('negative');
          return v;
        };
        const F = [...h.settingsF];
        for (const [id, i] of LINE_FIELDS) F[i] = n(id, h.settingsF[i]);
        const G = DIM_FIELDS.map((id, i) => n(id, h.settingsG[i]));
        const changes: Partial<DcHeader> = {
          settingsF: F,
          settingsG: G,
          settingsA: n(2718, h.settingsA),
          settingsG0: n(2719, h.settingsG0),
          settingsH: d.checked(2730) ? 1 : 0,
          settingsB: d.checked(3602) ? 1 : 0,
        };
        if (h.settingsC) changes.settingsC = { ...h.settingsC, c: n(2722, h.settingsC.c) };
        if (h.settingsD) changes.settingsD = [n(2723, h.settingsD[0]), n(2728, h.settingsD[1])];
        doc.commitHeader('Drawing data', changes);
        done = true;
      } catch {
        return true;
      }
    },
  );
  return done;
}
