/**
 * Classic modal dialogs.
 */
import { h } from './dom';

export interface DialogButton {
  label: string;
  value: string;
  default?: boolean;
  cancel?: boolean;
}

/** Show a modal dialog. Resolves with the pressed button's value. */
export function showDialog(
  title: string,
  body: HTMLElement,
  buttons: DialogButton[],
  opts: { onOpen?: () => void; width?: number } = {},
): Promise<string> {
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'modal-overlay' });
    const close = (value: string) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    const btnRow = h('div', { class: 'dlg-buttons' });
    for (const b of buttons) {
      const el = h('button', { class: `dlg-btn${b.default ? ' default' : ''}`, type: 'button' }, b.label);
      el.addEventListener('click', () => close(b.value));
      btnRow.append(el);
    }
    const closeBtn = h('button', { class: 'cap-btn close', title: 'Close', type: 'button' });
    const cancel = buttons.find((b) => b.cancel)?.value ?? 'cancel';
    closeBtn.addEventListener('click', () => close(cancel));
    const dlg = h(
      'div',
      { class: 'dialog', role: 'dialog' },
      h('div', { class: 'dlg-title' }, h('span', {}, title), closeBtn),
      h('div', { class: 'dlg-body' }, body, btnRow),
    );
    if (opts.width) dlg.style.width = `${opts.width}px`;
    overlay.append(dlg);
    document.body.append(overlay);
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        close(cancel);
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) {
        const def = buttons.find((b) => b.default);
        if (def) {
          e.preventDefault();
          close(def.value);
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    // Drag by the title bar.
    const titleBar = dlg.querySelector('.dlg-title') as HTMLElement;
    titleBar.addEventListener('mousedown', (e) => {
      if (e.target !== titleBar && !(e.target as HTMLElement).matches('.dlg-title > span')) return;
      const r = dlg.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      dlg.style.position = 'absolute';
      const move = (ev: MouseEvent) => {
        dlg.style.left = `${ev.clientX - sx}px`;
        dlg.style.top = `${ev.clientY - sy}px`;
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    opts.onOpen?.();
    (dlg.querySelector('input, select, .dlg-btn.default') as HTMLElement | null)?.focus();
  });
}

export function messageBox(text: string, title = 'DeltaCad', icon: 'info' | 'warn' | 'error' = 'info'): Promise<string> {
  const body = h('div', { class: 'msg-body' }, h('div', { class: `msg-icon ${icon}` }), h('div', { class: 'msg-text' }, text));
  return showDialog(title, body, [{ label: 'OK', value: 'ok', default: true, cancel: true }]);
}

export async function confirmBox(text: string, title = 'DeltaCad'): Promise<'yes' | 'no' | 'cancel'> {
  const body = h('div', { class: 'msg-body' }, h('div', { class: 'msg-icon warn' }), h('div', { class: 'msg-text' }, text));
  const r = await showDialog(title, body, [
    { label: 'Yes', value: 'yes', default: true },
    { label: 'No', value: 'no' },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ]);
  return r as 'yes' | 'no' | 'cancel';
}

export async function promptNumber(title: string, label: string, value: number): Promise<number | null> {
  const input = h('input', { class: 'dlg-input', type: 'text', value: String(value) });
  const body = h('div', { class: 'dlg-form' }, h('label', {}, label), input);
  const r = await showDialog(title, body, [
    { label: 'OK', value: 'ok', default: true },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ], { onOpen: () => setTimeout(() => input.select()) });
  if (r !== 'ok') return null;
  const n = parseFloat(input.value);
  return Number.isFinite(n) ? n : null;
}

export async function promptText(title: string, label: string, value: string): Promise<string | null> {
  const input = h('input', { class: 'dlg-input', type: 'text', value });
  const body = h('div', { class: 'dlg-form' }, h('label', {}, label), input);
  const r = await showDialog(title, body, [
    { label: 'OK', value: 'ok', default: true },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ], { onOpen: () => setTimeout(() => input.select()) });
  return r === 'ok' ? input.value.trim() || null : null;
}

/** File > New: pick a template drawing from the New folder. */
export async function chooseTemplate(templates: string[]): Promise<string | null> {
  const list = h('select', { class: 'dlg-list', size: 10 });
  templates.forEach((t, i) => list.append(h('option', { value: t, selected: i === 0 }, t)));
  const name = h('input', { class: 'dlg-input', type: 'text', value: templates[0] ?? '' });
  list.addEventListener('change', () => (name.value = list.value));
  let picked = false;
  list.addEventListener('dblclick', () => {
    picked = true;
    (list.closest('.dialog')?.querySelector('.dlg-btn.default') as HTMLElement | null)?.click();
  });
  const body = h(
    'div',
    { class: 'dlg-form' },
    h('label', {}, 'File name:'),
    name,
    h('label', {}, 'Templates in the New folder:'),
    list,
  );
  const r = await showDialog('New', body, [
    { label: 'OK', value: 'ok', default: true },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ], { width: 320 });
  if (r !== 'ok' && !picked) return null;
  const v = name.value.trim();
  return templates.find((t) => t.toLowerCase() === v.toLowerCase()) ?? list.value ?? null;
}

export function aboutBox(version: string): Promise<string> {
  const body = h(
    'div',
    { class: 'about' },
    h('div', { class: 'about-title' }, 'eDeltaCAD'),
    h('div', {}, `Version ${version}`),
    h('div', {}, 'An open source clone of DeltaCad, the 2D CAD program by Midnight Software.'),
    h('div', {}, 'Opens, edits, saves and creates DeltaCad .DC drawings.'),
    h('div', {}, 'Released under the GNU GPL v3 or later.'),
  );
  return showDialog('About DeltaCad', body, [{ label: 'OK', value: 'ok', default: true, cancel: true }], { width: 360 });
}
