/**
 * File > Symbols: DeltaCad's symbol library dialog. Pick a library, a section
 * and a symbol; OK puts the symbol on the clipboard to be pasted into the drawing.
 * Add Symbol, Delete Symbol, Copy Symbol, New Symbol File and Rename Symbol
 * change the symbol files.
 */
import type { DcDrawing, DcEntity, DcFont } from '../format/types';
import { readSymbol, readSymbolIndex, symbolBasePoint, type SymbolLibrary } from '../format/symbols';
import { buildContext, entityPrimitives, primitiveBounds, type Pt } from '../render/geometry';
import { PALETTE } from '../render/renderer';
import type { Clipboard } from '../tools/select';
import { messageBox } from './dialogs';
import { h } from './dom';
import { openResDialog } from './resDialog';
import { addSymbol, deleteSymbol, newSymbolFile, renameSymbol } from './symbolEdit';
import { listSymbolFiles, loadSymbolFile } from './symbolStore';

export interface PickedSymbol {
  entities: DcEntity[];
  fonts: DcFont[];
  base: Pt;
}

export interface SymbolDialogHost {
  clipboard: Clipboard | null;
}

/** The New Symbol dialog (4800): a section and a symbol name. */
async function askSymbolName(title: string, section: string, name: string): Promise<{ section: string; name: string } | null> {
  let out: { section: string; name: string } | null = null;
  await openResDialog(
    '4800',
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent = title;
      d.setText(208, section);
      d.setText(616, name);
      d.el<HTMLInputElement>(section ? 616 : 208).select();
    },
    undefined,
    (d) => {
      const r = { section: d.text(208).trim(), name: d.text(616).trim() };
      if (!r.section || !r.name) {
        void messageBox('Enter a section name and a symbol name.');
        return true;
      }
      out = r;
    },
  );
  return out;
}

/** The New Symbol File dialog (4900): a file name, a section and a symbol name. */
async function askNewSymbolFile(): Promise<{ file: string; section: string; name: string } | null> {
  let out: { file: string; section: string; name: string } | null = null;
  await openResDialog('4900', () => {}, undefined, (d) => {
    const r = { file: d.text(208).trim(), section: d.text(616).trim(), name: d.text(210).trim() };
    if (!r.file || !r.section || !r.name) {
      void messageBox('Enter a file name, a section name and a symbol name.');
      return true;
    }
    out = r;
  });
  return out;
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

export async function chooseSymbol(drawing: DcDrawing, host: SymbolDialogHost): Promise<PickedSymbol | null> {
  let picked: PickedSymbol | null = null;
  let lib: SymbolLibrary | null = null;
  let bytes: Uint8Array | null = null;
  let files = await listSymbolFiles();
  let file = '';
  let busy = false;
  const r = await openResDialog(
    'IDD_SYMBOLOPEN',
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent = 'Symbols';
      for (const id of [1152, 1121, 1088, 1137, 1091, 1038, 1040, 1037]) d.hide(id);
      d.root.querySelectorAll('.res-static').forEach((s) => {
        if (/^(Folders|Drives)/.test(s.textContent ?? '')) (s as HTMLElement).style.display = 'none';
      });
      d.options(1136, ['Symbol Files (*.SYM)']);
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
      const showFiles = (select: string) => {
        const i = files.findIndex((f) => f.toLowerCase() === select.toLowerCase());
        d.options(1120, files, Math.max(0, i));
      };
      const showNames = (select?: string) => {
        if (!lib) return d.options(4801, []);
        const sec = sectionList[sections.selectedIndex] ?? '';
        const items = lib.entries.filter((e) => e.section === sec).map((e) => e.name);
        d.options(4801, items, select ? Math.max(0, items.indexOf(select)) : 0);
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
          picked = { entities: s.entities, fonts: s.fonts, base: symbolBasePoint(bytes, e) };
          drawPreview(canvas, drawing, s.entities);
        } catch {
          drawPreview(canvas, drawing, []);
        }
      };
      const openLib = async (section?: string, name?: string) => {
        file = files[d.selected(1120)] ?? '';
        lib = null;
        bytes = null;
        try {
          if (file) {
            bytes = await loadSymbolFile(file);
            if (!bytes) throw new Error('The file was not found.');
            lib = readSymbolIndex(bytes);
          }
        } catch (err) {
          void messageBox(`Cannot open ${file}.\n\n${(err as Error).message}`, 'DeltaCad', 'error');
        }
        sectionList = lib ? [...new Set(lib.entries.map((e) => e.section))] : [];
        d.options(4901, sectionList, section ? Math.max(0, sectionList.indexOf(section)) : 0);
        showNames(name);
      };
      // Every change rewrites the file, then the lists show it again.
      const change = async (what: () => Promise<{ file?: string; section?: string; name?: string } | null | void>) => {
        if (busy) return;
        busy = true;
        try {
          const r = await what();
          if (!r) return;
          files = await listSymbolFiles();
          showFiles(r.file ?? file);
          await openLib(r.section, r.name);
        } catch (err) {
          void messageBox((err as Error).message, 'DeltaCad', 'error');
        } finally {
          busy = false;
        }
      };
      const needClipboard = () => {
        if (host.clipboard) return host.clipboard;
        void messageBox('Copy the objects for the symbol onto the clipboard first (select them and pick Copy from the Edit menu).');
        return null;
      };
      d.el(4804).addEventListener('click', () =>
        void change(async () => {
          const clip = needClipboard();
          if (!clip || !file) return null;
          const sec = sectionList[sections.selectedIndex] ?? '';
          const n = await askSymbolName('New Symbol', sec, '');
          if (!n) return null;
          await addSymbol(file, n.section, n.name, clip, drawing);
          return n;
        }),
      );
      d.el(4805).addEventListener('click', () =>
        void change(async () => {
          const e = current();
          if (!e) return null;
          await deleteSymbol(file, e.section, e.name);
          return { section: e.section };
        }),
      );
      d.el(5001).addEventListener('click', () => {
        if (picked) host.clipboard = { ...picked, source: picked };
      });
      d.el(4902).addEventListener('click', () =>
        void change(async () => {
          const clip = needClipboard();
          if (!clip) return null;
          const n = await askNewSymbolFile();
          if (!n) return null;
          const name = /\.[^\\/.]+$/.test(n.file) ? n.file : `${n.file}.SYM`;
          await newSymbolFile(name, n.section, n.name, clip, drawing);
          return { ...n, file: name.split(/[\\/]/).pop() };
        }),
      );
      d.el(4401).addEventListener('click', () =>
        void change(async () => {
          const e = current();
          if (!e) return null;
          const n = await askSymbolName('Rename Symbol', e.section, e.name);
          if (!n) return null;
          await renameSymbol(file, e.section, e.name, n.section, n.name);
          return n;
        }),
      );
      d.el(1120).addEventListener('change', () => void openLib());
      sections.addEventListener('change', () => showNames());
      names.addEventListener('change', showPreview);
      names.addEventListener('dblclick', () => (d.el(1) as HTMLButtonElement).click());
      showFiles('DEFAULT.SYM');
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
