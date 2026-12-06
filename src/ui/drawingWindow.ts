/**
 * An MDI child window showing one drawing, with classic scroll bars.
 */
import { drawGrid, startupGrid, type GridSettings } from './grid';
import type { DrawingDocument } from '../document';
import type { Bounds, Primitive, Pt } from '../render/geometry';
import { Renderer } from '../render/renderer';
import { Viewport, type ViewState } from '../render/viewport';
import { h } from './dom';

export interface DrawingWindowHost {
  activate(w: DrawingWindow): void;
  close(w: DrawingWindow): void;
  minimize(w: DrawingWindow): void;
  toggleMaximize(w: DrawingWindow): void;
  mouseMoved(w: DrawingWindow, p: Pt | null, e?: MouseEvent): void;
  viewChanged(w: DrawingWindow): void;
  /** Left click on the drawing at world point p. */
  canvasClick(w: DrawingWindow, p: Pt, e: MouseEvent): void;
  /** Right click on the drawing: the same as Enter. */
  canvasRightClick(w: DrawingWindow): void;
  /** Entities to draw in the highlight colour. */
  highlight(w: DrawingWindow): ReadonlySet<number> | undefined;
  /** Draw rubber-band previews and markers over the drawing. */
  drawOverlay(w: DrawingWindow, ctx: CanvasRenderingContext2D): void;
}

/** Zoom factor of one Zoom In / Zoom Out step. */
export const ZOOM_STEP = Math.SQRT2;
/** Shift+PageUp/PageDown use a smaller step. */
export const SMALL_ZOOM_STEP = Math.pow(2, 0.25);

export class DrawingWindow {
  readonly el: HTMLElement;
  readonly titleEl: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly view: Viewport;
  private renderer: Renderer;
  private ctx: CanvasRenderingContext2D;
  private surface: HTMLElement;
  private hbar: ScrollBar;
  private vbar: ScrollBar;
  private history: ViewState[] = [];
  readonly bookmarks = new Map<number, ViewState>();
  private frame = 0;
  private fitted = false;
  background: 'white' | 'black' = 'white';
  /** This window's grid (View > Grid). */
  grid: GridSettings = startupGrid();
  /** Restored geometry while maximized or minimized. */
  restoreRect = { left: 0, top: 0, width: 0, height: 0 };
  minimized = false;

  constructor(
    public doc: DrawingDocument,
    private host: DrawingWindowHost,
  ) {
    this.view = new Viewport(doc.scale);
    this.canvas = h('canvas', { class: 'drawing-canvas' });
    this.ctx = this.canvas.getContext('2d')!;
    this.renderer = new Renderer(this.ctx, this.view);
    this.surface = h('div', { class: 'drawing-surface' }, this.canvas);
    this.hbar = new ScrollBar('h', (v) => this.scrollTo('h', v), (d) => this.scrollStep('h', d));
    this.vbar = new ScrollBar('v', (v) => this.scrollTo('v', v), (d) => this.scrollStep('v', d));
    const body = h('div', { class: 'mdi-body' }, this.surface, this.vbar.el, this.hbar.el, h('div', { class: 'sb-corner' }));

    const btn = (cls: string, title: string, fn: () => void) => {
      const b = h('button', { class: `cap-btn ${cls}`, title, type: 'button' });
      b.addEventListener('mousedown', (e) => e.stopPropagation());
      b.addEventListener('click', fn);
      return b;
    };
    this.titleEl = h('span', { class: 'mdi-title-text' });
    const titleBar = h(
      'div',
      { class: 'mdi-title' },
      h('span', { class: 'mdi-icon' }),
      this.titleEl,
      h(
        'span',
        { class: 'cap-btns' },
        btn('min', 'Minimize', () => host.minimize(this)),
        btn('max', 'Maximize', () => host.toggleMaximize(this)),
        btn('close', 'Close', () => host.close(this)),
      ),
    );
    titleBar.addEventListener('dblclick', () => host.toggleMaximize(this));
    this.el = h('div', { class: 'mdi-child' }, titleBar, body, h('div', { class: 'mdi-grip' }));
    this.el.addEventListener('mousedown', () => host.activate(this), true);
    this.enableDragResize(titleBar);
    this.attachEvents();
    new ResizeObserver(() => this.resize()).observe(this.surface);
    this.updateTitle();
  }

  get title(): string {
    return this.doc.name + (this.doc.modified ? ' *' : '');
  }

  updateTitle(): void {
    this.titleEl.textContent = this.title;
  }

  private resize(): void {
    const r = this.surface.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    this.view.width = r.width;
    this.view.height = r.height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    if (!this.fitted) {
      this.fitted = true;
      this.view.fit(this.doc.bounds);
      this.host.viewChanged(this);
    }
    this.render(true);
  }

  /** Redraw on the next animation frame (or now when `sync`). */
  render(sync = false): void {
    if (sync) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.paint();
      return;
    }
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private paint(): void {
    const dpr = window.devicePixelRatio || 1;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.renderer.clear(this.background === 'black' ? '#000' : '#fff');
    drawGrid(this.ctx, this.view, this.grid, this.doc.scale);
    this.renderer.draw(this.doc.prims, {
      background: this.background,
      settings: this.doc.settings,
      fonts: this.doc.fonts,
      highlight: this.host.highlight(this),
    });
    this.host.drawOverlay(this, this.ctx);
    this.updateScrollBars();
  }

  /** The drawing as shown in the window, drawn `scale` times larger (screen export). */
  snapshot(scale = 1): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(this.view.width * scale));
    c.height = Math.max(1, Math.round(this.view.height * scale));
    const ctx = c.getContext('2d')!;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const r = new Renderer(ctx, this.view);
    r.clear(this.background === 'black' ? '#000' : '#fff');
    drawGrid(ctx, this.view, this.grid, this.doc.scale);
    r.draw(this.doc.prims, { background: this.background, settings: this.doc.settings, fonts: this.doc.fonts });
    return c;
  }

  /** Draw extra primitives (rubber-band previews) with this drawing's settings. */
  drawPrims(prims: Primitive[]): void {
    this.renderer.draw(prims, { background: this.background, settings: this.doc.settings, fonts: this.doc.fonts });
  }

  // ---- View commands ----

  private pushHistory(): void {
    // DeltaCad remembers five previous views.
    this.history.push(this.view.snapshot());
    if (this.history.length > 5) this.history.shift();
  }

  private changed(): void {
    this.render();
    this.host.viewChanged(this);
  }

  viewAll(): void {
    this.pushHistory();
    this.view.fit(this.doc.bounds);
    this.changed();
  }

  viewBox(b: Bounds): void {
    if (b.maxX - b.minX < 1e-9 || b.maxY - b.minY < 1e-9) return;
    this.pushHistory();
    this.view.fit(b, 0);
    this.changed();
  }

  zoom(factor: number, at?: Pt): void {
    this.pushHistory();
    const s = at ? this.view.toScreen(at) : { x: this.view.width / 2, y: this.view.height / 2 };
    this.view.zoomAt(factor, s.x, s.y);
    this.changed();
  }

  setViewScale(scale: number): void {
    if (!(scale > 0)) return;
    this.pushHistory();
    this.view.viewScale = scale;
    this.changed();
  }

  centerOn(p: Pt): void {
    this.pushHistory();
    this.view.cx = p.x;
    this.view.cy = p.y;
    this.changed();
  }

  previous(): void {
    const s = this.history.pop();
    if (!s) return;
    this.view.restore(s);
    this.changed();
  }

  /** Pan by a fraction of the window: dx, dy in window widths/heights (y up). */
  panFraction(dx: number, dy: number): void {
    this.view.panPixels(-dx * this.view.width, dy * this.view.height);
    this.changed();
  }

  bookmark(n: number, store: boolean): void {
    if (store) this.bookmarks.set(n, this.view.snapshot());
    else {
      const s = this.bookmarks.get(n);
      if (!s) return;
      this.pushHistory();
      this.view.restore(s);
      this.changed();
    }
  }

  // ---- Mouse ----

  private attachEvents(): void {
    const c = this.canvas;
    const local = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    c.addEventListener('mousemove', (e) => {
      const s = local(e);
      this.host.mouseMoved(this, this.view.toWorld(s.x, s.y), e);
    });
    c.addEventListener('mouseleave', () => this.host.mouseMoved(this, null));
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const s = local(e);
        const steps = Math.sign(e.deltaY || e.deltaX);
        if (!steps) return;
        if (e.shiftKey) this.panFraction(steps * 0.1, 0);
        else if (e.ctrlKey) this.panFraction(0, -steps * 0.1);
        else {
          this.pushHistory();
          this.view.zoomAt(steps < 0 ? 1.25 : 0.8, s.x, s.y);
          this.changed();
        }
      },
      { passive: false },
    );
    c.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        const s = local(e);
        this.host.canvasClick(this, this.view.toWorld(s.x, s.y), e);
      } else if (e.button === 1) {
        e.preventDefault();
        const s = local(e);
        this.centerOn(this.view.toWorld(s.x, s.y));
      }
    });
    c.addEventListener('auxclick', (e) => e.preventDefault());
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.host.canvasRightClick(this);
    });
  }

  // ---- Scroll bars ----

  private extents(): Bounds {
    const v = this.view.visibleBounds();
    const b = this.doc.bounds ?? v;
    const w = v.maxX - v.minX;
    const hgt = v.maxY - v.minY;
    return {
      minX: Math.min(b.minX - w / 2, v.minX),
      maxX: Math.max(b.maxX + w / 2, v.maxX),
      minY: Math.min(b.minY - hgt / 2, v.minY),
      maxY: Math.max(b.maxY + hgt / 2, v.maxY),
    };
  }

  private updateScrollBars(): void {
    const e = this.extents();
    const v = this.view.visibleBounds();
    this.hbar.set((v.minX - e.minX) / (e.maxX - e.minX), (v.maxX - v.minX) / (e.maxX - e.minX));
    // Vertical bar runs top to bottom, world y runs up.
    this.vbar.set((e.maxY - v.maxY) / (e.maxY - e.minY), (v.maxY - v.minY) / (e.maxY - e.minY));
  }

  private scrollTo(axis: 'h' | 'v', pos: number): void {
    const e = this.extents();
    const v = this.view.visibleBounds();
    if (axis === 'h') this.view.cx = e.minX + pos * (e.maxX - e.minX) + (v.maxX - v.minX) / 2;
    else this.view.cy = e.maxY - pos * (e.maxY - e.minY) - (v.maxY - v.minY) / 2;
    this.changed();
  }

  /** d: +/-1 for an arrow step (1/10 window), +/-10 for a page (almost one window). */
  private scrollStep(axis: 'h' | 'v', d: number): void {
    const f = Math.abs(d) >= 10 ? Math.sign(d) * 0.9 : d * 0.1;
    if (axis === 'h') this.panFraction(f, 0);
    else this.panFraction(0, -f);
  }

  // ---- Window dragging and resizing ----

  private enableDragResize(titleBar: HTMLElement): void {
    const drag = (e: MouseEvent, mode: 'move' | 'size') => {
      if (e.button !== 0 || this.el.classList.contains('maximized')) return;
      e.preventDefault();
      const start = { x: e.clientX, y: e.clientY, l: this.el.offsetLeft, t: this.el.offsetTop, w: this.el.offsetWidth, hh: this.el.offsetHeight };
      const move = (ev: MouseEvent) => {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        if (mode === 'move') {
          this.el.style.left = `${start.l + dx}px`;
          this.el.style.top = `${Math.max(0, start.t + dy)}px`;
        } else {
          this.el.style.width = `${Math.max(160, start.w + dx)}px`;
          this.el.style.height = `${Math.max(100, start.hh + dy)}px`;
        }
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    };
    titleBar.addEventListener('mousedown', (e) => drag(e, 'move'));
    this.el.querySelector('.mdi-grip')!.addEventListener('mousedown', (e) => drag(e as MouseEvent, 'size'));
  }
}

/** A Windows 95-style scroll bar driven by position and page size in 0..1. */
class ScrollBar {
  readonly el: HTMLElement;
  private track: HTMLElement;
  private thumb: HTMLElement;
  private pos = 0;
  private size = 1;

  constructor(
    private axis: 'h' | 'v',
    private onScroll: (pos: number) => void,
    private onStep: (d: number) => void,
  ) {
    const less = h('button', { class: `sbar-btn ${axis === 'h' ? 'left' : 'up'}`, type: 'button' });
    const more = h('button', { class: `sbar-btn ${axis === 'h' ? 'right' : 'down'}`, type: 'button' });
    this.thumb = h('div', { class: 'sbar-thumb' });
    this.track = h('div', { class: 'sbar-track' }, this.thumb);
    this.el = h('div', { class: `sbar sbar-${axis}` }, less, this.track, more);
    const repeat = (fn: () => void) => (e: MouseEvent) => {
      e.preventDefault();
      fn();
      let timer = window.setTimeout(function tick() {
        fn();
        timer = window.setTimeout(tick, 60);
      }, 400);
      const stop = () => {
        clearTimeout(timer);
        document.removeEventListener('mouseup', stop);
      };
      document.addEventListener('mouseup', stop);
    };
    less.addEventListener('mousedown', (e) => repeat(() => this.onStep(e.ctrlKey ? -0.1 : -1))(e));
    more.addEventListener('mousedown', (e) => repeat(() => this.onStep(e.ctrlKey ? 0.1 : 1))(e));
    this.track.addEventListener('mousedown', (e) => {
      if (e.target !== this.track) return;
      const r = this.track.getBoundingClientRect();
      const at = axis === 'h' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
      repeat(() => this.onStep(at < this.pos ? -10 : 10))(e);
    });
    this.thumb.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const r = this.track.getBoundingClientRect();
      const len = axis === 'h' ? r.width : r.height;
      const start = axis === 'h' ? e.clientX : e.clientY;
      const startPos = this.pos;
      let next = startPos;
      const move = (ev: MouseEvent) => {
        const cur = axis === 'h' ? ev.clientX : ev.clientY;
        next = Math.min(Math.max(startPos + (cur - start) / len, 0), 1 - this.size);
        this.place(next, this.size);
      };
      // Like DeltaCad, the view moves when the slider is let go.
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (next !== startPos) this.onScroll(next);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  set(pos: number, size: number): void {
    this.pos = Number.isFinite(pos) ? pos : 0;
    this.size = Number.isFinite(size) ? Math.min(Math.max(size, 0.02), 1) : 1;
    this.place(this.pos, this.size);
  }

  private place(pos: number, size: number): void {
    const p = `${Math.min(Math.max(pos, 0), 1) * 100}%`;
    const s = `${size * 100}%`;
    if (this.axis === 'h') {
      this.thumb.style.left = p;
      this.thumb.style.width = s;
    } else {
      this.thumb.style.top = p;
      this.thumb.style.height = s;
    }
  }
}
