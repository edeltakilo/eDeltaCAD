/**
 * The two-row tabbed toolbar: a caption, the active tab's buttons and
 * controls on row 1; the tab strip and current layer on row 2.
 */
import { macroNames } from './macros';
import { PALETTE } from '../render/renderer';
import { h } from './dom';
import type { ToolbarControl, ToolbarTab } from './toolbarData';
import {
  DIM_PRECISIONS,
  FILL_TYPES,
  LINE_TYPES,
  LINE_WEIGHTS,
  TEXT_HEIGHTS,
  TOOLBAR_TABS,
} from './toolbarData';

export const COLOR_NAMES = [
  'Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Dark Red', 'Grey',
  'Light Grey', 'Cyan', 'Dark Green', 'Olive', 'Navy', 'Purple', 'Teal', 'White',
];

/** Properties a drawing tab applies to new objects. */
export interface TabProps {
  color: number;
  lineType: number;
  lineWeight: number;
}

export interface TextProps {
  font: string;
  style: string;
  height: string;
  /** Insertion point and justification bits (16: left end of the baseline). */
  flags: number;
  angle: number;
  charSpacing: number;
  lineSpacing: number;
}

export interface DimStartup {
  font: string;
  style: string;
  height: number;
  precision: number;
  anglePrecision: number;
  arrowsIn: boolean;
  diameterText: string;
  radiusText: string;
  diameterBefore: boolean;
  radiusBefore: boolean;
  leadingZero: boolean;
}

export const DEFAULT_DIM: DimStartup = {
  font: 'Arial',
  style: 'Regular',
  height: 10,
  precision: 2,
  anglePrecision: 2,
  arrowsIn: true,
  diameterText: ' DIA',
  radiusText: ' R',
  diameterBefore: false,
  radiusBefore: false,
  leadingZero: true,
};

export const FONT_FACES = ['Arial', 'Times New Roman', 'Courier New', 'Verdana', 'Tahoma'];
export const FONT_STYLES = ['Regular', 'Italic', 'Bold', 'Bold Italic'];
export const DEFAULT_TEXT: TextProps = { font: 'Arial', style: 'Regular', height: '12', flags: 16, angle: 0, charSpacing: 0, lineSpacing: 0 };

export interface ToolbarHost {
  runButton(tab: ToolbarTab, id: number): void;
  runControl(id: string): void;
  tabChanged(tab: ToolbarTab, previous: ToolbarTab): void;
  hint(text: string | null): void;
  /** Called when a property drop-down changes. */
  propsChanged(tab: ToolbarTab): void;
}

export class Toolbar {
  readonly el: HTMLElement;
  private row1: HTMLElement;
  private tabsRow: HTMLElement;
  private layerLabel: HTMLElement;
  private tabEls: HTMLElement[] = [];
  private buttonEls: HTMLElement[] = [];
  tab: ToolbarTab = TOOLBAR_TABS[4];
  /** Index of the pressed button on each tab. */
  private activeButton = new Map<string, number>();
  readonly props = new Map<string, TabProps>();
  readonly toggles = new Map<string, boolean>([['temp', true]]);
  text: TextProps = { ...DEFAULT_TEXT };
  /** Dimension font, height and text options (Options > Dimension). */
  dim: DimStartup = { ...DEFAULT_DIM };
  dimPrecision = 2;
  arrowsIn = true;
  pointWeight = 1;
  layers: string[] = ['default'];
  /** The Macro tab's list of macros, and the one picked. */
  macros: string[] = macroNames();
  macro = 0;
  currentLayer = 0;

  constructor(private host: ToolbarHost) {
    for (const t of TOOLBAR_TABS) {
      this.props.set(t.name, { color: t.name === 'Point' ? 1 : 0, lineType: 0, lineWeight: 1 });
    }
    this.row1 = h('div', { class: 'toolbar-row1' });
    this.tabsRow = h('div', { class: 'toolbar-tabs' });
    this.layerLabel = h('div', { class: 'toolbar-layer' });
    this.el = h('div', { class: 'toolbar' }, this.row1, h('div', { class: 'toolbar-row2' }, this.tabsRow, this.layerLabel));
    TOOLBAR_TABS.forEach((t) => {
      const el = h('div', { class: 'toolbar-tab', title: t.key ? `${t.name} (${t.key})` : t.name }, t.name);
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.selectTab(t.name);
      });
      this.tabsRow.append(el);
      this.tabEls.push(el);
    });
    this.render();
  }

  selectTab(name: string): void {
    const t = TOOLBAR_TABS.find((x) => x.name === name);
    if (!t) return;
    const prev = this.tab;
    this.tab = t;
    this.render();
    this.host.tabChanged(t, prev);
  }

  get activeIndex(): number {
    return this.activeButton.get(this.tab.name) ?? 0;
  }

  setActiveButton(index: number): void {
    this.activeButton.set(this.tab.name, index);
    this.buttonEls.forEach((b, i) => b.classList.toggle('pressed', i === index));
  }

  /** Switch to the tab holding command `id` and press its button. Returns the tab or null. */
  showCommand(id: number): ToolbarTab | null {
    for (const t of TOOLBAR_TABS) {
      const i = t.buttons.findIndex((b) => b.id === id);
      if (i >= 0) {
        if (t !== this.tab) this.selectTab(t.name);
        this.setActiveButton(i);
        return t;
      }
    }
    return null;
  }

  setLayers(names: string[], current: number): void {
    this.layers = names.length ? names : ['default'];
    this.currentLayer = Math.min(Math.max(current, 0), this.layers.length - 1);
    this.layerLabel.textContent = `Layer: ${this.layers[this.currentLayer]}`;
    if (this.tab.name === 'View') this.render();
  }

  /** Show a macro as the picked one on the Macro tab's list. */
  selectMacro(name: string): void {
    this.macros = macroNames();
    const i = this.macros.findIndex((m) => m.toLowerCase() === name.toLowerCase());
    if (i >= 0) this.macro = i;
    if (this.tab.name === 'Macro') this.render();
  }

  render(): void {
    const t = this.tab;
    this.tabEls.forEach((el, i) => el.classList.toggle('active', TOOLBAR_TABS[i] === t));
    this.layerLabel.textContent = `Layer: ${this.layers[this.currentLayer] ?? 'default'}`;
    this.row1.textContent = '';
    this.row1.append(h('div', { class: 'toolbar-caption' }, t.name));
    const buttons = h('div', { class: 'toolbar-buttons' });
    this.buttonEls = t.buttons.map((b, i) => {
      const icon = h('span', { class: 'tb-icon' });
      icon.style.backgroundImage = `url(icons/${t.icons}.png)`;
      icon.style.backgroundPosition = `-${i * 20}px 0`;
      const el = h('button', { class: 'tb-btn', title: b.tip, type: 'button' }, icon);
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', () => this.host.runButton(t, b.id));
      el.addEventListener('mouseenter', () => this.host.hint(b.tip));
      el.addEventListener('mouseleave', () => this.host.hint(null));
      buttons.append(el);
      return el;
    });
    this.row1.append(buttons);
    this.setActiveButton(this.activeIndex);
    const controls = h('div', { class: 'toolbar-controls' });
    for (const c of t.controls) controls.append(this.control(c));
    this.row1.append(controls);
  }

  private get tabProps(): TabProps {
    return this.props.get(this.tab.name)!;
  }

  private changed(): void {
    this.host.propsChanged(this.tab);
  }

  private select(options: string[], value: number, onChange: (i: number) => void, cls = ''): HTMLSelectElement {
    const s = h('select', { class: `tb-select ${cls}` });
    options.forEach((o, i) => s.append(h('option', { value: i }, o)));
    s.selectedIndex = Math.max(0, Math.min(value, options.length - 1));
    s.addEventListener('change', () => {
      onChange(s.selectedIndex);
      s.blur();
    });
    return s;
  }

  private control(c: ToolbarControl): HTMLElement {
    switch (c.kind) {
      case 'color':
        return this.colorPicker();
      case 'lineType': {
        const opts = c.fills ? [...LINE_TYPES, ...FILL_TYPES] : LINE_TYPES;
        const p = this.tabProps;
        const value = p.lineType >= 10 ? opts.length - 1 : p.lineType;
        return this.select(opts, value, (i) => {
          p.lineType = c.fills && i === opts.length - 1 ? 10 : i;
          this.changed();
        }, 'tb-linetype');
      }
      case 'lineWeight': {
        const p = this.tabProps;
        return this.select(LINE_WEIGHTS, p.lineWeight, (i) => {
          p.lineWeight = i;
          this.changed();
        });
      }
      case 'pointWeight':
        return this.select(LINE_WEIGHTS, this.pointWeight, (i) => {
          this.pointWeight = i;
        });
      case 'toggle': {
        const el = h('button', { class: 'tb-push', type: 'button' }, c.label);
        const sync = () => el.classList.toggle('on', !!this.toggles.get(c.id));
        sync();
        el.addEventListener('click', () => {
          const on = !this.toggles.get(c.id);
          this.toggles.set(c.id, on);
          // Perm and Temp are exclusive.
          if (c.id === 'perm' && on) this.toggles.set('temp', false);
          if (c.id === 'temp' && on) this.toggles.set('perm', false);
          this.render();
        });
        return el;
      }
      case 'button': {
        const el = h('button', { class: 'tb-push', type: 'button' }, c.label);
        // DeltaCad turns More red while a non-standard angle or spacing is set.
        if (c.id === 'textMore' && (this.text.angle !== 0 || this.text.charSpacing !== 0 || this.text.lineSpacing !== 0)) el.style.color = '#f00';
        el.addEventListener('click', () => this.host.runControl(c.id));
        return el;
      }
      case 'macroList':
        this.macros = macroNames();
        return this.select(this.macros, this.macro, (i) => (this.macro = i), 'tb-macros');
      case 'layer':
        return this.select(this.layers, this.currentLayer, (i) => {
          this.setLayers(this.layers, i);
          this.host.runControl('layerChanged');
        }, 'tb-wide');
      case 'font':
        return this.select(FONT_FACES, Math.max(0, FONT_FACES.indexOf(this.text.font)), (i) => {
          this.text.font = FONT_FACES[i];
          this.render();
        }, 'tb-font');
      case 'fontStyle':
        return this.select(FONT_STYLES, Math.max(0, FONT_STYLES.indexOf(this.text.style)), (i) => {
          this.text.style = FONT_STYLES[i];
          this.render();
        });
      case 'textHeight':
        return this.select(TEXT_HEIGHTS, TEXT_HEIGHTS.indexOf(this.text.height), (i) => {
          this.text.height = TEXT_HEIGHTS[i];
          this.render();
        });
      case 'precision':
        return this.select(DIM_PRECISIONS, this.dimPrecision, (i) => {
          this.dimPrecision = i;
        });
      case 'arrowDirection':
        return this.select(['→ ←', '← →'], this.arrowsIn ? 0 : 1, (i) => {
          this.arrowsIn = i === 0;
        });
      case 'sample': {
        const s = h('div', { class: 'tb-sample' }, 'Sample');
        s.style.fontFamily = `"${this.text.font}", Arial, sans-serif`;
        s.style.fontWeight = this.text.style.includes('Bold') ? 'bold' : 'normal';
        s.style.fontStyle = this.text.style.includes('Italic') ? 'italic' : 'normal';
        s.style.color = PALETTE[this.tabProps.color];
        return s;
      }
    }
  }

  private colorPicker(): HTMLElement {
    const p = this.tabProps;
    const swatch = h('span', { class: 'tb-swatch' });
    swatch.style.background = PALETTE[p.color];
    const wrap = h('div', { class: 'tb-color', title: 'Colour' }, swatch, h('span', { class: 'tb-drop' }));
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const r = wrap.getBoundingClientRect();
      const list = h('div', { class: 'color-list' });
      PALETTE.forEach((css, i) => {
        const sw = h('div', { class: `color-item${i === p.color ? ' sel' : ''}`, title: COLOR_NAMES[i] });
        sw.style.background = css;
        sw.addEventListener('mousedown', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          p.color = i;
          list.remove();
          this.render();
          this.changed();
        });
        list.append(sw);
      });
      list.style.left = `${r.left}px`;
      list.style.top = `${r.bottom}px`;
      document.body.append(list);
      const dismiss = (ev: MouseEvent) => {
        if (!list.contains(ev.target as Node)) {
          list.remove();
          document.removeEventListener('mousedown', dismiss, true);
        }
      };
      setTimeout(() => document.addEventListener('mousedown', dismiss, true));
    });
    return wrap;
  }
}
