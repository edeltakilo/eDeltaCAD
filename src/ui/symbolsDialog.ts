/**
 * File > Symbols: DeltaCad's symbol library dialog. Pick a library, a section
 * and a symbol; OK puts the symbol on the clipboard to be pasted into the drawing.
 */
import type { DcDrawing, DcEntity, DcFont } from '../format/types';
import { readSymbol, readSymbolIndex, type SymbolLibrary } from '../format/symbols';
import { buildContext, entityPrimitives, primitiveBounds, type Pt } from '../render/geometry';
import { PALETTE } from '../render/renderer';
import { messageBox } from './dialogs';
import { h } from './dom';
import { openResDialog } from './resDialog';

export const SYMBOL_FILES = [
  'BOLTS.SYM',
  'COTTERPIN.SYM',
  'DEFAULT.SYM',
  'DOORS.SYM',
  'ELECTRIC.SYM',
  'FURNITURE.SYM',
  'LANDSCAPE.SYM',
  'NUTS.SYM',
  'PIPING.SYM',
  'SCREWS.SYM',
  'WASHERS.SYM',
  'WINDOWS.SYM',
];

export interface PickedSymbol {
  entities: DcEntity[];
  fonts: DcFont[];
  base: Pt;
}

const cache = new Map<string, Promise<Uint8Array>>();
function load(file: string): Promise<Uint8Array> {
  let p = cache.get(file);
  if (!p) {
    p = fetch(`symbols/${file}`).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
    cache.set(file, p);
  }
  return p;
}

/** The symbol's base point: the first two values of its record, in 1/10000 units. */
function basePoint(bytes: Uint8Array, offset: number): Pt {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { x: dv.getInt32(offset + 4, true) / 10000, y: dv.getInt32(offset + 8, true) / 10000 };
}

function drawPreview(canvas: HTMLCanvasElement, drawing: DcDrawing, ents: DcEntity[]): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const ht = canvas.height;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, ht);
  if (!ents.length) return;
  const prims = ents.flatMap((e) => entityPrimitives(e, buildContext({ ...drawing, entities: ents, groups: [] })));
  const b = primitiveBounds(prims);
  if (!b) return;
  const s = Math.min((w - 10) / Math.max(b.maxX - b.minX, 1e-9), (ht - 10) / Math.max(b.maxY - b.minY, 1e-9));
  const X = (x: number) => 5 + (x - b.minX) * s + (w - 10 - (b.maxX - b.minX) * s) / 2;
  const Y = (y: number) => ht - 5 - (y - b.minY) * s - (ht - 10 - (b.maxY - b.minY) * s) / 2;
  ctx.lineWidth = 1;
  for (const p of prims) {
    const color = p.style.color.kind === 'index' ? PALETTE[p.style.color.value] : '#000';
    if (p.kind === 'stroke' || p.kind === 'fill') {
      ctx.beginPath();
      p.pts.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.y)) : ctx.moveTo(X(q.x), Y(q.y))));
      if (p.kind === 'fill' || p.closed) ctx.closePath();
      if (p.kind === 'fill' && !p.hatch) {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    }
  }
}

export async function chooseSymbol(drawing: DcDrawing): Promise<PickedSymbol | null> {
  let picked: PickedSymbol | null = null;
  let lib: SymbolLibrary | null = null;
  let bytes: Uint8Array | null = null;
  const r = await openResDialog(
    'IDD_SYMBOLOPEN',
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent = 'Symbols';
      for (const id of [1152, 1121, 1088, 1137, 1091, 1038, 1040, 1037, 4804, 4805, 4902, 5001, 4401]) d.hide(id);
      d.root.querySelectorAll('.res-static').forEach((s) => {
        if (/^(Folders|Drives)/.test(s.textContent ?? '')) (s as HTMLElement).style.display = 'none';
      });
      d.options(1136, ['Symbol Files (*.SYM)']);
      d.options(1120, SYMBOL_FILES, SYMBOL_FILES.indexOf('DEFAULT.SYM'));
      d.setText(1090, 'Symbol File');
      const canvas = h('canvas', { width: '145', height: '157' });
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      const pv = d.el(4802);
      pv.style.border = '2px inset var(--face)';
      pv.append(canvas);
      const sections = d.el<HTMLSelectElement>(4901);
      const names = d.el<HTMLSelectElement>(4801);
      let sectionList: string[] = [];
      const showNames = () => {
        if (!lib) return;
        const sec = sectionList[sections.selectedIndex] ?? '';
        const items = lib.entries.filter((e) => e.section === sec);
        d.options(4801, items.map((e) => e.name));
        showPreview();
      };
      const current = () => {
        if (!lib) return null;
        const sec = sectionList[sections.selectedIndex] ?? '';
        return lib.entries.filter((e) => e.section === sec)[names.selectedIndex] ?? null;
      };
      const showPreview = () => {
        const e = current();
        picked = null;
        if (!e || !bytes) return drawPreview(canvas, drawing, []);
        try {
          const s = readSymbol(bytes, e);
          picked = { entities: s.entities, fonts: s.fonts, base: basePoint(bytes, e.offset) };
          drawPreview(canvas, drawing, s.entities);
        } catch {
          drawPreview(canvas, drawing, []);
        }
      };
      const openLib = async () => {
        const file = SYMBOL_FILES[d.selected(1120)];
        try {
          bytes = await load(file);
          lib = readSymbolIndex(bytes);
        } catch (err) {
          lib = null;
          void messageBox(`Cannot open ${file}.\n\n${(err as Error).message}`, 'DeltaCad', 'error');
          return;
        }
        sectionList = [...new Set(lib.entries.map((e) => e.section))];
        d.options(4901, sectionList);
        showNames();
      };
      d.el(1120).addEventListener('change', () => void openLib());
      sections.addEventListener('change', showNames);
      names.addEventListener('change', showPreview);
      names.addEventListener('dblclick', () => (d.el(1) as HTMLButtonElement).click());
      void openLib();
    },
    undefined,
    () => {
      if (!picked) {
        void messageBox('Pick a symbol first.');
        return true;
      }
    },
  );
  return r === 'ok' ? picked : null;
}
