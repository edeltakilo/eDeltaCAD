/**
 * The DeltaCad main window: menu bar, tabbed toolbar, MDI client and status
 * bar, plus command dispatch and keyboard handling.
 */
import { DrawingDocument } from '../document';
import { DcFormatError } from '../format/container';
import { readDrawing } from '../format/reader';
import { writeDrawing } from '../format/writer';
import {
  downloadFile,
  hasFilePickers,
  pickFilesToOpen,
  pickSaveHandle,
  withDcExtension,
  writeToHandle,
  type FileHandleLike,
} from '../files';
import type { Pt } from '../render/geometry';
import { Cmd } from './commands';
import { aboutBox, chooseTemplate, confirmBox, messageBox, promptNumber, promptText } from './dialogs';
import { h } from './dom';
import { DrawingWindow, SMALL_ZOOM_STEP, ZOOM_STEP, type DrawingWindowHost } from './drawingWindow';
import { MAX_WINDOWS, MdiClient } from './mdi';
import { MenuBar } from './menubar';
import { ACCELERATORS, MENUS } from './menuData';
import type { MenuNode } from './menuTypes';
import { StatusBar, type SnapMode } from './statusbar';
import { Toolbar } from './toolbar';
import type { ToolbarTab } from './toolbarData';

export const VERSION = '0.1.0';

/** Templates shipped in public/new, as in DeltaCad's New folder. */
export const TEMPLATES = [
  'DEFAULT.DC',
  'SIZE_A_L.DC',
  'SIZE_A_P.DC',
  'SIZE_B.DC',
  'SIZE_C.DC',
  'SIZE_D.DC',
  'SIZE_E.DC',
  'mmSIZE_A0.DC',
  'mmSIZE_A1.DC',
  'mmSIZE_A2.DC',
  'mmSIZE_A3.DC',
  'mmSIZE_A4_L.DC',
  'mmSIZE_A4_P.DC',
  'mmSIZE_A5.DC',
  'mmSIZE_A6.DC',
];

/** A command waiting for clicks in the drawing (View Box, Center on Point, ...). */
interface Tool {
  name: string;
  prompt(): string;
  click(w: DrawingWindow, p: Pt): void;
  overlay?(w: DrawingWindow, ctx: CanvasRenderingContext2D): void;
}

const WINDOW_LIST_BASE = 9100;

export class App implements DrawingWindowHost {
  readonly el: HTMLElement;
  readonly menubar: MenuBar;
  readonly toolbar: Toolbar;
  readonly status: StatusBar;
  readonly mdi: MdiClient;
  private fileInput: HTMLInputElement;
  private sheetCounter = 0;
  private tool: Tool | null = null;
  private entry = '';
  private offsetMode = false;
  private snap: SnapMode = 'nearest';
  private snapCenter = false;
  private snapMid = false;
  private mouse: Pt | null = null;
  private toolbarVisible = true;
  private statusVisible = true;

  /** Commands that work in this version. Everything else is shown greyed out. */
  private readonly implemented = new Set<number>([
    Cmd.FileNew, Cmd.FileOpen, Cmd.FileClose, Cmd.FileSave, Cmd.FileSaveAs, Cmd.FileExit,
    Cmd.ViewZoomIn, Cmd.ViewZoomOut, Cmd.ViewAll, Cmd.ViewScale, Cmd.ViewBox, Cmd.ViewPoint, Cmd.ViewPrevious,
    Cmd.SnapNearest, Cmd.SnapGrid, Cmd.SnapOff, Cmd.ViewToolbar, Cmd.ViewStatusbar,
    Cmd.WindowTile, Cmd.WindowTileHoriz, Cmd.WindowTileVert, Cmd.WindowCascade, Cmd.WindowArrangeIcons,
    Cmd.WindowCloseAll, Cmd.WindowNew, Cmd.HelpAbout, Cmd.HelpLicense,
  ]);

  constructor(root: HTMLElement) {
    this.menubar = new MenuBar({
      isEnabled: (id) => this.isEnabled(id),
      isChecked: (id) => this.isChecked(id),
      run: (id) => void this.run(id),
      hint: (t) => this.status.hint(t),
    });
    this.toolbar = new Toolbar({
      runButton: (tab, id) => this.runButton(tab, id),
      runControl: (id) => this.runControl(id),
      tabChanged: (tab, prev) => this.tabChanged(tab, prev),
      hint: (t) => this.status.hint(t),
      propsChanged: () => {},
    });
    this.status = new StatusBar({
      zoomOut: () => void this.run(Cmd.ViewZoomOut),
      zoomIn: () => void this.run(Cmd.ViewZoomIn),
      setScale: () => void this.run(Cmd.ViewScale),
      bookmark: (n, store) => this.active?.bookmark(n, store),
      cycleSnap: () => this.cycleSnap(),
      toggleSnapCenter: () => this.toggleSnap('center'),
      toggleSnapMidpoint: () => this.toggleSnap('mid'),
    });
    this.mdi = new MdiClient(
      {
        activeChanged: () => this.refresh(),
        canClose: (w) => this.canClose(w),
      },
      { left: this.menubar.leftSlot, right: this.menubar.rightSlot },
    );
    this.fileInput = h('input', { type: 'file', accept: '.dc,.DC', multiple: true, style: 'display:none' });
    this.fileInput.addEventListener('change', () => {
      const files = [...(this.fileInput.files ?? [])];
      this.fileInput.value = '';
      void this.openFiles(files);
    });
    this.el = h('div', { class: 'app' }, this.menubar.el, this.toolbar.el, this.mdi.el, this.status.el, this.fileInput);
    root.append(this.el);
    this.attachKeyboard();
    this.attachDragDrop();
    this.refresh();
  }

  get active(): DrawingWindow | null {
    const w = this.mdi.active;
    return w && !w.minimized ? w : null;
  }

  // ---- State shown in menus and bars ----

  private isEnabled(id: number): boolean {
    if (id >= WINDOW_LIST_BASE && id < WINDOW_LIST_BASE + MAX_WINDOWS) return true;
    if (!this.implemented.has(id)) return false;
    const needsDrawing: number[] = [
      Cmd.FileClose, Cmd.FileSave, Cmd.FileSaveAs, Cmd.ViewZoomIn, Cmd.ViewZoomOut, Cmd.ViewAll, Cmd.ViewScale, Cmd.ViewBox, Cmd.ViewPoint,
      Cmd.ViewPrevious, Cmd.WindowNew,
    ];
    if (needsDrawing.includes(id)) return !!this.mdi.active;
    return true;
  }

  private isChecked(id: number): boolean {
    switch (id) {
      case Cmd.ViewToolbar:
        return this.toolbarVisible;
      case Cmd.ViewStatusbar:
        return this.statusVisible;
      case Cmd.SnapNearest:
        return this.snap === 'nearest';
      case Cmd.SnapGrid:
        return this.snap === 'grid';
      case Cmd.SnapOff:
        return this.snap === 'off';
      default:
        if (id >= WINDOW_LIST_BASE) return this.mdi.windows[id - WINDOW_LIST_BASE] === this.mdi.active;
        return false;
    }
  }

  private menus(): MenuNode[] {
    if (!this.mdi.windows.length) return MENUS.MINIMENUBAR;
    const main = MENUS.MAINMENUBAR;
    // Windows lists the open drawings at the bottom of the Window menu.
    return main.map((m) => {
      if (!('items' in m) || m.label !== '&Window') return m;
      const list: MenuNode[] = this.mdi.windows.map((w, i) => ({
        label: `&${i + 1} ${w.title}`,
        id: WINDOW_LIST_BASE + i,
      }));
      return { ...m, items: [...m.items, { separator: true }, ...list] };
    });
  }

  private refresh(): void {
    this.menubar.setMenus(this.menus());
    const w = this.active;
    document.title = this.mdi.active ? `DeltaCad - [${this.mdi.active.title}]` : 'DeltaCad';
    this.toolbar.el.style.display = this.toolbarVisible && this.mdi.windows.length ? '' : 'none';
    this.status.el.style.display = this.statusVisible ? '' : 'none';
    if (w) {
      this.status.setUnits(w.doc.unitsLabel);
      this.status.setScale(w.view.viewScale);
      this.toolbar.setLayers(w.doc.layerNames, w.doc.drawing.header.currentLayer);
    } else {
      this.status.setUnits('');
      this.status.setScale(1);
    }
    this.status.setSnap(this.snap, this.snapCenter, this.snapMid);
    this.status.setOffset(this.offsetMode);
    this.updatePrompt();
    this.updateMouse();
  }

  private updatePrompt(): void {
    if (!this.mdi.windows.length) {
      this.status.setPrompt('Select File New or File Open to start a drawing');
    } else if (this.tool) {
      this.status.setPrompt(this.tool.prompt());
    } else {
      const t = this.toolbar.tab;
      const b = t.buttons[this.toolbar.activeIndex];
      this.status.setPrompt(b ? `${b.tip}: not available yet in eDeltaCAD` : '');
    }
  }

  private updateMouse(): void {
    const p = this.mouse;
    this.status.setMouse(p ? `${p.x.toFixed(4)}, ${p.y.toFixed(4)}` : '');
  }

  // ---- Commands ----

  async run(id: number): Promise<void> {
    if (!this.isEnabled(id)) return;
    const w = this.active;
    if (id >= WINDOW_LIST_BASE) {
      const target = this.mdi.windows[id - WINDOW_LIST_BASE];
      if (target) this.mdi.activate(target);
      return;
    }
    switch (id) {
      case Cmd.FileNew:
        return this.newDrawing();
      case Cmd.FileOpen:
        return this.openDialog();
      case Cmd.FileSave:
        if (this.mdi.active) await this.save(this.mdi.active.doc, false);
        return;
      case Cmd.FileSaveAs:
        if (this.mdi.active) await this.save(this.mdi.active.doc, true);
        return;
      case Cmd.FileClose:
        if (this.mdi.active) await this.mdi.close(this.mdi.active);
        this.refresh();
        return;
      case Cmd.FileExit:
        await this.mdi.closeAll();
        this.refresh();
        return;
      case Cmd.ViewZoomIn:
        w?.zoom(ZOOM_STEP);
        return;
      case Cmd.ViewZoomOut:
        w?.zoom(1 / ZOOM_STEP);
        return;
      case Cmd.ViewAll:
        w?.viewAll();
        return;
      case Cmd.ViewPrevious:
        w?.previous();
        return;
      case Cmd.ViewScale: {
        if (!w) return;
        const s = await promptNumber('Set View Scale', 'Enter new view scale', +w.view.viewScale.toFixed(5));
        if (s !== null) w.setViewScale(s);
        return;
      }
      case Cmd.ViewBox:
        this.startViewBox();
        return;
      case Cmd.ViewPoint:
        this.setTool({
          name: 'Center on point',
          prompt: () => 'Select point to center the view on, or enter X,Y',
          click: (win, p) => {
            win.centerOn(p);
            this.setTool(null);
          },
        });
        return;
      case Cmd.SnapNearest:
      case Cmd.SnapGrid:
      case Cmd.SnapOff:
        this.snap = id === Cmd.SnapNearest ? 'nearest' : id === Cmd.SnapGrid ? 'grid' : 'off';
        this.refresh();
        return;
      case Cmd.ViewToolbar:
        this.toolbarVisible = !this.toolbarVisible;
        this.refresh();
        return;
      case Cmd.ViewStatusbar:
        this.statusVisible = !this.statusVisible;
        this.refresh();
        return;
      case Cmd.WindowNew:
        if (this.mdi.active) this.addWindow(this.mdi.active.doc);
        return;
      case Cmd.WindowTile:
        this.mdi.tile('grid');
        return;
      case Cmd.WindowTileHoriz:
        this.mdi.tile('horiz');
        return;
      case Cmd.WindowTileVert:
        this.mdi.tile('vert');
        return;
      case Cmd.WindowCascade:
        this.mdi.cascade();
        return;
      case Cmd.WindowArrangeIcons:
        this.mdi.arrangeIcons();
        return;
      case Cmd.WindowCloseAll:
        await this.mdi.closeAll();
        this.refresh();
        return;
      case Cmd.HelpAbout:
        await aboutBox(VERSION);
        return;
      case Cmd.HelpLicense:
        await messageBox(
          'eDeltaCAD is free, open source software released under the MIT licence. ' +
            'You may use, copy, change and share it. See the LICENSE file for the full text.',
          'DeltaCad License',
        );
        return;
    }
  }

  /** Accelerator-only commands (tab keys, panning, snap toggles). */
  private runAccelerator(id: number, key = ''): boolean {
    const small = key.startsWith('SHIFT+');
    const zoomStep = small ? SMALL_ZOOM_STEP : ZOOM_STEP;
    const pan = small ? 0.025 : 0.1;
    const tabs: Record<number, string> = {
      [Cmd.TabSelect]: 'Select',
      [Cmd.TabEdit]: 'Edit',
      [Cmd.TabView]: 'View',
      [Cmd.TabPoint]: 'Point',
      [Cmd.TabLine]: 'Line',
      [Cmd.TabCircle]: 'Circle',
      [Cmd.TabShapes]: 'Shapes',
      [Cmd.TabText]: 'Text',
      [Cmd.TabDimension]: 'Dimension',
    };
    if (tabs[id]) {
      if (this.mdi.windows.length) this.toolbar.selectTab(tabs[id]);
      return true;
    }
    const w = this.active;
    switch (id) {
      case Cmd.KeyViewAll:
        w?.viewAll();
        return true;
      case Cmd.KeyViewPrevious:
        w?.previous();
        return true;
      case Cmd.KeyZoomIn:
        w?.zoom(zoomStep);
        return true;
      case Cmd.KeyZoomOut:
        w?.zoom(1 / zoomStep);
        return true;
      case Cmd.PanUp:
        w?.panFraction(0, pan);
        return true;
      case Cmd.PanDown:
        w?.panFraction(0, -pan);
        return true;
      case Cmd.PanLeft:
        w?.panFraction(-pan, 0);
        return true;
      case Cmd.PanRight:
        w?.panFraction(pan, 0);
        return true;
      case Cmd.ViewHome:
        w?.centerOn({ x: 0, y: 0 });
        return true;
      case Cmd.SnapCycle:
        this.cycleSnap();
        return true;
      case Cmd.SnapCenter:
        this.toggleSnap('center');
        return true;
      case Cmd.SnapMidpoint:
        this.toggleSnap('mid');
        return true;
      case 8153: // F2 Offset
        this.offsetMode = !this.offsetMode;
        this.refresh();
        return true;
    }
    return false;
  }

  private cycleSnap(): void {
    this.snap = this.snap === 'nearest' ? 'grid' : this.snap === 'grid' ? 'off' : 'nearest';
    this.refresh();
  }

  private toggleSnap(which: 'center' | 'mid'): void {
    if (this.snap !== 'nearest') return;
    if (which === 'center') {
      this.snapCenter = !this.snapCenter;
      this.snapMid = false;
    } else {
      this.snapMid = !this.snapMid;
      this.snapCenter = false;
    }
    this.refresh();
  }

  private setTool(t: Tool | null): void {
    this.tool = t;
    this.entry = '';
    this.status.setEntry('');
    for (const w of this.mdi.windows) w.render();
    this.updatePrompt();
  }

  private startViewBox(): void {
    let first: Pt | null = null;
    this.setTool({
      name: 'View box',
      prompt: () => (first ? 'Select second corner of the view box' : 'Select first corner of the view box'),
      click: (w, p) => {
        if (!first) {
          first = p;
          this.updatePrompt();
          return;
        }
        const a = first;
        this.setTool(null);
        w.viewBox({ minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) });
      },
      overlay: (w, ctx) => {
        if (!first || !this.mouse) return;
        const a = w.view.toScreen(first);
        const b = w.view.toScreen(this.mouse);
        ctx.save();
        ctx.strokeStyle = w.background === 'black' ? '#fff' : '#000';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.min(a.x, b.x) + 0.5, Math.min(a.y, b.y) + 0.5, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.restore();
      },
    });
  }

  // ---- Toolbar ----

  private runButton(tab: ToolbarTab, id: number): void {
    const i = tab.buttons.findIndex((b) => b.id === id);
    if (tab.name !== 'View') this.setTool(null);
    if (this.implemented.has(id)) {
      void this.run(id);
      return;
    }
    if (i >= 0) this.toolbar.setActiveButton(i);
    this.updatePrompt();
  }

  private runControl(id: string): void {
    if (id === 'layerChanged') {
      const w = this.mdi.active;
      if (w) w.doc.drawing.header.currentLayer = this.toolbar.currentLayer;
      return;
    }
    const label = id.replace(/([A-Z])/g, ' $1').toLowerCase();
    this.status.setPrompt(`The ${label} button is not available yet in eDeltaCAD`);
  }

  private tabChanged(tab: ToolbarTab, prev: ToolbarTab): void {
    // Picking any tab except View ends the command in progress.
    if (tab.name !== 'View' && prev.name !== tab.name) this.setTool(null);
    this.updatePrompt();
  }

  // ---- Files ----

  private nextSheetName(): string {
    this.sheetCounter += 1;
    return `Sheet${this.sheetCounter}`;
  }

  private canAddWindow(): boolean {
    if (this.mdi.windows.length >= MAX_WINDOWS) {
      void messageBox(`No more than ${MAX_WINDOWS} drawings can be open at once. Close a drawing first.`);
      return false;
    }
    return true;
  }

  private addWindow(doc: DrawingDocument): DrawingWindow | null {
    if (!this.canAddWindow()) return null;
    const w = new DrawingWindow(doc, this);
    this.mdi.add(w);
    this.refresh();
    return w;
  }

  async newDrawing(): Promise<void> {
    if (!this.canAddWindow()) return;
    const name = await chooseTemplate(TEMPLATES);
    if (!name) return;
    try {
      const res = await fetch(`new/${name}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const drawing = readDrawing(new Uint8Array(await res.arrayBuffer()));
      this.addWindow(new DrawingDocument(drawing, this.nextSheetName(), false));
    } catch (e) {
      await messageBox(`Could not load the template ${name}: ${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  private async openDialog(): Promise<void> {
    if (!hasFilePickers()) {
      this.fileInput.click();
      return;
    }
    try {
      for (const f of await pickFilesToOpen()) {
        if (!this.canAddWindow()) return;
        this.openOne(f.bytes, f.name, f.handle);
      }
    } catch (e) {
      await messageBox(`Cannot open the file.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  private openOne(bytes: Uint8Array, name: string, handle?: FileHandleLike): void {
    try {
      const w = this.openBytes(bytes, name);
      if (w && handle) w.doc.handle = handle;
    } catch (e) {
      const msg = e instanceof DcFormatError ? e.message : `Unexpected error: ${(e as Error).message}`;
      void messageBox(`Cannot open ${name}.\n\n${msg}`, 'DeltaCad', 'error');
    }
  }

  /** Save a drawing. Returns false if the user cancelled or saving failed. */
  async save(doc: DrawingDocument, saveAs: boolean): Promise<boolean> {
    let bytes: Uint8Array;
    try {
      bytes = writeDrawing(doc.drawing);
    } catch (e) {
      await messageBox(`Cannot save ${doc.name}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
      return false;
    }
    const suggested = withDcExtension(doc.name);
    try {
      if (hasFilePickers()) {
        let handle = saveAs || !doc.named ? null : doc.handle ?? null;
        if (!handle) handle = await pickSaveHandle(suggested);
        if (!handle) return false;
        await writeToHandle(handle, bytes);
        doc.handle = handle;
        doc.name = handle.name;
      } else {
        // Without file access the browser downloads the drawing instead.
        let name = suggested;
        if (saveAs || !doc.named) {
          const n = await promptText('Save As', 'File name:', suggested);
          if (!n) return false;
          name = withDcExtension(n);
        }
        downloadFile(name, bytes);
        doc.name = name;
      }
    } catch (e) {
      await messageBox(`Cannot save ${doc.name}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
      return false;
    }
    doc.named = true;
    doc.modified = false;
    for (const w of this.mdi.windows) if (w.doc === doc) w.updateTitle();
    this.refresh();
    return true;
  }

  async openFiles(files: File[]): Promise<void> {
    for (const f of files) {
      if (!this.canAddWindow()) return;
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        this.openBytes(bytes, f.name);
      } catch (e) {
        const msg = e instanceof DcFormatError ? e.message : `Unexpected error: ${(e as Error).message}`;
        await messageBox(`Cannot open ${f.name}.\n\n${msg}`, 'DeltaCad', 'error');
      }
    }
  }

  openBytes(bytes: Uint8Array, name: string): DrawingWindow | null {
    const drawing = readDrawing(bytes);
    return this.addWindow(new DrawingDocument(drawing, name, true));
  }

  async openUrl(url: string): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.openBytes(new Uint8Array(await res.arrayBuffer()), decodeURIComponent(url.split('/').pop() ?? url));
    } catch (e) {
      await messageBox(`Cannot open ${url}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  private async canClose(w: DrawingWindow): Promise<boolean> {
    const others = this.mdi.windows.filter((x) => x !== w && x.doc === w.doc);
    if (!w.doc.modified || others.length) return true;
    const r = await confirmBox(`Save changes to ${w.doc.name}?`);
    if (r === 'cancel') return false;
    if (r === 'yes') return this.save(w.doc, false);
    return true;
  }

  private attachDragDrop(): void {
    this.el.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void this.openFiles(files);
    });
  }

  // ---- Keyboard ----

  private accelerators(): Map<string, number> {
    const table = this.mdi.windows.length ? ACCELERATORS.MAINMENUBAR : ACCELERATORS.MINIMENUBAR;
    return new Map(table.map(([k, id]) => [k.toUpperCase(), id]));
  }

  private attachKeyboard(): void {
    const handler = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-overlay')) return;
      if (this.menubar.handleKey(e)) {
        e.preventDefault();
        return;
      }
      if (e.type !== 'keydown') return;
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
      const key = keyName(e);
      const id = this.accelerators().get(key);
      if (id !== undefined) {
        e.preventDefault();
        if (!this.runAccelerator(id, key)) void this.run(id);
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      this.dataEntryKey(e);
    };
    document.addEventListener('keydown', handler);
    document.addEventListener('keyup', handler);
  }

  /** Everything typed goes to the status bar's Data Entry Line. */
  private dataEntryKey(e: KeyboardEvent): void {
    if (!this.mdi.windows.length) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (this.entry) this.entry = '';
      else this.setTool(null);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      this.entry = this.entry.slice(0, -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.submitEntry();
      return;
    } else if (e.key.length === 1) {
      e.preventDefault();
      this.entry += e.key;
    } else return;
    this.status.setEntry(this.entry);
  }

  private submitEntry(): void {
    const text = this.entry.trim();
    this.entry = '';
    this.status.setEntry('');
    const w = this.active;
    if (!text || !w || !this.tool) return;
    const m = text.match(/^\s*(-?[\d.]+(?:e-?\d+)?)\s*[,; ]\s*(-?[\d.]+(?:e-?\d+)?)\s*$/i);
    if (!m) {
      this.status.setPrompt(`Cannot read "${text}". ${this.tool.prompt()}`);
      return;
    }
    const clamp = (v: number) => Math.max(-100000, Math.min(100000, v));
    this.tool.click(w, { x: clamp(parseFloat(m[1])), y: clamp(parseFloat(m[2])) });
  }

  // ---- DrawingWindowHost ----

  activate(w: DrawingWindow): void {
    this.mdi.activate(w);
  }

  close(w: DrawingWindow): void {
    void this.mdi.close(w).then(() => this.refresh());
  }

  minimize(w: DrawingWindow): void {
    this.mdi.minimize(w);
    this.refresh();
  }

  toggleMaximize(w: DrawingWindow): void {
    this.mdi.toggleMaximize(w);
  }

  mouseMoved(w: DrawingWindow, p: Pt | null): void {
    this.mouse = p;
    this.updateMouse();
    if (this.tool?.overlay) w.render();
  }

  viewChanged(w: DrawingWindow): void {
    if (w === this.active) this.status.setScale(w.view.viewScale);
  }

  canvasClick(w: DrawingWindow, p: Pt): void {
    this.tool?.click(w, p);
  }

  drawOverlay(w: DrawingWindow, ctx: CanvasRenderingContext2D): void {
    this.tool?.overlay?.(w, ctx);
  }
}

/** KeyboardEvent -> accelerator table name such as "CTRL+SHIFT+Y" or "SHIFT+PAGEUP". */
export function keyName(e: KeyboardEvent): string {
  const names: Record<string, string> = {
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
    PageUp: 'PAGEUP',
    PageDown: 'PAGEDOWN',
    Home: 'HOME',
    Delete: 'DEL',
  };
  let key = names[e.key] ?? e.key.toUpperCase();
  // Shifted digits (Ctrl+Shift+1) report "!" etc.; use the physical key instead.
  if (e.code.startsWith('Digit')) key = e.code.slice(5);
  else if (e.code.startsWith('Key')) key = e.code.slice(3);
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('CTRL');
  if (e.shiftKey) parts.push('SHIFT');
  if (e.altKey) parts.push('ALT');
  parts.push(key);
  return parts.join('+');
}
