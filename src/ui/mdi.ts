/**
 * The MDI client area: holds up to nine drawing windows, which can be
 * maximized (the default), tiled, cascaded or minimized.
 */
import { h } from './dom';
import type { DrawingWindow } from './drawingWindow';

export const MAX_WINDOWS = 9;

export interface MdiHost {
  activeChanged(w: DrawingWindow | null): void;
  /** Ask before closing (unsaved changes). Resolve true to close. */
  canClose(w: DrawingWindow): Promise<boolean>;
}

export class MdiClient {
  readonly el: HTMLElement;
  readonly windows: DrawingWindow[] = [];
  active: DrawingWindow | null = null;
  maximized = true;
  private menuLeft: HTMLElement;
  private menuRight: HTMLElement;

  constructor(
    private host: MdiHost,
    menuSlots: { left: HTMLElement; right: HTMLElement },
  ) {
    this.el = h('div', { class: 'mdi-client' });
    this.menuLeft = menuSlots.left;
    this.menuRight = menuSlots.right;
    new ResizeObserver(() => this.layoutMinimized()).observe(this.el);
  }

  add(w: DrawingWindow): void {
    const n = this.windows.length;
    const cw = this.el.clientWidth || 800;
    const ch = this.el.clientHeight || 600;
    const off = (n % 6) * 24;
    w.restoreRect = { left: off, top: off, width: Math.max(320, cw * 0.7), height: Math.max(220, ch * 0.7) };
    this.applyRect(w, w.restoreRect);
    this.windows.push(w);
    this.el.append(w.el);
    this.activate(w);
  }

  private applyRect(w: DrawingWindow, r: { left: number; top: number; width: number; height: number }): void {
    w.el.style.left = `${r.left}px`;
    w.el.style.top = `${r.top}px`;
    w.el.style.width = `${r.width}px`;
    w.el.style.height = `${r.height}px`;
  }

  private saveRect(w: DrawingWindow): void {
    if (w.el.classList.contains('maximized') || w.minimized) return;
    w.restoreRect = { left: w.el.offsetLeft, top: w.el.offsetTop, width: w.el.offsetWidth, height: w.el.offsetHeight };
  }

  activate(w: DrawingWindow): void {
    if (this.active === w && !w.minimized) return;
    if (w.minimized) this.restoreFromMin(w);
    this.active = w;
    for (const x of this.windows) x.el.classList.toggle('active', x === w);
    // Bring to front.
    this.el.append(w.el);
    this.applyMaximized();
    this.host.activeChanged(w);
  }

  async close(w: DrawingWindow): Promise<boolean> {
    if (!(await this.host.canClose(w))) return false;
    const i = this.windows.indexOf(w);
    if (i < 0) return true;
    this.windows.splice(i, 1);
    w.el.remove();
    if (this.active === w) {
      this.active = null;
      const next = [...this.windows].reverse().find((x) => !x.minimized) ?? this.windows[this.windows.length - 1];
      if (next) this.activate(next);
      else {
        this.applyMaximized();
        this.host.activeChanged(null);
      }
    }
    this.layoutMinimized();
    return true;
  }

  async closeAll(): Promise<boolean> {
    for (const w of [...this.windows]) {
      this.activate(w);
      if (!(await this.close(w))) return false;
    }
    return true;
  }

  toggleMaximize(w: DrawingWindow): void {
    if (w.minimized) {
      this.restoreFromMin(w);
      this.maximized = true;
    } else {
      if (!this.maximized) for (const x of this.windows) this.saveRect(x);
      this.maximized = !this.maximized;
    }
    this.activate(w);
    this.applyMaximized();
  }

  minimize(w: DrawingWindow): void {
    this.saveRect(w);
    w.minimized = true;
    w.el.classList.add('minimized');
    w.el.classList.remove('maximized');
    this.layoutMinimized();
    const next = [...this.windows].reverse().find((x) => !x.minimized);
    if (next) this.activate(next);
    else {
      this.active = w;
      this.applyMaximized();
      this.host.activeChanged(w);
    }
  }

  private restoreFromMin(w: DrawingWindow): void {
    w.minimized = false;
    w.el.classList.remove('minimized');
    this.applyRect(w, w.restoreRect);
    this.layoutMinimized();
  }

  private layoutMinimized(): void {
    const mins = this.windows.filter((w) => w.minimized);
    const ch = this.el.clientHeight;
    mins.forEach((w, i) => {
      w.el.style.left = `${i * 162}px`;
      w.el.style.top = `${ch - 22}px`;
      w.el.style.width = '160px';
      w.el.style.height = '20px';
    });
  }

  private applyMaximized(): void {
    const max = this.maximized && !!this.active && !this.active.minimized;
    for (const w of this.windows) {
      const on = max && !w.minimized;
      const was = w.el.classList.contains('maximized');
      w.el.classList.toggle('maximized', on);
      if (was && !on && !w.minimized) this.applyRect(w, w.restoreRect);
    }
    this.menuLeft.textContent = '';
    this.menuRight.textContent = '';
    if (max && this.active) {
      const w = this.active;
      const btn = (cls: string, title: string, fn: () => void) => {
        const b = h('button', { class: `cap-btn small ${cls}`, title, type: 'button' });
        b.addEventListener('click', fn);
        return b;
      };
      this.menuLeft.append(h('span', { class: 'mdi-icon' }));
      this.menuRight.append(
        btn('min', 'Minimize', () => this.minimize(w)),
        btn('restore', 'Restore', () => this.toggleMaximize(w)),
        btn('close', 'Close', () => void this.close(w)),
      );
    }
  }

  tile(dir: 'grid' | 'horiz' | 'vert'): void {
    const ws = this.windows.filter((w) => !w.minimized);
    if (!ws.length) return;
    this.maximized = false;
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    let cols: number;
    let rows: number;
    if (dir === 'horiz') {
      cols = 1;
      rows = ws.length;
    } else if (dir === 'vert') {
      cols = ws.length;
      rows = 1;
    } else {
      cols = Math.ceil(Math.sqrt(ws.length));
      rows = Math.ceil(ws.length / cols);
    }
    ws.forEach((w, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      w.restoreRect = { left: (c * W) / cols, top: (r * H) / rows, width: W / cols, height: H / rows };
      w.el.classList.remove('maximized');
      this.applyRect(w, w.restoreRect);
    });
    this.applyMaximized();
  }

  cascade(): void {
    const ws = this.windows.filter((w) => !w.minimized);
    this.maximized = false;
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    ws.forEach((w, i) => {
      w.restoreRect = { left: i * 24, top: i * 24, width: W * 0.7, height: H * 0.7 };
      w.el.classList.remove('maximized');
      this.applyRect(w, w.restoreRect);
      this.el.append(w.el);
    });
    if (this.active) this.el.append(this.active.el);
    this.applyMaximized();
  }

  arrangeIcons(): void {
    this.layoutMinimized();
  }
}
