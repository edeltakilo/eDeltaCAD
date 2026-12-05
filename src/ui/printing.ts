/**
 * Printing: print regions (File > Set Print Region), File > Print, Print
 * Preview and Printer Setup. Pages are drawn by the same renderer as the
 * screen, onto canvases the size of the paper, then handed to the browser's
 * print dialog.
 */
import { layerIsOn, setLayerOn, type DrawingDocument } from '../document';
import type { DcView } from '../format/types';
import { drawingPrimitives, primitiveBounds, type Bounds, type Primitive } from '../render/geometry';
import { Renderer } from '../render/renderer';
import { Viewport, PX_PER_INCH } from '../render/viewport';
import { fmt } from '../tools/tool';
import { messageBox, promptText } from './dialogs';
import { DIALOGS } from './dialogData';
import { h } from './dom';
import { evaluateNumber } from './entry';
import { openResDialog, type ResDialog } from './resDialog';

// ---- Paper ----

export interface Paper {
  name: string;
  /** Portrait width and height, inches. */
  w: number;
  h: number;
}

export const PAPERS: Paper[] = [
  { name: 'Letter', w: 8.5, h: 11 },
  { name: 'Legal', w: 8.5, h: 14 },
  { name: 'Tabloid', w: 11, h: 17 },
  { name: 'A5', w: 5.83, h: 8.27 },
  { name: 'A4', w: 8.27, h: 11.69 },
  { name: 'A3', w: 11.69, h: 16.54 },
];

/** The edge of the paper a printer cannot reach, inches. */
export const MARGIN = 0.25;
const PAPER_STORE = 'edeltacad.paper';

export function currentPaper(): Paper {
  try {
    const name = localStorage.getItem(PAPER_STORE);
    return PAPERS.find((p) => p.name === name) ?? PAPERS[0];
  } catch {
    return PAPERS[0];
  }
}

function savePaper(p: Paper): void {
  try {
    localStorage.setItem(PAPER_STORE, p.name);
  } catch {
    // Lasts for this session.
  }
}

// ---- Print regions ----

/** Orientation lives in the third flag byte (1 = landscape, as in the landscape templates). */
export const isLandscape = (v: DcView) => v.bytes3[2] === 1;

export function newRegion(name: string): DcView {
  return {
    bytes3: [0, 0, 0],
    name: { text: name, raw: name },
    bytes2: [0, 134],
    color: { kind: 'index', value: 4 },
    byte3: 8,
    scale: 0,
    rect: { x1: 0, y1: 0, x2: 0, y2: 0 },
    ints: [-1, -1, -1, -1, -1, -1, -1, -1],
  };
}

/** The drawing's print regions; a drawing always has at least one. */
export function regionsOf(doc: DrawingDocument): DcView[] {
  const v = doc.drawing.header.views;
  return v.length ? v : [newRegion('default')];
}

/** What a region prints: its objects on its print layers. */
function regionPrims(doc: DrawingDocument, v: DcView): Primitive[] {
  const layers = doc.drawing.header.layers;
  return drawingPrimitives(doc.drawing, (e) => layerIsOn(v.ints, layers[e.layer]?.flags ?? e.layer));
}

function regionArea(v: DcView, prims: Primitive[]): Bounds | null {
  const r = v.rect;
  if (r.x1 === 0 && r.x2 === 0 && r.y1 === 0 && r.y2 === 0) return primitiveBounds(prims);
  return { minX: Math.min(r.x1, r.x2), maxX: Math.max(r.x1, r.x2), minY: Math.min(r.y1, r.y2), maxY: Math.max(r.y1, r.y2) };
}

export interface PrintJob {
  title: string;
  prims: Primitive[];
  /** Paper size for this job, inches, in its orientation. */
  pageW: number;
  pageH: number;
  /** Drawing units per paper inch. */
  unitsPerInch: number;
  /** World point at the centre of each sheet, in reading order. */
  centers: { x: number; y: number }[];
  cols: number;
  rows: number;
}

/**
 * Lay a region out on paper. A region scale of 0 fits it on one sheet; any other
 * scale prints as many sheets as it takes, centred on the region.
 */
export function layoutRegion(doc: DrawingDocument, v: DcView, paper: Paper, area?: Bounds | null): PrintJob | null {
  const prims = regionPrims(doc, v);
  const b = area ?? regionArea(v, prims);
  if (!b) return null;
  const land = isLandscape(v);
  const pageW = land ? paper.h : paper.w;
  const pageH = land ? paper.w : paper.h;
  const pw = pageW - 2 * MARGIN;
  const ph = pageH - 2 * MARGIN;
  const rw = Math.max(b.maxX - b.minX, 1e-9);
  const rh = Math.max(b.maxY - b.minY, 1e-9);
  const fit = !(v.scale > 0);
  const upi = fit ? Math.max(rw / pw, rh / ph) : v.scale;
  const cols = fit ? 1 : Math.max(1, Math.ceil(rw / upi / pw - 1e-9));
  const rows = fit ? 1 : Math.max(1, Math.ceil(rh / upi / ph - 1e-9));
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const centers = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) centers.push({ x: cx + (c - (cols - 1) / 2) * pw * upi, y: cy - (r - (rows - 1) / 2) * ph * upi });
  return { title: v.name.text, prims, pageW, pageH, unitsPerInch: upi, centers, cols, rows };
}

/** Draw one sheet. `dpi` sets the resolution; black and white turns every colour black. */
export function renderSheet(doc: DrawingDocument, job: PrintJob, sheet: number, dpi: number, bw = false): HTMLCanvasElement {
  const k = dpi / PX_PER_INCH;
  const cssW = job.pageW * PX_PER_INCH;
  const cssH = job.pageH * PX_PER_INCH;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cssW * k);
  canvas.height = Math.round(cssH * k);
  const ctx = canvas.getContext('2d')!;
  const view = new Viewport(doc.scale);
  view.width = cssW;
  view.height = cssH;
  view.viewScale = doc.scale / job.unitsPerInch;
  const c = job.centers[sheet] ?? job.centers[0];
  view.cx = c.x;
  view.cy = c.y;
  const r = new Renderer(ctx, view);
  r.clear('#fff');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.save();
  // Nothing prints in the margin the printer cannot reach.
  const m = MARGIN * PX_PER_INCH;
  ctx.beginPath();
  ctx.rect(m, m, cssW - 2 * m, cssH - 2 * m);
  ctx.clip();
  const prims = bw ? job.prims.map((p) => ('style' in p ? { ...p, style: { ...p.style, color: { kind: 'index' as const, value: 0 } } } : p)) : job.prims;
  r.draw(prims as Primitive[], { background: 'white', settings: doc.settings, fonts: doc.fonts });
  ctx.restore();
  return canvas;
}

/** Hand sheets to the browser's print dialog, one sheet per page. */
export function sendToPrinter(sheets: HTMLCanvasElement[], pageW: number, pageH: number): void {
  const frame = h('iframe', { style: 'position:fixed;right:0;bottom:0;width:0;height:0;border:0' }) as HTMLIFrameElement;
  document.body.append(frame);
  const d = frame.contentDocument!;
  d.open();
  d.write(
    `<!DOCTYPE html><html><head><title>DeltaCad</title><style>@page{size:${pageW}in ${pageH}in;margin:0}html,body{margin:0}img{display:block;width:${pageW}in;height:${pageH}in;break-after:page}</style></head><body></body></html>`,
  );
  d.close();
  let pending = sheets.length;
  const go = () => {
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  for (const s of sheets) {
    const img = d.createElement('img');
    img.onload = () => {
      if (--pending === 0) go();
    };
    img.src = s.toDataURL('image/png');
    d.body.append(img);
  }
}

// ---- Dialogs ----

/** A small picture of the region on its paper (OwnerDraw 6401 in the Print and Print Region dialogs). */
function drawThumb(d: ResDialog, doc: DrawingDocument, v: DcView | null, area?: Bounds | null): void {
  const box = d.el(6401);
  const size = Math.min(box.clientWidth, box.clientHeight) || 200;
  box.replaceChildren();
  if (!v) return;
  const job = layoutRegion(doc, v, currentPaper(), area);
  if (!job) return;
  const sheet = renderSheet(doc, job, 0, (size / Math.max(job.pageW, job.pageH)) * 1.5);
  sheet.style.cssText = `max-width:${size - 8}px;max-height:${size - 8}px;border:1px solid #000;background:#fff;box-shadow:2px 2px 0 #808080`;
  box.style.display = 'flex';
  box.style.alignItems = 'center';
  box.style.justifyContent = 'center';
  box.append(sheet);
  if (job.centers.length > 1) box.title = `${job.cols} x ${job.rows} sheets`;
}

/** Printer Setup: the paper the browser should print on. */
DIALOGS.printerSetup = {
  title: 'Printer Setup',
  w: 200,
  h: 70,
  controls: [
    ['Static', 'Paper size', -1, 6, 8, 50, 8],
    ['ComboBox', '', 3001, 56, 6, 90, 100],
    ['Static', 'The printer itself is chosen in the browser’s print window.', -1, 6, 28, 140, 20],
    ['DefPushButton', 'OK', 1, 154, 6, 40, 14],
    ['PushButton', 'Cancel', 2, 154, 23, 40, 14],
  ],
};

export async function printerSetup(): Promise<void> {
  await openResDialog(
    'printerSetup',
    (d) => d.options(3001, PAPERS.map((p) => `${p.name} (${p.w} x ${p.h} in)`), PAPERS.indexOf(currentPaper())),
    undefined,
    (d) => savePaper(PAPERS[d.selected(3001)] ?? PAPERS[0]),
  );
}

const PRINT_SCALE_BUTTONS: Record<number, number> = {
  3601: 0.01, 3602: 0.02, 3603: 0.05, 3604: 0.1, 3605: 0.2, 3606: 0.5,
  3607: 1, 3608: 2, 3609: 5, 3610: 10, 3611: 20, 3612: 50,
};

/** File > Set Print Region (dialog 600). Changes are applied on Close as one undo step. */
export async function printRegionDialog(doc: DrawingDocument, windowArea: Bounds | null): Promise<void> {
  let regions = regionsOf(doc).map((v) => ({ ...v, rect: { ...v.rect }, ints: [...v.ints], bytes3: [...v.bytes3] as [number, number, number] }));
  let cur = Math.min(doc.drawing.header.current, regions.length - 1);
  const layers = doc.drawing.header.layers;
  const ds = doc.scale;
  const fillRegion = (d: ResDialog) => {
    d.options(10069, regions.map((r) => r.name.text), cur);
    const v = regions[cur];
    const layerSel = Math.max(0, d.selected(301));
    d.options(301, layers.map((l) => `${layerIsOn(v.ints, l.flags) ? 'ON ' : 'OFF'} ${l.name.text}`), layerSel);
    const r = v.rect;
    d.setText(607, fmt(Math.min(r.x1, r.x2)));
    d.setText(616, fmt(Math.min(r.y1, r.y2)));
    d.setText(617, fmt(Math.max(r.x1, r.x2)));
    d.setText(618, fmt(Math.max(r.y1, r.y2)));
    // Shown like a view scale: 1 prints at the drawing scale.
    d.setText(608, v.scale > 0 ? fmt(ds / v.scale) : '0');
    d.setChecked(isLandscape(v) ? 6403 : 6402, true);
    drawThumb(d, doc, v);
  };
  /** Read the boxes into the current region; false (with a message) if one is not a number. */
  const read = (d: ResDialog): boolean => {
    try {
      const v = regions[cur];
      const [l, b, r, t] = [607, 616, 617, 618].map((id) => evaluateNumber(d.text(id)));
      v.rect = { x1: l, y1: t, x2: r, y2: b };
      const s = evaluateNumber(d.text(608));
      v.scale = s > 0 ? ds / s : 0;
      v.bytes3 = [v.bytes3[0], v.bytes3[1], d.checked(6403) ? 1 : 0];
      return true;
    } catch (err) {
      void messageBox(err instanceof Error ? err.message : String(err));
      return false;
    }
  };
  const setArea = (d: ResDialog, b: Bounds | null) => {
    const z = b ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    d.setText(607, fmt(z.minX));
    d.setText(616, fmt(z.minY));
    d.setText(617, fmt(z.maxX));
    d.setText(618, fmt(z.maxY));
    if (read(d)) drawThumb(d, doc, regions[cur]);
  };
  const r = await openResDialog(
    '600',
    (d) => {
      d.group([6402, 6403]);
      d.hide(2601);
      // The on-drawing print area rectangle is not drawn yet: its settings show but are greyed.
      for (const id of [613, 614, 1306, 1307, 1314, 610]) {
        const el = d.el(id);
        el.classList.add('res-disabled');
        el.querySelectorAll('input, select, button').forEach((c) => ((c as HTMLInputElement).disabled = true));
        if ('disabled' in el) (el as HTMLInputElement).disabled = true;
      }
      d.setChecked(614, true);
      fillRegion(d);
      d.el(10069).addEventListener('change', () => {
        if (!read(d)) return;
        cur = d.selected(10069);
        fillRegion(d);
      });
      for (const id of [607, 616, 617, 618, 608]) d.el(id).addEventListener('change', () => read(d) && drawThumb(d, doc, regions[cur]));
      for (const id of [6402, 6403]) d.el(id).addEventListener('change', () => read(d) && drawThumb(d, doc, regions[cur]));
    },
    (id, d) => {
      const v = regions[cur];
      if (id === 8) {
        if (read(d)) d.close('ok');
        return true;
      }
      if (PRINT_SCALE_BUTTONS[id] !== undefined) {
        d.setText(608, fmt(PRINT_SCALE_BUTTONS[id]));
        if (read(d)) drawThumb(d, doc, v);
      } else if (id === 619) {
        d.setText(608, '0');
        if (read(d)) drawThumb(d, doc, v);
      } else if (id === 609) {
        if (doc.lastSelectBox) setArea(d, doc.lastSelectBox);
        else void messageBox('Use the Select function to draw a box around the area to print first.');
      } else if (id === 611) setArea(d, null);
      else if (id === 615) setArea(d, windowArea);
      else if (id === 302 || id === 303) {
        const l = layers[d.selected(301)];
        if (l) v.ints = setLayerOn(v.ints, l.flags, id === 302);
        fillRegion(d);
      } else if (id === 606) {
        v.ints = [...doc.drawing.header.ints8];
        fillRegion(d);
      } else if (id === 304 || id === 308) {
        if (!read(d)) return true;
        void promptText(id === 304 ? 'New Print Region' : 'Rename Print Region', 'Enter the print region name', id === 304 ? '' : v.name.text).then((name) => {
          const n = name?.trim().slice(0, 15);
          if (!n) return;
          if (regions.some((x, i) => (id === 304 || i !== cur) && x.name.text.toLowerCase() === n.toLowerCase())) return void messageBox(`There is already a print region named ${n}.`);
          if (id === 304) {
            regions = [...regions, newRegion(n)];
            cur = regions.length - 1;
          } else regions[cur] = { ...v, name: { text: n, raw: n } };
          fillRegion(d);
        });
      } else if (id === 305) {
        if (regions.length <= 1) void messageBox('The last print region may not be deleted.');
        else {
          regions = regions.filter((_, i) => i !== cur);
          cur = Math.min(cur, regions.length - 1);
          fillRegion(d);
        }
      } else if (id === 10070 || id === 10071) {
        const j = id === 10070 ? cur - 1 : cur + 1;
        if (j >= 0 && j < regions.length && read(d)) {
          [regions[cur], regions[j]] = [regions[j], regions[cur]];
          cur = j;
          fillRegion(d);
        }
      } else if (id === 612) void paperSizeBox(isLandscape(v));
      return true;
    },
    (d) => !read(d),
  );
  if (r === 'ok') doc.commitHeader('Print region', { views: regions, current: cur });
}

async function paperSizeBox(landscape: boolean): Promise<void> {
  const p = currentPaper();
  const [w, hgt] = landscape ? [p.h, p.w] : [p.w, p.h];
  await openResDialog(
    '3100',
    (d) => {
      d.setText(3105, `Browser (${p.name})`);
      d.setText(3106, landscape ? 'Landscape' : 'Portrait');
      d.setText(3101, fmt(hgt));
      d.setText(3103, fmt(w));
      d.setText(3102, String(Math.round(hgt * 600)));
      d.setText(3104, String(Math.round(w * 600)));
    },
    (id, d) => {
      if (id === 8) d.close('ok');
      return true;
    },
  );
}

/** What File > Print and Print Preview print: one job per region (or the window). */
export function jobsFor(doc: DrawingDocument, which: 'all' | number | 'window', windowArea: Bounds | null, landscape?: boolean): PrintJob[] {
  const paper = currentPaper();
  const regions = regionsOf(doc);
  const list = which === 'all' ? regions : which === 'window' ? [{ ...regions[0], name: { text: doc.name, raw: doc.name }, scale: 0, ints: doc.drawing.header.ints8 }] : [regions[which] ?? regions[0]];
  const out: PrintJob[] = [];
  for (const v0 of list) {
    const v = landscape === undefined ? v0 : { ...v0, bytes3: [v0.bytes3[0], v0.bytes3[1], landscape ? 1 : 0] as [number, number, number] };
    const job = layoutRegion(doc, v, paper, which === 'window' ? windowArea : undefined);
    if (job) out.push(job);
  }
  return out;
}

/** File > Print (DeltaCad's print dialog). */
export async function printDialog(doc: DrawingDocument, windowArea: Bounds | null, onRegion: () => Promise<void>): Promise<void> {
  let which: 'all' | number | 'window' = 'all';
  let landscape = false;
  let bw = false;
  const regions = () => regionsOf(doc);
  const r = await openResDialog(
    'IDD_PRINT',
    (d) => {
      for (const id of [1056, 1057, 1058, 1089, 1090, 1091, 1092, 1152, 1153, 1154, 1136, 1040, 1041, 1072, 2601]) if (d.has(id)) d.hide(id);
      d.setText(1088, `Printer:  Browser print window (${currentPaper().name})`);
      d.group([603, 604, 605]);
      d.group([6402, 6403]);
      const fill = () => {
        const list = regions();
        d.options(601, list.map((v) => v.name.text), Math.min(doc.drawing.header.current, list.length - 1));
        d.setChecked(list.length > 1 ? 604 : 603, true);
        d.setChecked(isLandscape(list[d.selected(601)] ?? list[0]) ? 6403 : 6402, true);
      };
      fill();
      const thumb = () => {
        const list = regions();
        const sel = d.checked(605) ? 'window' : d.checked(604) ? 0 : d.selected(601);
        const v = sel === 'window' ? { ...list[0], scale: 0, ints: doc.drawing.header.ints8 } : list[sel];
        drawThumb(d, doc, v ? { ...v, bytes3: [v.bytes3[0], v.bytes3[1], d.checked(6403) ? 1 : 0] } : null, sel === 'window' ? windowArea : undefined);
      };
      d.el(601).addEventListener('change', () => {
        d.setChecked(603, true);
        const v = regions()[d.selected(601)];
        if (v) d.setChecked(isLandscape(v) ? 6403 : 6402, true);
        thumb();
      });
      for (const id of [603, 604, 605, 6402, 6403]) d.el(id).addEventListener('change', thumb);
      thumb();
      (d as ResDialog & { refill?: () => void }).refill = () => {
        fill();
        thumb();
      };
    },
    (id, d) => {
      if (id === 602) void onRegion().then(() => (d as ResDialog & { refill?: () => void }).refill?.());
      else if (id === 1024) void printerSetup().then(() => (d as ResDialog & { refill?: () => void }).refill?.());
      return true;
    },
    (d) => {
      which = d.checked(605) ? 'window' : d.checked(604) ? 'all' : d.selected(601);
      landscape = d.checked(6403);
      bw = d.checked(7901);
    },
  );
  if (r !== 'ok') return;
  // "All print regions" keeps each region's own orientation.
  const jobs = jobsFor(doc, which, windowArea, which === 'all' ? undefined : landscape);
  printJobs(doc, jobs, bw);
}

export function printJobs(doc: DrawingDocument, jobs: PrintJob[], bw = false): void {
  if (!jobs.length) {
    void messageBox('There is nothing to print.');
    return;
  }
  const sheets = jobs.flatMap((j) => j.centers.map((_, i) => renderSheet(doc, j, i, 300, bw)));
  // One page size for the whole job: the first region's (browsers print one @page size).
  sendToPrinter(sheets, jobs[0].pageW, jobs[0].pageH);
}

/** File > Print Preview: pick a region (when there are several), then page through its sheets. */
export async function printPreview(doc: DrawingDocument): Promise<void> {
  const list = regionsOf(doc);
  let index = Math.min(doc.drawing.header.current, list.length - 1);
  if (list.length > 1) {
    let picked: number | null = null;
    await openResDialog(
      '3700',
      (d) => {
        d.options(3701, list.map((v) => v.name.text), index);
        d.setText(3702, list[index].name.text);
        d.hide(2601);
        d.el(3701).addEventListener('change', () => d.setText(3702, list[d.selected(3701)].name.text));
        d.el(3701).addEventListener('dblclick', () => (d.el(1) as HTMLButtonElement).click());
      },
      undefined,
      (d) => {
        picked = d.selected(3701);
      },
    );
    if (picked === null) return;
    index = picked;
  }
  const job = jobsFor(doc, index, null)[0];
  if (!job) {
    await messageBox('There is nothing to print.');
    return;
  }
  showPreview(doc, job);
}

function showPreview(doc: DrawingDocument, job: PrintJob): void {
  let page = 0;
  const n = job.centers.length;
  const stage = h('div', { class: 'preview-stage' });
  const label = h('span', { class: 'preview-label' });
  const btn = (text: string, fn: () => void) => {
    const b = h('button', { class: 'res-btn preview-btn', type: 'button' }, text);
    b.addEventListener('click', fn);
    return b;
  };
  const prev = btn('Prev Page', () => show(page - 1));
  const next = btn('Next Page', () => show(page + 1));
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const bar = h('div', { class: 'preview-bar' }, btn('Print...', () => {
    close();
    printJobs(doc, [job]);
  }), prev, next, btn('Close', close), label);
  const overlay = h('div', { class: 'preview-overlay' }, bar, stage);
  const show = (i: number) => {
    page = Math.max(0, Math.min(n - 1, i));
    const availW = window.innerWidth - 40;
    const availH = window.innerHeight - 80;
    const dpi = Math.min(availW / job.pageW, availH / job.pageH) * (window.devicePixelRatio || 1);
    const c = renderSheet(doc, job, page, dpi);
    c.className = 'preview-page';
    c.style.width = `${c.width / (window.devicePixelRatio || 1)}px`;
    stage.replaceChildren(c);
    label.textContent = `${job.title}: page ${page + 1} of ${n}${n > 1 ? ` (${job.cols} x ${job.rows} sheets)` : ''}`;
    (prev as HTMLButtonElement).disabled = page === 0;
    (next as HTMLButtonElement).disabled = page === n - 1;
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'PageDown' || e.key === 'ArrowRight') show(page + 1);
    else if (e.key === 'PageUp' || e.key === 'ArrowLeft') show(page - 1);
  };
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  show(0);
}
