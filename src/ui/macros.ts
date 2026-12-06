/**
 * The Macro toolbar tab and Options > Macro: the macro list, Run Macro, Edit
 * Macro (the editor window), Create New Macro and Macro Help, plus the
 * message boxes and Begin Dialog dialogs a running macro shows.
 */
import { MACRO_HELP } from '../macro/helpData';
import { checkMacro, runMacro, type MacroError, type MacroUi } from '../macro/run';
import { BArr, toStr, type Rec } from '../macro/runtime';
import { DIALOGS, type DialogControl } from './dialogData';
import { messageBox, showDialog } from './dialogs';
import { h } from './dom';
import { openResDialog } from './resDialog';

// ------------------------------------------------------------------ the macro library

/** The sample macros DeltaCad installs. */
export const SAMPLE_MACROS = ['Airfoil', 'Barcode', 'Calendar', 'Dpermpnt', 'Findtext', 'Gears', 'Makegear', 'Objfindr', 'Parabola', 'Showprt', 'Spiral', 'Ungroup'];

const STORE = 'edeltacad.macros';

/** Macros the user has written or opened, by name (kept in the browser). */
function userMacros(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}');
  } catch {
    return {};
  }
}

export function saveMacro(name: string, src: string): void {
  const m = userMacros();
  m[name] = src;
  try {
    localStorage.setItem(STORE, JSON.stringify(m));
  } catch {
    void messageBox('The macro could not be saved: the browser storage is full.', 'DeltaCad', 'error');
  }
}

export function deleteMacro(name: string): void {
  const m = userMacros();
  delete m[name];
  localStorage.setItem(STORE, JSON.stringify(m));
}

/** Every macro on the list: the user's first, then the samples. */
export function macroNames(): string[] {
  const own = Object.keys(userMacros()).sort((a, b) => a.localeCompare(b));
  return [...own, ...SAMPLE_MACROS.filter((s) => !own.some((o) => o.toLowerCase() === s.toLowerCase()))];
}

export async function loadMacro(name: string): Promise<string> {
  const own = userMacros();
  const key = Object.keys(own).find((k) => k.toLowerCase() === name.toLowerCase());
  if (key !== undefined) return own[key];
  const res = await fetch(`macros/${encodeURIComponent(name)}.bas`);
  if (!res.ok) throw new Error(`Can't find the macro ${name}`);
  return new TextDecoder('windows-1252').decode(await res.arrayBuffer());
}

/** Ask for a .bas file from the computer and add it to the list. */
export async function openMacroFile(): Promise<{ name: string; src: string } | null> {
  const input = h('input', { type: 'file', accept: '.bas,.BAS,.txt', style: 'display:none' });
  document.body.append(input);
  const file = await new Promise<File | null>((resolve) => {
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    window.addEventListener('focus', () => setTimeout(() => resolve(input.files?.[0] ?? null), 500), { once: true });
    input.click();
  });
  input.remove();
  if (!file) return null;
  const src = new TextDecoder('windows-1252').decode(await file.arrayBuffer());
  const name = file.name.replace(/\.(bas|txt)$/i, '');
  saveMacro(name, src);
  return { name, src };
}

export function downloadMacro(name: string, src: string): void {
  const blob = new Blob([src.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${name}.bas` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Run Macro / Edit Macro: pick a macro from the list (or a file), then Run or Edit. */
export async function chooseMacro(action: 'Run' | 'Edit', selected?: string): Promise<string | null> {
  const list = h('select', { class: 'dlg-list', size: '12' });
  const fill = (sel?: string) => {
    list.replaceChildren(...macroNames().map((n) => h('option', { value: n }, n)));
    const i = sel ? macroNames().findIndex((n) => n.toLowerCase() === sel.toLowerCase()) : 0;
    list.selectedIndex = Math.max(0, i);
  };
  fill(selected);
  let picked: string | null = null;
  const openBtn = h('button', { class: 'dlg-btn', type: 'button' }, 'Open File...');
  const body = h('div', { class: 'dlg-form macro-choose' }, h('label', {}, `Select the macro to ${action.toLowerCase()}`), list, openBtn);
  let closeWith: ((v: string) => void) | null = null;
  openBtn.addEventListener('click', async () => {
    const f = await openMacroFile();
    if (f) {
      fill(f.name);
      list.focus();
    }
  });
  list.addEventListener('dblclick', () => closeWith?.('ok'));
  const r = await showDialog(`${action} Macro`, body, [
    { label: action, value: 'ok', default: true },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ], {
    width: 320,
    onOpen: () => {
      list.focus();
      const dlg = list.closest('.dialog') as HTMLElement;
      closeWith = (v) => (dlg.querySelector(v === 'ok' ? '.dlg-btn.default' : '.dlg-btn:not(.default)') as HTMLElement)?.click();
    },
  });
  if (r === 'ok') picked = list.value || null;
  return picked;
}

// ------------------------------------------------------------------ message boxes and input boxes

const MB_BUTTONS: [string, number][][] = [
  [['OK', 1]],
  [['OK', 1], ['Cancel', 2]],
  [['Abort', 3], ['Retry', 4], ['Ignore', 5]],
  [['Yes', 6], ['No', 7], ['Cancel', 2]],
  [['Yes', 6], ['No', 7]],
  [['Retry', 4], ['Cancel', 2]],
];

export async function macroMsgBox(prompt: string, buttons: number, title: string): Promise<number> {
  const set = MB_BUTTONS[buttons & 7] ?? MB_BUTTONS[0];
  const icon = (buttons & 0x70) >> 4;
  const def = Math.min(set.length - 1, (buttons >> 8) & 3);
  const iconCls = ['', 'error', 'question', 'warn', 'info'][icon] ?? '';
  const body = h('div', { class: 'msg-body' }, ...(iconCls ? [h('div', { class: `msg-icon ${iconCls}` })] : []), h('div', { class: 'msg-text' }, prompt));
  // Escape gives Cancel when there is one, otherwise the box can only close with its buttons (OK alone closes).
  const cancel = set.find(([, id]) => id === 2) ?? (set.length === 1 ? set[0] : undefined);
  const r = await showDialog(title, body, set.map(([label, id], i) => ({ label, value: String(id), default: i === def, cancel: cancel?.[1] === id })));
  const n = Number(r);
  return Number.isFinite(n) ? n : (cancel?.[1] ?? 1);
}

export async function macroInputBox(prompt: string, title: string, def: string): Promise<string | null> {
  const input = h('input', { class: 'dlg-input', type: 'text', value: def });
  const body = h('div', { class: 'dlg-form' }, h('label', { class: 'msg-text' }, prompt), input);
  const r = await showDialog(title, body, [
    { label: 'OK', value: 'ok', default: true },
    { label: 'Cancel', value: 'cancel', cancel: true },
  ], { width: 360, onOpen: () => setTimeout(() => input.select()) });
  return r === 'ok' ? input.value : null;
}

// ------------------------------------------------------------------ Begin Dialog dialogs

let dialogSeq = 0;

/**
 * Show a macro's Begin Dialog template, filled from the dialog record. Returns
 * -1 for OK, 0 for Cancel, or the number of the push button that closed it.
 */
export async function macroDialog(rec: Rec): Promise<number> {
  const t = rec.$type.dialog!;
  const a = t.args.map((v) => v);
  // Begin Dialog name [x, y,] width, height, title
  const [w, hgt, title] = a.length >= 5 ? [a[2], a[3], a[4]] : [a[0], a[1], a[2]];
  const controls: DialogControl[] = [];
  /** Control id -> how to fill and read it. */
  const fields: { id: number; kind: string; field: string; items?: string[]; group?: number[] }[] = [];
  const pushIds = new Map<number, number>();
  let pushN = 0;
  let group: { field: string; ids: number[] } | null = null;
  let id = 1000;
  const num = (v: unknown) => Number(v) || 0;
  for (const c of t.controls) {
    const [x, y, cw, ch] = c.args.slice(0, 4).map(num);
    const label = toStr(c.args[4] ?? '');
    const myId = ++id;
    if (c.kind !== 'optionbutton') group = null;
    switch (c.kind) {
      case 'text':
        controls.push(['Static', label, myId, x, y, cw, ch]);
        break;
      case 'textbox':
        controls.push(['Edit', '', myId, x, y, cw, ch]);
        if (c.field) fields.push({ id: myId, kind: 'text', field: c.field });
        break;
      case 'okbutton':
        controls.push(['DefPushButton', 'OK', 1, x, y, cw, ch]);
        break;
      case 'cancelbutton':
        controls.push(['PushButton', 'Cancel', 2, x, y, cw, ch]);
        break;
      case 'pushbutton':
        controls.push(['PushButton', label, myId, x, y, cw, ch]);
        pushIds.set(myId, ++pushN);
        break;
      case 'checkbox':
        controls.push(['CheckBox', label, myId, x, y, cw, ch]);
        if (c.field) fields.push({ id: myId, kind: 'check', field: c.field });
        break;
      case 'groupbox':
        controls.push(['GroupBox', label, myId, x, y, cw, ch]);
        break;
      case 'optiongroup':
        group = c.field ? { field: c.field, ids: [] } : null;
        if (group) fields.push({ id: myId, kind: 'option', field: group.field, group: group.ids });
        continue;
      case 'optionbutton':
        controls.push(['AutoRadio', label, myId, x, y, cw, ch]);
        group?.ids.push(myId);
        break;
      case 'listbox':
      case 'droplistbox':
      case 'combobox':
      case 'dropcombobox': {
        const arr = c.args[4];
        const items = arr instanceof BArr ? arr.data.map(toStr) : arr === undefined ? [] : [toStr(arr)];
        controls.push([c.kind === 'listbox' ? 'ListBox' : 'ComboBox', '', myId, x, y, cw, ch]);
        if (c.field) fields.push({ id: myId, kind: c.kind === 'combobox' || c.kind === 'dropcombobox' ? 'combo' : 'list', field: c.field, items });
        else fields.push({ id: myId, kind: 'items', field: '', items });
        break;
      }
      default:
        controls.push(['Static', '', myId, x, y, cw, ch]);
    }
  }
  const key = `macro-dialog-${++dialogSeq}`;
  DIALOGS[key] = { title: toStr(title ?? ''), w: num(w), h: num(hgt), controls };
  let result = 0;
  const read = (d: Parameters<Parameters<typeof openResDialog>[1]>[0]) => {
    for (const f of fields) {
      if (f.kind === 'text' || f.kind === 'combo') rec[f.field] = f.kind === 'combo' ? (d.el<HTMLSelectElement>(f.id).selectedOptions[0]?.textContent ?? '') : d.text(f.id);
      else if (f.kind === 'check') rec[f.field] = d.checked(f.id) ? 1 : 0;
      else if (f.kind === 'list') rec[f.field] = d.selected(f.id);
      else if (f.kind === 'option') rec[f.field] = Math.max(0, f.group!.findIndex((g) => d.checked(g)));
    }
  };
  try {
    const r = await openResDialog(
      key,
      (d) => {
        for (const f of fields) {
          const v = f.field ? rec[f.field] : undefined;
          if (f.kind === 'text') d.setText(f.id, toStr(v));
          else if (f.kind === 'check') d.setChecked(f.id, Number(v) !== 0);
          else if (f.kind === 'option') {
            const ids = f.group!;
            const name = `${key}-opt${f.id}`;
            ids.forEach((g) => (d.el<HTMLInputElement>(g).name = name));
            if (ids.length) d.setChecked(ids[Math.max(0, Math.min(ids.length - 1, Number(v) || 0))], true);
          } else {
            const items = f.items ?? [];
            const sel = f.kind === 'combo' ? Math.max(0, items.indexOf(toStr(v))) : Number(v) || 0;
            d.options(f.id, items, sel);
          }
        }
      },
      (bid, d) => {
        const n = pushIds.get(bid);
        if (n === undefined) return true;
        read(d);
        result = n;
        d.close('push');
        return true;
      },
      (d) => {
        read(d);
        result = -1;
      },
    );
    if (r === 'cancel') result = 0;
  } finally {
    delete DIALOGS[key];
  }
  return result;
}

// ------------------------------------------------------------------ running

/** The interface a running macro uses. `output` collects Print lines (shown in the editor). */
export function macroUi(output: (s: string) => void): MacroUi {
  return {
    msgbox: macroMsgBox,
    inputbox: macroInputBox,
    dialog: (rec) => macroDialog(rec),
    print: output,
    beep: () => {
      try {
        const ctx = new AudioContext();
        const o = ctx.createOscillator();
        o.frequency.value = 880;
        o.connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 0.15);
      } catch {
        // No sound available.
      }
    },
  };
}

export const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The bar shown while a macro runs, with its Stop button. Everything else is blocked. */
export function runningBar(name: string, stop: () => void): () => void {
  const btn = h('button', { class: 'dlg-btn', type: 'button' }, 'Stop');
  const bar = h('div', { class: 'macro-running' }, h('span', {}, `Running macro ${name}...`), btn);
  const shield = h('div', { class: 'macro-shield' });
  btn.addEventListener('click', stop);
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.modal-overlay')) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === 'Escape' || (e.key === 'Pause' && e.ctrlKey)) stop();
  };
  document.addEventListener('keydown', onKey, true);
  document.body.append(shield, bar);
  return () => {
    shield.remove();
    bar.remove();
    document.removeEventListener('keydown', onKey, true);
  };
}

export { checkMacro, runMacro, type MacroError };

// ------------------------------------------------------------------ the editor

const NEW_MACRO = 'Sub Main\r\n\r\nEnd Sub\r\n';

export interface EditorHost {
  run(name: string, src: string): Promise<MacroError | null>;
}

let editor: MacroEditor | null = null;

/** Edit Macro / Create New Macro: the macro editor window. */
export function openEditor(host: EditorHost, name: string | null, src: string | null): void {
  if (!editor || !editor.el.isConnected) editor = new MacroEditor(host);
  editor.load(name, src ?? NEW_MACRO);
  editor.show();
}

class MacroEditor {
  readonly el: HTMLElement;
  private text: HTMLTextAreaElement;
  private gutter: HTMLElement;
  private status: HTMLElement;
  private output: HTMLElement;
  private titleEl: HTMLElement;
  private name: string | null = null;
  private dirty = false;

  constructor(private host: EditorHost) {
    this.text = h('textarea', { class: 'macro-text', spellcheck: false, wrap: 'off' });
    this.gutter = h('div', { class: 'macro-gutter' });
    this.status = h('div', { class: 'macro-status' }, 'Ready');
    this.output = h('pre', { class: 'macro-output' });
    this.titleEl = h('span', {}, 'Macro Editor');
    const menu = h('div', { class: 'macro-menu' });
    const item = (label: string, key: string, fn: () => void) => {
      const b = h('button', { type: 'button', class: 'macro-menu-item', title: key }, label);
      b.addEventListener('click', fn);
      menu.append(b);
    };
    item('New', 'Ctrl+N', () => void this.guard(() => this.load(null, NEW_MACRO)));
    item('Open...', 'Ctrl+O', () => void this.guard(() => this.openDialog()));
    item('Open File...', '', () => void this.guard(() => this.openFile()));
    item('Save', 'Ctrl+S', () => void this.save(false));
    item('Save As...', '', () => void this.save(true));
    item('Save to File...', '', () => downloadMacro(this.name ?? 'Macro1', this.text.value));
    item('Check Syntax', '', () => this.check());
    item('Run', 'F5', () => void this.run());
    item('Help', 'F1', () => void macroHelp());
    item('Close', '', () => void this.guard(() => this.close()));
    const closeBtn = h('button', { class: 'cap-btn close', title: 'Close', type: 'button' });
    closeBtn.addEventListener('click', () => void this.guard(() => this.close()));
    const title = h('div', { class: 'dlg-title' }, this.titleEl, closeBtn);
    this.el = h(
      'div',
      { class: 'dialog macro-editor', role: 'dialog' },
      title,
      menu,
      h('div', { class: 'macro-body' }, this.gutter, this.text),
      this.output,
      this.status,
    );
    this.text.addEventListener('input', () => {
      this.dirty = true;
      this.updateGutter();
      this.updateTitle();
    });
    this.text.addEventListener('scroll', () => (this.gutter.scrollTop = this.text.scrollTop));
    this.text.addEventListener('keyup', () => this.showPos());
    this.text.addEventListener('click', () => this.showPos());
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab' && e.target === this.text) {
        e.preventDefault();
        document.execCommand('insertText', false, '  ');
      } else if (e.key === 'F5') {
        e.preventDefault();
        void this.run();
      } else if (e.key === 'F1') {
        e.preventDefault();
        void macroHelp(this.wordAtCursor());
      } else if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void this.save(false);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void this.guard(() => this.openDialog());
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void this.guard(() => this.load(null, NEW_MACRO));
      }
    });
    // Drag by the title bar.
    title.addEventListener('mousedown', (e) => {
      if (e.target !== title && e.target !== this.titleEl) return;
      const r = this.el.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const move = (ev: MouseEvent) => {
        this.el.style.left = `${Math.max(0, ev.clientX - sx)}px`;
        this.el.style.top = `${Math.max(0, ev.clientY - sy)}px`;
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  show(): void {
    if (!this.el.isConnected) document.body.append(this.el);
    this.text.focus();
  }

  close(): void {
    this.el.remove();
  }

  load(name: string | null, src: string): void {
    this.name = name;
    this.text.value = src.replace(/\r\n/g, '\n');
    this.dirty = false;
    this.output.textContent = '';
    this.output.style.display = 'none';
    this.updateGutter();
    this.updateTitle();
    this.setStatus('Ready');
    this.text.setSelectionRange(0, 0);
    this.text.scrollTop = 0;
  }

  private updateTitle(): void {
    this.titleEl.textContent = `Macro Editor - ${this.name ?? 'Untitled'}${this.dirty ? ' *' : ''}`;
  }

  private updateGutter(): void {
    const n = this.text.value.split('\n').length;
    if (this.gutter.childElementCount === n) return;
    this.gutter.replaceChildren(...Array.from({ length: n }, (_, i) => h('div', {}, String(i + 1))));
  }

  private setStatus(s: string, error = false): void {
    this.status.textContent = s;
    this.status.classList.toggle('error', error);
  }

  private showPos(): void {
    const before = this.text.value.slice(0, this.text.selectionStart);
    const line = before.split('\n').length;
    const col = before.length - before.lastIndexOf('\n');
    if (!this.status.classList.contains('error')) this.setStatus(`Line ${line}, Col ${col}`);
  }

  private wordAtCursor(): string | undefined {
    const v = this.text.value;
    let a = this.text.selectionStart;
    let b = a;
    while (a > 0 && /\w/.test(v[a - 1])) a--;
    while (b < v.length && /\w/.test(v[b])) b++;
    return v.slice(a, b) || undefined;
  }

  /** Select a line and say what is wrong with it. */
  private showError(err: MacroError): void {
    this.setStatus(err.line ? `Line ${err.line}: ${err.message}` : err.message, true);
    if (err.line > 0) {
      const lines = this.text.value.split('\n');
      const start = lines.slice(0, err.line - 1).reduce((s, l) => s + l.length + 1, 0);
      this.text.focus();
      this.text.setSelectionRange(start, start + (lines[err.line - 1]?.length ?? 0));
      const lh = parseFloat(getComputedStyle(this.text).lineHeight) || 16;
      this.text.scrollTop = Math.max(0, (err.line - 5) * lh);
    }
  }

  private check(): void {
    const err = checkMacro(this.text.value);
    if (err) this.showError(err);
    else this.setStatus('No errors found');
  }

  private async run(): Promise<void> {
    this.output.textContent = '';
    this.output.style.display = 'none';
    const err = checkMacro(this.text.value);
    if (err) return this.showError(err);
    this.setStatus('Running...');
    this.el.style.visibility = 'hidden';
    try {
      const r = await this.host.run(this.name ?? 'Untitled', this.text.value.replace(/\n/g, '\r\n'));
      if (r) this.showError(r);
      else this.setStatus('Macro finished');
    } finally {
      this.el.style.visibility = '';
    }
  }

  /** Print output from a running macro. */
  print(s: string): void {
    this.output.style.display = '';
    this.output.textContent += s + '\n';
    this.output.scrollTop = this.output.scrollHeight;
  }

  private async guard(then: () => void | Promise<void>): Promise<void> {
    if (this.dirty) {
      const r = await showDialog('Macro Editor', h('div', { class: 'msg-body' }, h('div', { class: 'msg-icon warn' }), h('div', { class: 'msg-text' }, `Save changes to ${this.name ?? 'Untitled'}?`)), [
        { label: 'Yes', value: 'yes', default: true },
        { label: 'No', value: 'no' },
        { label: 'Cancel', value: 'cancel', cancel: true },
      ]);
      if (r === 'cancel') return;
      if (r === 'yes' && !(await this.save(false))) return;
    }
    await then();
  }

  private async openDialog(): Promise<void> {
    const name = await chooseMacro('Edit', this.name ?? undefined);
    if (!name) return;
    this.load(name, await loadMacro(name));
  }

  private async openFile(): Promise<void> {
    const f = await openMacroFile();
    if (f) this.load(f.name, f.src);
  }

  private async save(as: boolean): Promise<boolean> {
    let name = this.name;
    if (as || !name || (SAMPLE_MACROS.includes(name) && !(name in userMacros()))) {
      const input = h('input', { class: 'dlg-input', type: 'text', value: name ?? 'Macro1' });
      const r = await showDialog('Save Macro As', h('div', { class: 'dlg-form' }, h('label', {}, 'Macro name'), input), [
        { label: 'Save', value: 'ok', default: true },
        { label: 'Cancel', value: 'cancel', cancel: true },
      ], { onOpen: () => setTimeout(() => input.select()) });
      if (r !== 'ok' || !input.value.trim()) return false;
      name = input.value.trim().replace(/\.bas$/i, '');
    }
    saveMacro(name, this.text.value.replace(/\n/g, '\r\n'));
    this.name = name;
    this.dirty = false;
    this.updateTitle();
    this.setStatus(`Saved ${name}`);
    window.dispatchEvent(new CustomEvent('macros-changed'));
    return true;
  }
}

/** Print output goes to the editor when it is open. */
export function editorPrint(s: string): void {
  if (editor?.el.isConnected) editor.print(s);
  else console.log(s);
}

// ------------------------------------------------------------------ help

/** Macro Help: DeltaCad's macro functions by type, with each function's description. */
export async function macroHelp(topic?: string): Promise<void> {
  const list = h('div', { class: 'macro-help-list' });
  const page = h('div', { class: 'macro-help-page' });
  const search = h('input', { class: 'dlg-input', type: 'search', placeholder: 'Find a function' });
  const show = (name: string | null) => {
    list.querySelectorAll('.sel').forEach((e) => e.classList.remove('sel'));
    if (!name) {
      page.replaceChildren(h('pre', {}, MACRO_HELP.intro.replace(/\n{2,}/g, '\n\n')));
      return;
    }
    list.querySelector(`[data-name="${name}"]`)?.classList.add('sel');
    const text = MACRO_HELP.topics[name] ?? '';
    const [desc0, example = ''] = text.split(/\nExample:\n/);
    const desc = desc0.replace(new RegExp(`^\\s*${name}\\s*\\n`), '');
    const parts = [h('h3', {}, name), h('pre', { class: 'macro-help-desc' }, desc.replace(/\n{2,}/g, '\n\n').trim())];
    if (example) {
      const [code, related = ''] = example.split(/\nRelated Topics:/);
      parts.push(h('div', { class: 'macro-help-ex' }, 'Example:'), h('pre', { class: 'macro-help-code' }, code.replace(/\n\n/g, '\n').trim()));
      if (related) {
        const rel = h('div', { class: 'macro-help-rel' }, 'Related Topics: ');
        related.split(',').map((s) => s.trim()).filter(Boolean).forEach((r, i) => {
          if (i) rel.append(', ');
          const a = h('a', { href: '#' }, r);
          a.addEventListener('click', (e) => {
            e.preventDefault();
            if (MACRO_HELP.topics[r]) show(r);
          });
          rel.append(a);
        });
        parts.push(rel);
      }
    }
    page.replaceChildren(...parts);
    page.scrollTop = 0;
  };
  const fill = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren();
    const intro = h('div', { class: 'macro-help-item group' }, 'Macro Language');
    intro.addEventListener('click', () => show(null));
    list.append(intro);
    for (const g of MACRO_HELP.groups) {
      const items = g.items.filter((n) => !q || n.toLowerCase().includes(q));
      if (!items.length) continue;
      list.append(h('div', { class: 'macro-help-item group' }, g.title));
      for (const n of items) {
        const el = h('div', { class: 'macro-help-item', 'data-name': n }, n);
        el.addEventListener('click', () => show(n));
        list.append(el);
      }
    }
  };
  search.addEventListener('input', fill);
  fill();
  const match = topic ? Object.keys(MACRO_HELP.topics).find((k) => k.toLowerCase() === topic.toLowerCase()) : undefined;
  show(match ?? null);
  const body = h('div', { class: 'macro-help' }, h('div', { class: 'macro-help-side' }, search, list), page);
  await showDialog('DeltaCad Macro Help', body, [{ label: 'Close', value: 'close', default: true, cancel: true }], { width: 760 });
}
