/**
 * Dialogs laid out exactly as DeltaCad's own dialog resources: every control
 * at its original position and size (dialog units converted to pixels).
 */
import { PALETTE } from '../render/renderer';
import { DIALOGS } from './dialogData';
import { h } from './dom';

/** Pixels per dialog unit for 8 pt MS Sans Serif (average char 6 x 13 px). */
const DLU_X = 1.5;
const DLU_Y = 1.625;
const COMBO_HEIGHT = 12;

export const IDOK = 1;
export const IDCANCEL = 2;
/** The OwnerDraw colour button found in every Edit dialog. */
export const ID_COLOR = 1314;
/** OwnerDraw insertion point picker and justification buttons of the text dialogs. */
export const ID_INSERTION = 1213;
export const ID_JUSTIFY = 1228;

export interface ResDialog {
  readonly root: HTMLElement;
  /** The control with this id (the first one when several share it). */
  el<T extends HTMLElement = HTMLElement>(id: number): T;
  has(id: number): boolean;
  text(id: number): string;
  setText(id: number, s: string): void;
  /** Fill a combo box or list box. */
  options(id: number, items: string[], selected?: number): void;
  selected(id: number): number;
  checked(id: number): boolean;
  setChecked(id: number, on: boolean): void;
  /** The colour picked on the colour button (palette index). */
  color: number;
  /** Insertion point (control 1213) and justification (1228) as stored text flag bits. */
  textFlags: number;
  hide(id: number): void;
  /** Make these radio buttons one group (the resources do not say which go together). */
  group(ids: number[]): void;
  close(value: string): void;
}

function strip(s: string): string {
  return s.replace(/&(.)/g, '$1');
}

/**
 * Show resource dialog `key`. `setup` fills the controls; `onButton` runs for
 * buttons other than OK and Cancel (return true to keep the dialog open).
 * Resolves 'ok' or 'cancel', or the value passed to close().
 */
export function openResDialog(
  key: string,
  setup: (d: ResDialog) => void,
  onButton?: (id: number, d: ResDialog) => boolean | void,
  onOk?: (d: ResDialog) => boolean | void,
): Promise<string> {
  const spec = DIALOGS[key];
  if (!spec) throw new Error(`No dialog ${key}`);
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'modal-overlay' });
    const form = h('div', { class: 'res-dialog' });
    form.style.width = `${spec.w * DLU_X}px`;
    form.style.height = `${spec.h * DLU_Y}px`;
    const byId = new Map<number, HTMLElement[]>();
    let radioGroup = '';
    let groupN = 0;
    let prevKind = '';
    let colorIndex = 0;
    let colorSwatch: HTMLElement | null = null;
    let textFlags = 16;
    const flagViews: (() => void)[] = [];
    const put = (el: HTMLElement, x: number, y: number, w: number, hgt: number) => {
      el.style.left = `${x * DLU_X}px`;
      el.style.top = `${y * DLU_Y}px`;
      el.style.width = `${w * DLU_X}px`;
      el.style.height = `${hgt * DLU_Y}px`;
      form.append(el);
    };
    const finish = (value: string) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    const api: ResDialog = {
      root: form,
      el: <T extends HTMLElement>(id: number) => {
        const e = byId.get(id)?.[0];
        if (!e) throw new Error(`Dialog ${key} has no control ${id}`);
        return e as T;
      },
      has: (id) => byId.has(id),
      text(id) {
        const e = this.el(id);
        return e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement ? e.value : (e.textContent ?? '');
      },
      setText(id, s) {
        const e = this.el(id);
        if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) e.value = s;
        else e.textContent = s;
      },
      options(id, items, selected = 0) {
        const e = this.el<HTMLSelectElement>(id);
        e.replaceChildren(...items.map((t, i) => h('option', { value: String(i) }, t)));
        e.selectedIndex = Math.max(0, Math.min(items.length - 1, selected));
      },
      selected(id) {
        return this.el<HTMLSelectElement>(id).selectedIndex;
      },
      checked(id) {
        return this.el<HTMLInputElement>(id).checked;
      },
      setChecked(id, on) {
        this.el<HTMLInputElement>(id).checked = on;
      },
      get color() {
        return colorIndex;
      },
      set color(i: number) {
        colorIndex = i;
        if (colorSwatch) colorSwatch.style.background = PALETTE[i] ?? '#000';
      },
      get textFlags() {
        return textFlags;
      },
      set textFlags(f: number) {
        textFlags = f;
        flagViews.forEach((v) => v());
      },
      hide(id) {
        for (const e of byId.get(id) ?? []) (e.parentElement instanceof HTMLLabelElement ? e.parentElement : e).style.display = 'none';
      },
      group(ids) {
        const name = `${key}-g${groupN++}`;
        for (const id of ids) for (const e of byId.get(id) ?? []) if (e instanceof HTMLInputElement) e.name = name;
      },
      close: finish,
    };
    const register = (id: number, el: HTMLElement) => {
      if (id < 0) return;
      const list = byId.get(id) ?? [];
      list.push(el);
      byId.set(id, list);
    };
    for (const [kind, text, id, x, y, w, hgt] of spec.controls) {
      if (kind !== 'AutoRadio') radioGroup = '';
      let el: HTMLElement;
      switch (kind) {
        case 'Static':
          // Windows wraps static text; only boxes taller than one line can show it.
          el = h('div', { class: hgt >= 16 ? 'res-static res-wrap' : 'res-static' }, strip(text));
          break;
        case 'GroupBox':
          el = h('fieldset', { class: 'res-group' }, h('legend', {}, strip(text)));
          break;
        case 'Edit': {
          // Tall edit boxes are multi-line text.
          el = hgt > 20 ? h('textarea', { class: 'res-edit' }) : h('input', { class: 'res-edit', type: 'text' });
          break;
        }
        case 'ComboBox':
          el = h('select', { class: 'res-combo' });
          put(el, x, y, w, COMBO_HEIGHT);
          register(id, el);
          prevKind = kind;
          continue;
        case 'ListBox':
          el = h('select', { class: 'res-list', size: '6' });
          break;
        case 'DefPushButton':
        case 'PushButton': {
          el = h('button', { class: `res-btn${kind === 'DefPushButton' ? ' default' : ''}`, type: 'button' }, strip(text));
          el.addEventListener('click', () => {
            if (id === IDOK) {
              if (onOk?.(api) === true) return;
              finish('ok');
            } else if (id === IDCANCEL) finish('cancel');
            else if (!onButton?.(id, api)) {
              if (!onButton) return;
            }
          });
          break;
        }
        case 'AutoRadio': {
          if (prevKind !== 'AutoRadio' || !radioGroup) radioGroup = `${key}-r${groupN++}`;
          const input = h('input', { type: 'radio', name: radioGroup });
          el = h('label', { class: 'res-check' }, input, strip(text));
          register(id, input);
          put(el, x, y, w, hgt);
          prevKind = kind;
          continue;
        }
        case 'CheckBox':
        case 'AutoCheckBox': {
          const input = h('input', { type: 'checkbox' });
          el = h('label', { class: 'res-check' }, input, strip(text));
          register(id, input);
          put(el, x, y, w, hgt);
          prevKind = kind;
          continue;
        }
        case 'OwnerDraw':
          if (id === ID_COLOR) {
            colorSwatch = h('span', { class: 'res-swatch' });
            el = h('button', { class: 'res-color', type: 'button' }, colorSwatch, h('span', { class: 'tb-drop' }));
            el.addEventListener('click', () => {
              const pop = h('div', { class: 'color-list' });
              PALETTE.slice(0, 16).forEach((css, i) => {
                const sw = h('div', { class: `color-item${i === colorIndex ? ' sel' : ''}` });
                sw.style.background = css;
                sw.addEventListener('mousedown', (e) => {
                  e.preventDefault();
                  api.color = i;
                  pop.remove();
                });
                pop.append(sw);
              });
              const r = el.getBoundingClientRect();
              pop.style.left = `${r.left}px`;
              pop.style.top = `${r.bottom}px`;
              overlay.append(pop);
            });
          } else if (id === ID_INSERTION) {
            // Three columns (left, centre, right) by four rows (top, centre, baseline, bottom).
            el = h('div', { class: 'res-insertion' });
            const cells: HTMLElement[] = [];
            for (let v = 0; v < 4; v++)
              for (let c = 0; c < 3; c++) {
                const b = h('button', { type: 'button', class: 'res-ins-cell', title: `${['Top', 'Center', 'Baseline', 'Bottom'][v]} ${['left', 'center', 'right'][c]}` });
                b.style.left = `calc(${c} * (100% - 10px) / 2)`;
                b.style.top = `calc(${v} * (100% - 10px) / 3)`;
                b.addEventListener('click', () => (api.textFlags = (textFlags & ~0x1e) | (c * 2) | (v * 8)));
                cells.push(b);
                el.append(b);
              }
            el.append(h('div', { class: 'res-ins-sample' }, 'Xyz'));
            flagViews.push(() => cells.forEach((b, i) => b.classList.toggle('on', i === ((textFlags >> 3) & 3) * 3 + ((textFlags >> 1) & 3))));
          } else if (id === ID_JUSTIFY) {
            el = h('div', { class: 'res-justify' });
            const btns = ['Left', 'Center', 'Right', 'Both'].map((name, j) => {
              const b = h('button', { type: 'button', class: `res-just-btn j${j}`, title: `${name} justification` }, h('span'), h('span'), h('span'));
              b.addEventListener('click', () => (api.textFlags = (textFlags & ~0x60) | (j << 5)));
              el.append(b);
              return b;
            });
            flagViews.push(() => btns.forEach((b, j) => b.classList.toggle('on', j === ((textFlags >> 5) & 3))));
          } else el = h('div', { class: 'res-owner' });
          break;
        default:
          el = h('div', {}, strip(text));
      }
      register(id, el);
      put(el, x, y, w, hgt);
      prevKind = kind;
    }
    const dlg = h(
      'div',
      { class: 'dialog res' },
      h('div', { class: 'dlg-title' }, h('span', {}, spec.title), h('button', { class: 'cap-btn close', title: 'Close', type: 'button', onclick: () => finish('cancel') })),
      form,
    );
    overlay.append(dlg);
    document.body.append(overlay);
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        finish('cancel');
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement && !e.ctrlKey)) {
        if (e.target instanceof HTMLTextAreaElement) return;
        e.preventDefault();
        if (onOk?.(api) === true) return;
        finish('ok');
      }
    };
    document.addEventListener('keydown', onKey, true);
    flagViews.forEach((v) => v());
    setup(api);
    (form.querySelector('input, select, textarea') as HTMLElement | null)?.focus();
  });
}
