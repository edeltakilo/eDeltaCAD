/**
 * Two-row status bar: Instruction Line and Data Entry Line on the left; units,
 * mouse location, view scale, bookmarks and snap indicators on the right.
 */
import { h } from './dom';

export type SnapMode = 'nearest' | 'grid' | 'off';

export interface StatusHost {
  zoomOut(): void;
  zoomIn(): void;
  setScale(): void;
  bookmark(n: number, store: boolean): void;
  cycleSnap(): void;
  toggleSnapCenter(): void;
  toggleSnapMidpoint(): void;
}

export class StatusBar {
  readonly el: HTMLElement;
  private instruction: HTMLElement;
  private dataEntry: HTMLElement;
  private offsetTag: HTMLElement;
  private entryText: HTMLElement;
  private mouse: HTMLElement;
  private units: HTMLElement;
  private scale: HTMLElement;
  private storeBtn: HTMLElement;
  private snapIcon: HTMLElement;
  private snapCenter: HTMLElement;
  private snapMid: HTMLElement;
  private prompt = '';
  private storing = false;

  constructor(private host: StatusHost) {
    this.instruction = h('div', { class: 'sb-instruction' });
    this.offsetTag = h('span', { class: 'sb-offset' }, 'Offset');
    this.entryText = h('span', { class: 'sb-entry-text' });
    this.dataEntry = h('div', { class: 'sb-entry' }, this.offsetTag, this.entryText, h('span', { class: 'sb-caret' }));
    this.mouse = h('div', { class: 'sb-mouse' });
    this.units = h('div', { class: 'sb-units' });
    const up = h('button', { class: 'sb-arrow up', title: 'Zoom Out', type: 'button' });
    up.addEventListener('click', () => this.host.zoomOut());
    const down = h('button', { class: 'sb-arrow down', title: 'Zoom In', type: 'button' });
    down.addEventListener('click', () => this.host.zoomIn());
    this.scale = h('button', { class: 'sb-scale', title: 'Set View Scale', type: 'button' }, '1.00000');
    this.scale.addEventListener('click', () => this.host.setScale());
    this.storeBtn = h('button', { class: 'sb-bm', title: 'Store a bookmark', type: 'button' }, 'S');
    this.storeBtn.addEventListener('click', () => {
      this.storing = !this.storing;
      this.storeBtn.classList.toggle('on', this.storing);
    });
    const marks = [1, 2, 3, 4, 5].map((n) => {
      const b = h('button', { class: 'sb-bm', title: `Bookmark ${n}`, type: 'button' }, String(n));
      b.addEventListener('click', () => {
        this.host.bookmark(n, this.storing);
        this.storing = false;
        this.storeBtn.classList.remove('on');
      });
      return b;
    });
    this.snapIcon = h('button', { class: 'sb-snap', title: 'Snap mode (Ctrl+M)', type: 'button' });
    this.snapIcon.addEventListener('click', () => this.host.cycleSnap());
    this.snapCenter = h('button', { class: 'sb-snap-small center', title: 'Snap to Center (Ctrl+Shift+C)', type: 'button' });
    this.snapCenter.addEventListener('click', () => this.host.toggleSnapCenter());
    this.snapMid = h('button', { class: 'sb-snap-small mid', title: 'Snap to Midpoint (Ctrl+Shift+M)', type: 'button' });
    this.snapMid.addEventListener('click', () => this.host.toggleSnapMidpoint());

    const row1 = h('div', { class: 'sb-row' }, this.instruction, this.units);
    const row2 = h(
      'div',
      { class: 'sb-row' },
      this.dataEntry,
      this.mouse,
      h('div', { class: 'sb-scalebox' }, up, this.scale, down),
      h('div', { class: 'sb-bookmarks' }, this.storeBtn, ...marks),
    );
    const snaps = h('div', { class: 'sb-snaps' }, this.snapIcon, h('div', { class: 'sb-snap-row' }, this.snapCenter, this.snapMid));
    this.el = h('div', { class: 'statusbar' }, h('div', { class: 'sb-main' }, row1, row2), snaps);
    this.setOffset(false);
    this.setEntry('');
  }

  setPrompt(text: string): void {
    this.prompt = text;
    this.instruction.textContent = text;
  }

  /** Temporarily show a menu or button description; null restores the prompt. */
  hint(text: string | null): void {
    this.instruction.textContent = text ?? this.prompt;
  }

  setEntry(text: string): void {
    this.entryText.textContent = text;
    this.mouse.style.visibility = text ? 'hidden' : 'visible';
  }

  setOffset(on: boolean): void {
    this.offsetTag.style.display = on ? '' : 'none';
  }

  setMouse(text: string): void {
    this.mouse.textContent = text;
  }

  setUnits(text: string): void {
    this.units.textContent = text;
  }

  setScale(viewScale: number): void {
    this.scale.textContent = formatScale(viewScale);
  }

  setSnap(mode: SnapMode, center: boolean, mid: boolean): void {
    this.snapIcon.className = `sb-snap ${mode}`;
    const show = mode === 'nearest';
    this.snapCenter.style.visibility = show ? 'visible' : 'hidden';
    this.snapMid.style.visibility = show ? 'visible' : 'hidden';
    this.snapCenter.classList.toggle('on', center);
    this.snapMid.classList.toggle('on', mid);
  }
}

/** Five decimals for normal scales, fewer digits for very large ones. */
export function formatScale(s: number): string {
  if (!Number.isFinite(s)) return '';
  if (s >= 100000) return s.toExponential(3);
  const digits = Math.max(0, 5 - Math.max(0, Math.floor(Math.log10(Math.abs(s) || 1))));
  return s.toFixed(digits);
}
