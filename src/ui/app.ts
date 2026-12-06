/**
 * The DeltaCad main window: menu bar, tabbed toolbar, MDI client and status
 * bar, plus command dispatch and keyboard handling.
 */
import { DrawingDocument } from '../document';
import { copyPropertiesDialog, editObject } from './editObject';
import { resetText, textInsertionDialog, textMoreDialog } from './textOptions';
import { chooseSymbol } from './symbolsDialog';
import { changeLayerDialog, layerDialog, viewLayerDialog } from './layers';
import { gridDialog, saveStartupGrid, snapToGrid, startupGrid } from './grid';
import { backgroundDialog, loadBackground, saveBackground } from './options';
import { jobsFor, printDialog, printerSetup, printJobs, printPreview, printRegionDialog } from './printing';
import { DcApi, type MacroAppHost } from '../macro/dcapi';
import { chooseMacro, editorPrint, loadMacro, macroHelp, macroUi, nextFrame, openEditor, runMacro, runningBar, type MacroError } from './macros';
import { drawingDataDialog, drawingScaleDialog } from './drawingOptions';
import { applyStartup, clearStartup, loadStartup, startupDialog } from './startupOptions';
import { openResDialog } from './resDialog';
import { DcFormatError } from '../format/container';
import { desktop } from '../desktop';
import { crosshairsDialog, drawCrosshairs, loadCrosshairs } from './crosshairs';
import { chooseResolution, imageKind, screenImage } from './imageExport';
import type { DcEntity } from '../format/types';
import { readDrawing } from '../format/reader';
import { writeDrawing } from '../format/writer';
import { exportDxb, exportDxf, importDxb, importDxf } from '../format/exchange';
import {
  downloadFile,
  fileType,
  hasFilePickers,
  openPath,
  pathHandle,
  pickFilesToOpen,
  pickWithInput,
  pickSaveHandle,
  withDcExtension,
  writeToHandle,
  type FileHandleLike,
} from '../files';
import { centerOf, midpointNear, translation, type NewProps } from '../edit/entities';
import { entityPrimitives, buildContext, type Pt } from '../render/geometry';
import * as Draw from '../tools/draw';
import * as Sel from '../tools/select';
import * as Dim from '../tools/dim';
import * as Mod from '../tools/modify';
import type { Clipboard } from '../tools/select';
import type { CopiedProps, DimensionSettings, Modifiers, TextSettings, Tool, ToolFactory, ToolHost } from '../tools/tool';
import { Cmd } from './commands';
import { aboutBox, chooseTemplate, confirmBox, messageBox, promptNumber, promptText } from './dialogs';
import { h } from './dom';
import { DrawingWindow, SMALL_ZOOM_STEP, ZOOM_STEP, type DrawingWindowHost } from './drawingWindow';
import { EntryError, evaluateNumber, parseEntry } from './entry';
import { TEMPLATE_DATA } from './templateData';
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

/** A template's bytes, embedded in the app so File > New works offline. */
function templateBytes(name: string): Uint8Array {
  const b64 = TEMPLATE_DATA[name];
  if (!b64) throw new Error('template not found');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const WINDOW_LIST_BASE = 9100;

/** Edit menu command ids. */
export const EditCmd = {
  Undo: 8027,
  Redo: 8026,
  Cut: 8028,
  Copy: 8029,
  Paste: 8030,
  Delete: 8032,
  SelectAll: 8033,
  UnselectAll: 8034,
} as const;

/** Drawing and editing commands that take input in the drawing. */
const TOOLS: Record<number, ToolFactory> = {
  8064: (h) => new Draw.PointTool(h),
  8070: (h) => new Draw.LineTool(h),
  8071: (h) => new Draw.ContinuedLineTool(h),
  8072: (h) => new Draw.AxisLineTool(h, false),
  8073: (h) => new Draw.AxisLineTool(h, true),
  8074: (h) => new Draw.AngledLineTool(h, false),
  8075: (h) => new Draw.AngledLineTool(h, true),
  8076: (h) => new Draw.ParallelLineTool(h),
  8079: (h) => new Draw.CircleTool(h),
  8080: (h) => new Draw.CircleBoxTool(h),
  8081: (h) => new Draw.CircleThreePointTool(h),
  8083: (h) => new Draw.ArcCenterTool(h),
  8084: (h) => new Draw.ArcThreePointTool(h),
  8085: (h) => new Draw.EllipseTool(h),
  8088: (h) => new Draw.ParallelCircleTool(h),
  8089: (h) => new Draw.TwoPointCircleTool(h),
  8090: (h) => new Draw.TwoPointArcTool(h),
  8093: (h) => new Draw.RectangleTool(h, false),
  8094: (h) => new Draw.RectangleTool(h, true),
  8095: (h) => new Draw.ThreePointShapeTool(h, false),
  8096: (h) => new Draw.ThreePointShapeTool(h, true),
  8097: (h) => new Draw.MultiSidedTool(h),
  8098: (h) => new Draw.PolyPointTool(h, 'polygon'),
  8105: (h) => new Draw.TextTool(h),
  8106: (h) => new Draw.MultiTextTool(h),
  8107: (h) => new Draw.CurvedTextTool(h),
  8108: (h) => new Draw.SplineTextTool(h),
  8109: (h) => new Draw.ParallelSplineTextTool(h),
  8128: (h) => new Draw.PolyPointTool(h, 'spline'),
  8129: (h) => new Draw.PolyPointTool(h, 'closedSpline'),
  8112: (h) => new Dim.LinearDimTool(h, 'horizontal'),
  8113: (h) => new Dim.LinearDimTool(h, 'vertical'),
  8114: (h) => new Dim.LinearDimTool(h, 'angled'),
  8115: (h) => new Dim.LinearDimTool(h, 'angledAngled'),
  8116: (h) => new Dim.LeaderDimTool(h, false),
  8117: (h) => new Dim.CircleDimTool(h, true),
  8118: (h) => new Dim.CircleDimTool(h, false),
  8119: (h) => new Dim.AngleDimTool(h),
  8120: (h) => new Dim.LinearDimTool(h, 'pointToPoint'),
  8121: (h) => new Dim.LeaderDimTool(h, true),
  8122: (h) => new Dim.ArcLengthDimTool(h),
  8123: (h) => new Dim.MeasureDimTool(h, false),
  8124: (h) => new Dim.MeasureDimTool(h, true),
  8037: (h) => new Sel.SelectTool(h),
  8049: (h) => new Sel.SelectPolygonTool(h),
  8038: (h) => new Sel.BasePointTool(h),
  8039: (h) => new Sel.MoveTool(h),
  8040: (h) => new Sel.RotateTool(h),
  8041: (h) => new Sel.MirrorTool(h),
  8042: (h) => new Sel.ScaleTool(h),
  8043: (h) => new Sel.GroupTool(h),
  8044: (h) => new Sel.EraseSelectedTool(h),
  8051: (h) => new Mod.EditObjectTool(h),
  8052: (h) => new Mod.CopyPropertiesTool(h),
  8053: (h) => new Mod.MovePointTool(h),
  8054: (h) => new Sel.EraseObjectTool(h),
  8055: (h) => new Mod.SlideTool(h),
  8056: (h) => new Mod.CornerTool(h, 'corner'),
  8057: (h) => new Mod.CornerTool(h, 'chamfer'),
  8058: (h) => new Mod.CornerTool(h, 'radius'),
  8059: (h) => new Mod.SplitTool(h),
  8060: (h) => new Sel.ZOrderTool(h, true),
  8061: (h) => new Sel.ZOrderTool(h, false),
};

/** Toolbar tabs that end the command and clear the selection when picked. */
const DRAWING_TABS = new Set(['Point', 'Line', 'Circle', 'Shapes', 'Text', 'Dimension', 'Spline']);

/** How close (in screen pixels) the cursor must be to pick an object or snap to a point. */
/** Options > Macro and the Macro toolbar tab. */
export const MacroCmd = { Run: 8157, Edit: 8158, New: 32774, Help: 32773 } as const;

export const PICK_PIXELS = 6;
export const SNAP_PIXELS = 10;

export class App implements DrawingWindowHost, ToolHost {
  readonly el: HTMLElement;
  readonly menubar: MenuBar;
  readonly toolbar: Toolbar;
  readonly status: StatusBar;
  readonly mdi: MdiClient;
  private fileInput: HTMLInputElement;
  private sheetCounter = 0;
  private tool: Tool | null = null;
  /** The drawing command a View command interrupted; it resumes afterwards. */
  private suspended: Tool | null = null;
  private entry = '';
  /** Where the cursor is after snapping, and whether it snapped to something. */
  private cursor: Pt | null = null;
  private snapped = false;
  private hover: number | null = null;
  /** Shift held: lines lock to 0, 90, 180 and 270 degrees. */
  private shift = false;
  private clipboard: Clipboard | null = null;
  basePoint: Pt | null = null;
  lastPoint: Pt | null = null;
  private offsetMode = false;
  private snap: SnapMode = 'nearest';
  private snapCenter = false;
  private snapMid = false;
  private mouse: Pt | null = null;
  /** Options > Background Color, for every window. */
  private background: 'white' | 'black' = loadBackground();
  private toolbarVisible = true;
  private statusVisible = true;

  /** Commands that work in this version. Everything else is shown greyed out. */
  private readonly implemented = new Set<number>([
    Cmd.FileNew, Cmd.FileOpen, Cmd.FileSymbols, Cmd.FileClose, Cmd.FileSave, Cmd.FileSaveAs, Cmd.FileExit,
    Cmd.ViewZoomIn, Cmd.ViewZoomOut, Cmd.ViewAll, Cmd.ViewScale, Cmd.ViewBox, Cmd.ViewPoint, Cmd.ViewPrevious,
    Cmd.SnapNearest, Cmd.SnapGrid, Cmd.SnapOff, Cmd.ViewToolbar, Cmd.ViewStatusbar,
    Cmd.WindowTile, Cmd.WindowTileHoriz, Cmd.WindowTileVert, Cmd.WindowCascade, Cmd.WindowArrangeIcons,
    Cmd.WindowCloseAll, Cmd.WindowNew, Cmd.HelpAbout, Cmd.HelpLicense,
    Cmd.ViewSetLayer, Cmd.ViewLayer, Cmd.ViewGrid, Cmd.OptionsGrid, Cmd.OptionsBackground, Cmd.SelectChangeLayer,
    Cmd.OptionsDrawingScale, Cmd.OptionsDrawingData, Cmd.OptionsPoint, Cmd.OptionsLine, Cmd.OptionsCircle, Cmd.OptionsShapes,
    Cmd.OptionsText, Cmd.OptionsDimension, Cmd.OptionsSpline, Cmd.OptionsReset,
    Cmd.FilePrint, Cmd.FilePrinterSetup, Cmd.FilePrintRegion, Cmd.FilePrintPreview,
    Cmd.FileImportDwg, Cmd.FileImportDxf, Cmd.FileImportDxb, Cmd.FileExportDxf, Cmd.FileExportDxb, Cmd.FileExportImage,
    Cmd.OptionsSnapCrosshairs, Cmd.OptionsBaseCrosshairs,
    ...Object.values(EditCmd),
    ...Object.values(MacroCmd),
    ...Object.keys(TOOLS).map(Number),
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
    applyStartup(this.toolbar, loadStartup());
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
    window.addEventListener('macros-changed', () => {
      const name = this.listedMacro;
      if (name) this.toolbar.selectMacro(name);
      else if (this.toolbar.tab.name === 'Macro') this.toolbar.render();
    });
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
      Cmd.FileClose, Cmd.FileSymbols, Cmd.FileSave, Cmd.FileSaveAs, Cmd.ViewZoomIn, Cmd.ViewZoomOut, Cmd.ViewAll, Cmd.ViewScale, Cmd.ViewBox, Cmd.ViewPoint,
      Cmd.ViewPrevious, Cmd.WindowNew, Cmd.ViewSetLayer, Cmd.ViewLayer, Cmd.ViewGrid, Cmd.SelectChangeLayer,
      Cmd.OptionsDrawingScale, Cmd.OptionsDrawingData, Cmd.FilePrint, Cmd.FilePrintRegion, Cmd.FilePrintPreview,
      Cmd.FileExportDxf, Cmd.FileExportDxb, Cmd.FileExportImage,
    ];
    const doc = this.mdi.active?.doc;
    switch (id) {
      case EditCmd.Undo:
        return !!doc?.canUndo;
      case EditCmd.Redo:
        return !!doc?.canRedo;
      case EditCmd.Cut:
      case EditCmd.Copy:
      case EditCmd.Delete:
      case EditCmd.UnselectAll:
        return !!doc?.selection.size;
      case EditCmd.Paste:
        return !!doc && !!this.clipboard;
      case EditCmd.SelectAll:
        return !!doc;
    }
    if (TOOLS[id]) return !!doc;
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

  refresh(): void {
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
    } else if (this.message_) {
      // A tool's one-off message stays until the next input.
      this.status.setPrompt(this.message_);
      this.message_ = '';
    } else if (this.tool) {
      this.status.setPrompt(this.tool.prompt());
    } else {
      const t = this.toolbar.tab;
      const b = t.buttons[this.toolbar.activeIndex];
      this.status.setPrompt(b && !TOOLS[b.id] && !this.implemented.has(b.id) ? `${b.tip}: not available yet in eDeltaCAD` : '');
    }
  }

  private updateMouse(): void {
    const p = this.cursor ?? this.mouse;
    this.status.setMouse(p ? `${p.x.toFixed(4)}, ${p.y.toFixed(4)}` : '');
  }

  // ---- Commands ----

  async run(id: number): Promise<void> {
    if (!this.isEnabled(id)) return;
    const w = this.active;
    if (id >= WINDOW_LIST_BASE && id < WINDOW_LIST_BASE + MAX_WINDOWS) {
      const target = this.mdi.windows[id - WINDOW_LIST_BASE];
      if (target) this.mdi.activate(target);
      return;
    }
    if (TOOLS[id]) {
      this.startCommand(id);
      return;
    }
    switch (id) {
      case MacroCmd.Run:
        return this.runMacroCommand();
      case MacroCmd.Edit:
        return this.editMacroCommand();
      case MacroCmd.New:
        openEditor(this.editorHost, null, null);
        return;
      case MacroCmd.Help:
        return macroHelp();
      case Cmd.FileNew:
        return this.newDrawing();
      case Cmd.FileOpen:
        return this.openDialog();
      case Cmd.FileSymbols: {
        if (!this.active) return;
        const sym = await chooseSymbol(this.active.doc.drawing, this.symbolHost);
        if (!sym) return;
        this.clipboard = { entities: sym.entities, base: sym.base, source: sym, fonts: sym.fonts };
        this.toolbar.showCommand(EditCmd.Paste);
        this.setTool(new Sel.PasteTool(this, this.clipboard));
        return;
      }
      case Cmd.ViewSetLayer:
        if (w) {
          await layerDialog(w.doc);
          this.syncLayers();
        }
        return;
      case Cmd.ViewLayer: {
        if (!w) return;
        const layer = await viewLayerDialog(w.doc);
        if (layer === null) return;
        w.doc.viewLayer = layer;
        w.doc.rebuild();
        w.render();
        this.status.setPrompt(`Viewing layer ${w.doc.layerNames[layer]}. Press ESC to end.`);
        return;
      }
      case Cmd.SelectChangeLayer:
        if (w) await changeLayerDialog(w.doc);
        this.refresh();
        return;
      case Cmd.ViewGrid:
      case Cmd.OptionsGrid: {
        const startup = id === Cmd.OptionsGrid;
        const scale = w?.doc.scale ?? 1;
        const r = await gridDialog(startup || !w ? startupGrid() : w.grid, this.snap, startup ? 1 : scale, startup ? 'Grid Startup Options' : undefined);
        if (!r) return;
        if (startup) saveStartupGrid(r.grid);
        else if (w) w.grid = r.grid;
        this.snap = r.snap;
        this.status.setSnap(this.snap, this.snapCenter, this.snapMid);
        this.renderAll();
        this.refresh();
        return;
      }
      case Cmd.FileImportDwg:
        return this.importFile('dwg');
      case Cmd.FileImportDxf:
        return this.importFile('dxf');
      case Cmd.FileImportDxb:
        return this.importFile('dxb');
      case Cmd.OptionsSnapCrosshairs:
      case Cmd.OptionsBaseCrosshairs: {
        const kind = id === Cmd.OptionsSnapCrosshairs ? 'snap' : 'base';
        if (await crosshairsDialog(kind)) this.crosshairs[kind] = loadCrosshairs(kind);
        this.renderAll();
        return;
      }
      case Cmd.FileExportImage:
        if (w) await this.exportImage(w);
        return;
      case Cmd.FileExportDxf:
        if (w) await this.exportFile(w.doc, 'dxf');
        return;
      case Cmd.FileExportDxb:
        if (w) await this.exportFile(w.doc, 'dxb');
        return;
      case Cmd.FilePrint:
        if (w) await printDialog(w.doc, w.view.visibleBounds(), () => printRegionDialog(w.doc, w.view.visibleBounds()));
        return;
      case Cmd.FilePrinterSetup:
        await printerSetup();
        return;
      case Cmd.FilePrintRegion:
        if (w) {
          await printRegionDialog(w.doc, w.view.visibleBounds());
          this.refresh();
        }
        return;
      case Cmd.FilePrintPreview:
        if (w) await printPreview(w.doc);
        return;
      case Cmd.OptionsBackground: {
        const black = await backgroundDialog(this.background);
        if (black === null) return;
        this.background = black ? 'black' : 'white';
        saveBackground(this.background);
        for (const win of this.mdi.windows) win.background = this.background;
        this.renderAll();
        return;
      }
      case Cmd.OptionsDrawingScale:
        if (w && (await drawingScaleDialog(w.doc))) {
          for (const win of this.mdi.windows) if (win.doc === w.doc) win.view.drawingScale = w.doc.scale;
          this.renderAll();
          this.refresh();
        }
        return;
      case Cmd.OptionsDrawingData:
        if (w) await drawingDataDialog(w.doc);
        return;
      case Cmd.OptionsPoint:
      case Cmd.OptionsLine:
      case Cmd.OptionsCircle:
      case Cmd.OptionsShapes:
      case Cmd.OptionsText:
      case Cmd.OptionsDimension:
      case Cmd.OptionsSpline: {
        const tab = { [Cmd.OptionsPoint]: 'Point', [Cmd.OptionsLine]: 'Line', [Cmd.OptionsCircle]: 'Circle', [Cmd.OptionsShapes]: 'Shapes', [Cmd.OptionsText]: 'Text', [Cmd.OptionsDimension]: 'Dimension', [Cmd.OptionsSpline]: 'Spline' }[id]!;
        await startupDialog(tab, loadStartup(), this.toolbar);
        return;
      }
      case Cmd.OptionsReset: {
        const r = await openResDialog('2000', (d) => {
          d.setChecked(2002, true);
          d.hide(2601);
        }, undefined, (d) => {
          if (d.checked(2003)) clearStartup();
        });
        if (r === 'ok') this.status.setPrompt('The options will be reset the next time eDeltaCAD is started.');
        return;
      }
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
        this.startViewTool({
          id: Cmd.ViewPoint,
          tab: 'View',
          prompt: () => 'Select point to center the view on, or enter X,Y',
          point: (p) => {
            this.active?.centerOn(p);
            this.endViewTool();
          },
        });
        return;
      case EditCmd.Undo:
      case EditCmd.Redo: {
        const doc = this.mdi.active?.doc;
        if (!doc) return;
        this.tool?.cancel?.();
        if (id === EditCmd.Undo) doc.undo();
        else doc.redo();
        this.refresh();
        return;
      }
      case EditCmd.Cut:
      case EditCmd.Copy:
        this.copySelection(id === EditCmd.Cut);
        return;
      case EditCmd.Paste:
        if (this.clipboard) {
          this.toolbar.showCommand(EditCmd.Paste);
          this.setTool(new Sel.PasteTool(this, this.clipboard));
        }
        return;
      case EditCmd.Delete:
        Sel.eraseSelection(this);
        this.refresh();
        return;
      case EditCmd.SelectAll: {
        const doc = this.mdi.active?.doc;
        if (!doc) return;
        doc.selection = new Set(doc.drawing.entities.map((_, i) => i));
        this.startCommand(Sel.SelectCmd.Select);
        return;
      }
      case EditCmd.UnselectAll:
        this.clearSelection();
        this.refresh();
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
          'eDeltaCAD is free, open source software released under the GNU GPL v3 or later. ' +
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
    this.suspended = null;
    this.entry = '';
    this.message_ = '';
    this.status.setEntry('');
    this.hover = null;
    this.renderAll();
    this.updatePrompt();
  }

  /** Start a drawing or editing command by its menu id. */
  startCommand(id: number): void {
    const f = TOOLS[id];
    if (!f || !this.active) return;
    // Show the command's tab and button first: picking a tab may end the current command.
    this.toolbar.showCommand(id);
    this.setTool(f(this));
  }

  /** View commands interrupt a drawing command instead of ending it. */
  private startViewTool(t: Tool): void {
    const prev = this.tool && this.tool.tab !== 'View' ? this.tool : this.suspended;
    this.toolbar.showCommand(t.id);
    this.setTool(t);
    this.suspended = prev;
  }

  private endViewTool(): void {
    const prev = this.suspended;
    this.setTool(null);
    if (prev) {
      this.tool = prev;
      this.renderAll();
      this.updatePrompt();
    }
  }

  private startViewBox(): void {
    let first: Pt | null = null;
    this.startViewTool({
      id: Cmd.ViewBox,
      tab: 'View',
      prompt: () => (first ? 'Select second corner of the view box' : 'Select first corner of the view box'),
      point: (p) => {
        if (!first) {
          first = p;
          this.updatePrompt();
          return;
        }
        const a = first;
        const w = this.active;
        this.endViewTool();
        w?.viewBox({ minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) });
      },
      cancel: () => {
        if (!first) return false;
        first = null;
        return true;
      },
      overlay: (ctx, w, cursor) => {
        if (!first || !cursor) return;
        const a = w.view.toScreen(first);
        const b = w.view.toScreen(cursor);
        ctx.save();
        ctx.strokeStyle = w.background === 'black' ? '#fff' : '#000';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.min(a.x, b.x) + 0.5, Math.min(a.y, b.y) + 0.5, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.restore();
      },
    });
  }

  private renderAll(): void {
    for (const w of this.mdi.windows) w.render();
  }

  private clearSelection(): void {
    for (const w of this.mdi.windows) w.doc.selection.clear();
    this.renderAll();
  }

  private copySelection(cut: boolean): void {
    const doc = this.mdi.active?.doc;
    if (!doc || !doc.selection.size) return;
    const sel = [...doc.selection].sort((a, b) => a - b);
    const b = doc.hits.boundsOf(doc.selection);
    const base = this.basePoint ?? (b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: 0, y: 0 });
    this.clipboard = { entities: sel.map((i) => doc.drawing.entities[i]), base, source: doc.drawing, fonts: doc.drawing.header.fonts };
    if (cut) Sel.eraseSelection(this);
    this.refresh();
  }

  // ---- Macros ----

  private macroRunning = false;

  /** The macro picked on the Macro toolbar tab's list. */
  private get listedMacro(): string | undefined {
    return this.toolbar.macros[this.toolbar.macro];
  }

  private async runMacroCommand(): Promise<void> {
    const name = await chooseMacro('Run', this.listedMacro);
    if (!name) return;
    this.toolbar.selectMacro(name);
    let src: string;
    try {
      src = await loadMacro(name);
    } catch (e) {
      await messageBox((e as Error).message, 'DeltaCad', 'error');
      return;
    }
    await this.runMacroSource(name, src, true);
  }

  private async editMacroCommand(): Promise<void> {
    const name = await chooseMacro('Edit', this.listedMacro);
    if (!name) return;
    this.toolbar.selectMacro(name);
    try {
      openEditor(this.editorHost, name, await loadMacro(name));
    } catch (e) {
      await messageBox((e as Error).message, 'DeltaCad', 'error');
    }
  }

  /** Options > Snap Mode Crosshairs and Select Base Point Crosshairs. */
  private crosshairs = { snap: loadCrosshairs('snap'), base: loadCrosshairs('base') };

  private readonly symbolHost = ((app: App) => ({
    get clipboard(): Sel.Clipboard | null {
      return app.clipboard;
    },
    set clipboard(c: Sel.Clipboard | null) {
      app.clipboard = c;
    },
  }))(this);

  private readonly editorHost = { run: (name: string, src: string) => this.runMacroSource(name, src, false) };

  /** Run a macro. Its changes to each drawing become one undo step. */
  async runMacroSource(name: string, src: string, report: boolean): Promise<MacroError | null> {
    if (this.macroRunning) return null;
    this.macroRunning = true;
    this.setTool(null);
    const dc = new DcApi(this.macroHost(), nextFrame);
    let stop = () => {};
    const remove = runningBar(name, () => stop());
    let err: MacroError | null;
    try {
      const run = runMacro(src, { ui: macroUi(editorPrint), dc, frame: nextFrame });
      stop = run.stop;
      err = await run.done;
    } finally {
      remove();
      this.macroRunning = false;
      this.syncLayers();
      this.toolbar.render();
      this.renderAll();
      if (!this.tool) this.startTabCommand();
      this.refresh();
    }
    if (err && report) await messageBox(`${name}\n\n${err.line ? `Line ${err.line}: ` : ''}${err.message}`, 'DeltaCad Macro Error', 'error');
    return err;
  }

  private macroHost(): MacroAppHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const app = this;
    const findTemplate = (name: string) => {
      const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
      if (!base) return 'DEFAULT.DC';
      return TEMPLATES.find((t) => t.toLowerCase() === base || t.toLowerCase() === `${base}.dc`) ?? null;
    };
    return {
      toolbar: this.toolbar,
      windows: () => this.mdi.windows,
      active: () => this.mdi.active,
      activate: (w) => this.activate(w),
      get basePoint() {
        return app.basePoint;
      },
      set basePoint(p) {
        app.basePoint = p;
      },
      get clipboard() {
        return app.clipboard;
      },
      set clipboard(c) {
        app.clipboard = c;
      },
      refresh: () => {
        this.syncLayers();
        this.refresh();
      },
      newDrawing: async (name) => {
        const t = findTemplate(name);
        if (!t || !this.canAddWindow()) return null;
        return this.addWindow(new DrawingDocument(readDrawing(templateBytes(t)), this.nextSheetName(), false));
      },
      openDrawing: async (name) => {
        if (desktop) {
          const path = desktop.resolve(/\.[^\\/.]+$/.test(name) ? name : `${name}.DC`);
          if (!desktop.exists(path) || !this.canAddWindow()) return null;
          const before = this.mdi.windows.length;
          const f = openPath(path);
          this.openOne(f.bytes, f.name, f.handle);
          return this.mdi.windows.length > before ? this.mdi.active : null;
        }
        const base = name.split(/[\\/]/).pop() ?? name;
        const file = /\.dc$/i.test(base) ? base : `${base}.DC`;
        // DeltaCad's sample drawings open by name; any other file has to be picked.
        const res = await fetch(`samples/${encodeURIComponent(file.toUpperCase())}`).catch(() => null);
        if (res?.ok && this.canAddWindow()) return this.openBytes(new Uint8Array(await res.arrayBuffer()), file.toUpperCase());
        await messageBox(`The macro is opening ${name}.\n\nA web page can't open files by name: pick the file in the next window.`);
        const before = this.mdi.windows.length;
        await this.openDialog();
        return this.mdi.windows.length > before ? this.mdi.active : null;
      },
      closeWindow: async (w, ask) => {
        if (!ask) w.doc.modified = false;
        await this.mdi.close(w);
        this.refresh();
      },
      save: async (doc, saveAs, name) => {
        if (name && desktop) {
          doc.handle = pathHandle(desktop.resolve(withDcExtension(name)));
          doc.name = doc.handle.name;
          doc.named = true;
          return this.save(doc, false);
        }
        if (name) doc.name = name.split(/[\\/]/).pop() ?? name;
        return this.save(doc, saveAs);
      },
      exportScreen: desktop
        ? async (w, path, kind, dpi) => desktop!.writeFile(desktop!.resolve(path), await screenImage(w, kind, dpi))
        : undefined,
      execute: desktop ? (cmd, wait) => desktop!.execute(cmd, wait) : undefined,
      print: async (kind) => {
        const w = this.mdi.active;
        if (!w) return;
        if (kind === 'dialog') await this.run(Cmd.FilePrint);
        else if (kind === 'preview') await printPreview(w.doc);
        else printJobs(w.doc, jobsFor(w.doc, 'all', w.view.visibleBounds()));
      },
      windowMode: (w, mode) => {
        if (mode === 0) this.minimize(w);
        else if ((mode === 2) !== this.mdi.maximized || w.minimized) this.mdi.toggleMaximize(w);
      },
      readInput: (s) => evaluateNumber(s),
      pickTolerance: (w) => this.pickTolerance(w),
      setCopyMode: (on) => {
        this.toolbar.toggles.set('copy', on);
        this.toolbar.render();
      },
      copyMode: () => this.copyMode(),
    };
  }

  // ---- ToolHost ----

  private message_ = '';

  get doc() {
    return this.active!.doc;
  }

  get win() {
    return this.active!;
  }

  props(tab: string): NewProps {
    const p = this.toolbar.props.get(tab) ?? { color: 0, lineType: 0, lineWeight: 1 };
    const layer = this.mdi.active?.doc.drawing.header.currentLayer ?? 0;
    if (tab === 'Point') {
      // Permanent points are kept; temporary points are construction marks (line type 0).
      return { color: p.color, lineType: this.toolbar.toggles.get('perm') ? 1 : 0, lineWeight: this.toolbar.pointWeight, layer };
    }
    return { ...p, layer };
  }

  textSettings(): TextSettings {
    const t = this.toolbar.text;
    return {
      font: { face: t.font, bold: t.style.includes('Bold'), italic: t.style.includes('Italic') },
      height: parseFloat(t.height) || 12,
      angle: t.angle,
      flags: t.flags,
      charSpacing: t.charSpacing,
      lineSpacing: t.lineSpacing,
    };
  }

  dimSettings(): DimensionSettings {
    const m = this.toolbar.dim;
    return {
      precision: this.toolbar.dimPrecision,
      arrowsIn: this.toolbar.arrowsIn,
      font: { face: m.font, bold: m.style.includes('Bold'), italic: m.style.includes('Italic') },
      height: m.height,
      diameterSuffix: m.diameterText,
      radiusSuffix: m.radiusText,
      diameterBefore: m.diameterBefore,
      radiusBefore: m.radiusBefore,
      anglePrecision: m.anglePrecision,
      leadingZero: m.leadingZero,
    };
  }

  copyMode(): boolean {
    return !!this.toolbar.toggles.get('copy');
  }

  message(text: string): void {
    this.message_ = text;
    this.status.setPrompt(text);
  }

  editObject(index: number): Promise<void> {
    return editObject(this, index);
  }

  copyProperties(from: DcEntity): Promise<CopiedProps | null> {
    return copyPropertiesDialog(this.doc.drawing, from);
  }

  askText(title: string, label: string, value: string): Promise<string | null> {
    return promptText(title, label, value);
  }

  // ---- Snapping and picking ----

  private pickTolerance(w: DrawingWindow): number {
    return PICK_PIXELS / w.view.pxPerUnit;
  }

  /** Object under the cursor that the current step can pick. */
  private pick(w: DrawingWindow, raw: Pt): number | null {
    const t = this.tool;
    if (!t?.picksObjects?.()) return null;
    const ents = w.doc.drawing.entities;
    return w.doc.hits.hit(raw, this.pickTolerance(w), t.accepts ? (i) => t.accepts!(ents[i], i) : undefined);
  }

  /** Apply the snap mode to a cursor position. `use` spends the one-shot snaps. */
  private snapPoint(w: DrawingWindow, raw: Pt, use: boolean): { p: Pt; snapped: boolean } {
    const doc = w.doc;
    if (this.snap === 'grid') {
      return { p: snapToGrid(raw, w.grid, doc.scale), snapped: true };
    }
    if (this.snap === 'off') return { p: raw, snapped: false };
    const ents = doc.drawing.entities;
    if (this.snapCenter || this.snapMid) {
      const tol = this.pickTolerance(w);
      const i = doc.hits.hit(raw, tol, (k) => (this.snapCenter ? centerOf(ents[k]) : midpointNear(ents[k], raw)) !== null);
      const q = i === null ? null : this.snapCenter ? centerOf(ents[i]) : midpointNear(ents[i], raw);
      if (q) {
        if (use) {
          this.snapCenter = this.snapMid = false;
          this.status.setSnap(this.snap, false, false);
        }
        return { p: q, snapped: true };
      }
    }
    const tol = SNAP_PIXELS / w.view.pxPerUnit;
    let best: Pt | null = null;
    let bestD = tol;
    for (const q of doc.snapPoints) {
      const dd = Math.abs(q.x - raw.x) + Math.abs(q.y - raw.y);
      if (dd > 2 * tol) continue;
      const d = Math.hypot(q.x - raw.x, q.y - raw.y);
      if (d <= bestD) {
        bestD = d;
        best = q;
      }
    }
    return best ? { p: { ...best }, snapped: true } : { p: raw, snapped: false };
  }

  /** With Shift held, keep the point level with or plumb to the tool's last point. */
  private orthoLock(p: Pt): Pt {
    const a = this.shift ? this.tool?.anchor?.() : null;
    if (!a) return p;
    return Math.abs(p.x - a.x) >= Math.abs(p.y - a.y) ? { x: p.x, y: a.y } : { x: a.x, y: p.y };
  }

  // ---- Toolbar ----

  private runButton(tab: ToolbarTab, id: number): void {
    if (tab.name === 'Macro') {
      void this.run(id);
      return;
    }
    const i = tab.buttons.findIndex((b) => b.id === id);
    if (tab.name !== 'View') this.setTool(null);
    if (this.implemented.has(id)) {
      if (i >= 0) this.toolbar.setActiveButton(i);
      void this.run(id);
      return;
    }
    if (i >= 0) this.toolbar.setActiveButton(i);
    this.updatePrompt();
  }

  private syncLayers(): void {
    const w = this.active;
    if (w) this.toolbar.setLayers(w.doc.layerNames, w.doc.drawing.header.currentLayer);
  }

  private runControl(id: string): void {
    if (id === 'runMacro') return void this.run(MacroCmd.Run);
    if (id === 'editMacro') return void this.run(MacroCmd.Edit);
    if (id === 'newMacro') return void this.run(MacroCmd.New);
    if (id === 'macroHelp') return void this.run(MacroCmd.Help);
    if (id === 'layerDialog') {
      void this.run(Cmd.ViewSetLayer);
      return;
    }
    if (id === 'layerChanged') {
      const w = this.mdi.active;
      if (w) w.doc.drawing.header.currentLayer = this.toolbar.currentLayer;
      return;
    }
    if (id === 'eraseTemp') {
      // Temporary points are point objects with line type 0.
      const doc = this.mdi.active?.doc;
      if (doc) {
        const keep = doc.drawing.entities.filter((e) => !(e.type === 0 && e.lineType === 0));
        if (keep.length !== doc.drawing.entities.length) doc.commit('Erase temp points', keep);
      }
      return;
    }
    if (id === 'textInsertion' || id === 'textMore' || id === 'textReset') {
      const t = this.toolbar.text;
      const done = () => this.toolbar.render();
      if (id === 'textReset') {
        resetText(t);
        done();
      } else if (id === 'textInsertion') void textInsertionDialog(t).then(done);
      else void textMoreDialog(t, this.mdi.active?.doc.drawing.header.scale || 1).then(done);
      return;
    }
    const label = id.replace(/([A-Z])/g, ' $1').toLowerCase();
    this.status.setPrompt(`The ${label} button is not available yet in eDeltaCAD`);
  }

  private tabChanged(tab: ToolbarTab, prev: ToolbarTab): void {
    // Picking any tab except View ends the command in progress; drawing tabs also clear the selection.
    if (tab.name !== 'View' && prev.name !== tab.name) {
      this.setTool(null);
      if (DRAWING_TABS.has(tab.name)) this.clearSelection();
    }
    if (tab.name !== 'View' && !this.tool) this.startTabCommand();
    this.updatePrompt();
  }

  /** The current tab's pressed button is the command that runs, as in DeltaCad. */
  private startTabCommand(): void {
    const b = this.toolbar.tab.buttons[this.toolbar.activeIndex];
    if (b && TOOLS[b.id] && this.active) this.setTool(TOOLS[b.id](this));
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
    w.background = this.background;
    doc.onChange.push(() => {
      if (w === this.mdi.active) this.syncLayers();
      w.updateTitle();
      w.render();
      if (w === this.mdi.active) document.title = `DeltaCad - [${w.title}]`;
    });
    this.mdi.add(w);
    if (!this.tool) this.startTabCommand();
    this.refresh();
    return w;
  }

  async newDrawing(): Promise<void> {
    if (!this.canAddWindow()) return;
    const name = await chooseTemplate(TEMPLATES);
    if (!name) return;
    try {
      const drawing = readDrawing(templateBytes(name));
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
        if (!handle) handle = await pickSaveHandle(suggested, undefined, doc.handle);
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

  /** File > Import: read a DXF or DXB file into a new drawing window. */
  private async importFile(kind: 'dwg' | 'dxf' | 'dxb'): Promise<void> {
    if (!this.canAddWindow()) return;
    const ext = `.${kind}`;
    const label = kind === 'dwg' ? 'DWG Drawing File' : kind === 'dxf' ? 'Drawing Exchange Format' : 'Drawing Exchange Binary';
    let files;
    try {
      files = hasFilePickers() ? await pickFilesToOpen(fileType(label, ext), false) : await pickWithInput(`${ext},${ext.toUpperCase()}`);
    } catch (e) {
      await messageBox(`Cannot open the file.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
      return;
    }
    const f = files[0];
    if (f) await this.importBytes(f.bytes, f.name, kind);
  }

  private async importBytes(bytes: Uint8Array, fileName: string, kind: 'dwg' | 'dxf' | 'dxb'): Promise<void> {
    try {
      const template = readDrawing(templateBytes('DEFAULT.DC'));
      if (kind === 'dwg') {
        this.status.setPrompt(`Reading ${fileName}...`);
        const { dwgToDxf } = await import('./dwg');
        bytes = await dwgToDxf(bytes);
        this.status.setPrompt('');
      }
      const r = kind === 'dxb' ? importDxb(bytes, template) : importDxf(bytes, template);
      const name = withDcExtension(fileName.replace(/\.(dwg|dxf|dxb)$/i, ''));
      const win = this.addWindow(new DrawingDocument(r.drawing, name, false));
      if (win) {
        win.doc.modified = true;
        win.viewAll();
        win.updateTitle();
      }
      if (!r.drawing.entities.length) await messageBox(`${fileName} has no objects DeltaCad can show.`);
      else if (r.skipped) this.status.setPrompt(`${r.skipped} objects in ${fileName} could not be imported.`);
    } catch (e) {
      await messageBox(`Cannot import ${fileName}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  /** File > Export: write the drawing as DXF or DXB. */
  private async exportFile(doc: DrawingDocument, kind: 'dxf' | 'dxb'): Promise<void> {
    const ext = kind.toUpperCase();
    let bytes: Uint8Array;
    try {
      bytes = kind === 'dxf' ? exportDxf(doc.drawing) : exportDxb(doc.drawing);
    } catch (e) {
      await messageBox(`Cannot export ${doc.name}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
      return;
    }
    const suggested = `${doc.name.replace(/\.dc$/i, '')}.${ext}`;
    try {
      if (hasFilePickers()) {
        const handle = await pickSaveHandle(suggested, fileType(kind === 'dxf' ? 'Drawing Exchange Format' : 'Drawing Exchange Binary', `.${kind}`));
        if (!handle) return;
        await writeToHandle(handle, bytes);
      } else {
        const n = await promptText('Export', 'File name:', suggested);
        if (!n) return;
        downloadFile(new RegExp(`\\.${kind}$`, 'i').test(n) ? n : `${n}.${ext}`, bytes);
      }
    } catch (e) {
      await messageBox(`Cannot export ${doc.name}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  /** File > Export > Image File from screen: the window as shown, as a JPG, BMP or PNG file. */
  private async exportImage(w: DrawingWindow): Promise<void> {
    const suggested = `${w.doc.name.replace(/\.dc$/i, '')}.JPG`;
    const types = [{ description: 'Image File (.JPG,.BMP,.PNG)', accept: { 'image/*': ['.jpg', '.bmp', '.png'] } }];
    try {
      let name: string;
      let handle: FileHandleLike | null = null;
      if (hasFilePickers()) {
        handle = await pickSaveHandle(suggested, types, w.doc.handle);
        if (!handle) return;
        name = handle.name;
      } else {
        const n = await promptText('Export', 'File name:', suggested);
        if (!n) return;
        name = imageKind(n) ? n : `${n}.JPG`;
      }
      const kind = imageKind(name) ?? 'jpg';
      const dpi = await chooseResolution();
      if (dpi === null) return;
      const bytes = await screenImage(w, kind, dpi);
      if (handle) await writeToHandle(handle, bytes);
      else downloadFile(name, bytes);
    } catch (e) {
      await messageBox(`Cannot export the image.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  /** Open a file by its path (Windows version: double-clicked in Explorer or given on the command line). */
  openPathFile(path: string): void {
    try {
      if (!this.canAddWindow()) return;
      const f = openPath(path);
      const kind = /\.(dwg|dxf|dxb)$/i.exec(f.name)?.[1].toLowerCase() as 'dwg' | 'dxf' | 'dxb' | undefined;
      if (kind) void this.importBytes(f.bytes, f.name, kind);
      else this.openOne(f.bytes, f.name, f.handle);
    } catch (e) {
      void messageBox(`Cannot open ${path}.\n\n${(e as Error).message}`, 'DeltaCad', 'error');
    }
  }

  async openFiles(files: File[]): Promise<void> {
    for (const f of files) {
      if (!this.canAddWindow()) return;
      const path = desktop?.pathForFile(f);
      if (path) {
        this.openPathFile(path);
        continue;
      }
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // Dropped DXF and DXB files are imported.
        const kind = /\.(dwg|dxf|dxb)$/i.exec(f.name)?.[1].toLowerCase() as 'dwg' | 'dxf' | 'dxb' | undefined;
        if (kind) await this.importBytes(bytes, f.name, kind);
        else this.openBytes(bytes, f.name);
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
      if (e.key === 'Shift' && this.shift !== (e.type === 'keydown')) {
        // Pressing or releasing Shift re-aims the rubber band straight away.
        this.shift = e.type === 'keydown';
        const w = this.active;
        if (w && this.mouse) {
          this.updateCursor(w, this.mouse);
          w.render();
        }
      }
      if (document.querySelector('.modal-overlay')) return;
      if (this.menubar.handleKey(e)) {
        e.preventDefault();
        return;
      }
      if (e.type !== 'keydown') return;
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
      // Ctrl+Enter starts a new line in text.
      if (e.key === 'Enter' && e.ctrlKey && this.tool?.takesText?.()) {
        e.preventDefault();
        this.entry += '\n';
        this.showEntry();
        return;
      }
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
    const doc = this.active?.doc;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.escape();
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      // Del clears what was typed; with nothing typed it erases objects.
      if (this.entry) this.entry = '';
      else if (doc?.selection.size) {
        Sel.eraseSelection(this);
        this.refresh();
      } else if (doc) this.startCommand(Sel.SelectCmd.EraseObject);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      this.entry = this.entry.slice(0, -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.submitEntry();
      return;
    } else if (e.key.startsWith('Arrow') && !this.entry && doc?.selection.size && this.active) {
      // Arrow keys nudge the selection by one pixel.
      e.preventDefault();
      const px = 1 / this.active.view.pxPerUnit;
      const dx = e.key === 'ArrowLeft' ? -px : e.key === 'ArrowRight' ? px : 0;
      const dy = e.key === 'ArrowDown' ? -px : e.key === 'ArrowUp' ? px : 0;
      const keepCopy = !!this.toolbar.toggles.get('copy');
      this.toolbar.toggles.set('copy', false);
      Sel.transformSelection(this, 'Nudge', translation(dx, dy));
      this.toolbar.toggles.set('copy', keepCopy);
      this.refresh();
      return;
    } else if (e.key.length === 1) {
      e.preventDefault();
      this.entry += e.key;
    } else return;
    this.showEntry();
  }

  private showEntry(): void {
    this.status.setEntry(this.entry.replace(/\n/g, ' ¶ '));
  }

  /** Esc clears typing, then drops a half-made object, then ends the command and unselects everything. */
  private escape(): void {
    const vd = this.active?.doc;
    if (vd && vd.viewLayer !== null && !this.entry) {
      vd.viewLayer = null;
      vd.rebuild();
      this.renderAll();
      this.updatePrompt();
      return;
    }
    if (this.entry) {
      this.entry = '';
      this.showEntry();
      return;
    }
    if (this.tool?.cancel?.()) {
      this.renderAll();
      this.updatePrompt();
      return;
    }
    if (this.tool?.tab === 'View' && this.suspended) {
      this.endViewTool();
      return;
    }
    this.setTool(null);
    this.clearSelection();
    this.refresh();
  }

  private submitEntry(): void {
    const raw = this.entry;
    const text = raw.trim();
    this.entry = '';
    this.status.setEntry('');
    const t = this.tool;
    if (!this.active || !t) return;
    if (t.takesText?.()) {
      if (raw) t.text?.(raw.replace(/\s+$/, ''));
      else t.enter?.();
      this.afterInput();
      return;
    }
    if (!text) {
      t.enter?.();
      this.afterInput();
      return;
    }
    let nums: number[];
    try {
      nums = parseEntry(text);
    } catch (err) {
      const why = err instanceof EntryError ? err.message : 'Cannot read it';
      this.status.setPrompt(`${why}: "${text}". ${t.prompt()}`);
      return;
    }
    if (nums.length === 1) {
      if (!t.number?.(nums[0])) {
        this.status.setPrompt(`Enter X,Y here. ${t.prompt()}`);
        return;
      }
    } else if (nums.length === 2) {
      if (!t.pair?.(nums[0], nums[1])) {
        if (!t.point) {
          this.status.setPrompt(`A point is not used here. ${t.prompt()}`);
          return;
        }
        // In offset mode a pair is relative to the last point entered.
        const origin = this.offsetMode ? (t.anchor?.() ?? this.lastPoint ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
        const p = { x: origin.x + nums[0], y: origin.y + nums[1] };
        this.lastPoint = p;
        t.point(p, { ctrl: false, shift: false });
      }
    } else {
      this.status.setPrompt(`Enter one number or X,Y. ${t.prompt()}`);
      return;
    }
    this.afterInput();
  }

  private afterInput(): void {
    if (this.active) this.updateCursor(this.active, this.mouse);
    this.refresh();
    this.renderAll();
  }

  // ---- DrawingWindowHost ----

  activate(w: DrawingWindow): void {
    if (this.mdi.active !== w) this.tool?.cancel?.();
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

  /** Work out the snapped cursor and the object under it. */
  private updateCursor(w: DrawingWindow, raw: Pt | null): void {
    if (!raw) {
      this.cursor = null;
      this.snapped = false;
      this.hover = null;
      return;
    }
    this.hover = this.pick(w, raw);
    if (this.hover !== null) {
      this.cursor = raw;
      this.snapped = false;
    } else {
      const s = this.snapPoint(w, raw, false);
      const locked = this.orthoLock(s.p);
      this.cursor = locked;
      this.snapped = s.snapped && this.snap === 'nearest' && locked === s.p;
    }
  }

  mouseMoved(w: DrawingWindow, p: Pt | null, e?: MouseEvent): void {
    if (e) this.shift = e.shiftKey;
    this.mouse = p;
    const before = this.hover;
    this.updateCursor(w, p);
    this.updateMouse();
    if (this.tool || before !== this.hover) w.render();
  }

  viewChanged(w: DrawingWindow): void {
    if (w === this.active) this.status.setScale(w.view.viewScale);
  }

  canvasClick(w: DrawingWindow, raw: Pt, e: MouseEvent): void {
    const t = this.tool;
    if (!t || w !== this.active) return;
    const mods: Modifiers = { ctrl: e.ctrlKey, shift: e.shiftKey };
    this.shift = e.shiftKey;
    const hit = this.pick(w, raw);
    if (hit !== null && t.object) {
      t.object(hit, raw, mods);
    } else if (t.point) {
      const p = this.orthoLock(this.snapPoint(w, raw, true).p);
      this.lastPoint = p;
      t.point(p, mods);
    }
    this.afterInput();
  }

  canvasRightClick(w: DrawingWindow): void {
    if (w !== this.active) return;
    // A right click does exactly what Enter does.
    this.submitEntry();
  }

  highlight(w: DrawingWindow): ReadonlySet<number> | undefined {
    const sel = w.doc.selection;
    if (w !== this.active || this.hover === null) return sel.size ? sel : undefined;
    return new Set([...sel, this.hover]);
  }

  drawOverlay(w: DrawingWindow, ctx: CanvasRenderingContext2D): void {
    if (w !== this.active) return;
    const t = this.tool;
    const c = this.cursor;
    if (t?.preview && c) {
      const ents = t.preview(c);
      if (ents.length) {
        const bc = buildContext(w.doc.drawing);
        w.drawPrims(ents.flatMap((e) => entityPrimitives(e, bc)));
      }
    }
    t?.overlay?.(ctx, w, c);
    if (c && this.snapped && t?.point) {
      // DeltaCad's snap cross-hairs mark the snap point.
      const s = w.view.toScreen(c);
      drawCrosshairs(ctx, s.x, s.y, this.crosshairs.snap);
    }
    const base = this.basePoint;
    if (base && w.doc.selection.size) {
      const s = w.view.toScreen(base);
      drawCrosshairs(ctx, s.x, s.y, this.crosshairs.base);
    }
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
