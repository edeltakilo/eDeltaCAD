/**
 * Windows-style menu bar: click or Alt+letter to open, hover to switch menus,
 * arrow keys to move, Enter to run, Esc to close.
 */
import { h, mnemonicLabel } from './dom';
import type { MenuNode } from './menuTypes';
import { isSeparator, isSubmenu, parseLabel, prettyKey } from './menuTypes';

export interface MenuHost {
  isEnabled(id: number): boolean;
  isChecked(id: number): boolean;
  run(id: number): void;
  /** Describe a menu item in the Instruction Line while it is highlighted. */
  hint(text: string | null): void;
}

interface OpenPopup {
  el: HTMLElement;
  rows: HTMLElement[];
  nodes: MenuNode[];
  active: number;
  child?: OpenPopup;
}

export class MenuBar {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  private left: HTMLElement;
  private right: HTMLElement;
  private tops: HTMLElement[] = [];
  private menus: MenuNode[] = [];
  private openIndex = -1;
  private popup: OpenPopup | null = null;
  /** Keyboard focus on the bar after Alt, with no menu open. */
  private focused = false;
  /** True while Alt is down and no other key has been pressed with it. */
  private altTap = false;

  constructor(private host: MenuHost) {
    this.left = h('div', { class: 'menubar-left' });
    this.bar = h('div', { class: 'menubar-items', role: 'menubar' });
    this.right = h('div', { class: 'menubar-right' });
    this.el = h('div', { class: 'menubar' }, this.left, this.bar, this.right);
    document.addEventListener('mousedown', (e) => {
      if (this.openIndex >= 0 && !this.el.contains(e.target as Node) && !this.inPopup(e.target as Node)) {
        this.close();
      }
    });
    window.addEventListener('blur', () => this.close());
  }

  /** Slots used by a maximized drawing window for its icon and buttons. */
  get leftSlot(): HTMLElement {
    return this.left;
  }

  get rightSlot(): HTMLElement {
    return this.right;
  }

  setMenus(menus: MenuNode[]): void {
    if (this.menus === menus) return;
    this.close();
    this.menus = menus;
    this.bar.textContent = '';
    this.tops = menus.map((m, i) => {
      const { text, index } = parseLabel((m as { label: string }).label);
      const el = h('div', { class: 'menubar-item', role: 'menuitem' }, mnemonicLabel(text, index));
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (this.openIndex === i) this.close();
        else this.open(i);
      });
      el.addEventListener('mouseenter', () => {
        if (this.openIndex >= 0 && this.openIndex !== i) this.open(i);
      });
      this.bar.append(el);
      return el;
    });
  }

  get isOpen(): boolean {
    return this.openIndex >= 0 || this.focused;
  }

  private inPopup(n: Node): boolean {
    for (let p = this.popup; p; p = p.child ?? null) if (p.el.contains(n)) return true;
    return false;
  }

  open(i: number, selectFirst = false): void {
    this.closePopups();
    this.focused = false;
    this.openIndex = i;
    this.tops.forEach((t, k) => t.classList.toggle('open', k === i));
    this.el.classList.add('show-mnemonics-maybe');
    const node = this.menus[i];
    if (!node || !isSubmenu(node)) return;
    const r = this.tops[i].getBoundingClientRect();
    this.popup = this.buildPopup(node.items, r.left, r.bottom);
    if (selectFirst) this.moveActive(this.popup, 1);
  }

  close(): void {
    this.closePopups();
    this.openIndex = -1;
    this.focused = false;
    this.tops.forEach((t) => t.classList.remove('open', 'hot'));
    this.el.classList.remove('mnemonics');
    this.host.hint(null);
  }

  private closePopups(): void {
    for (let p = this.popup; p; p = p.child ?? null) p.el.remove();
    this.popup = null;
  }

  private buildPopup(nodes: MenuNode[], x: number, y: number): OpenPopup {
    const el = h('div', { class: 'menu-popup', role: 'menu' });
    const popup: OpenPopup = { el, rows: [], nodes, active: -1 };
    nodes.forEach((n, idx) => {
      if (isSeparator(n)) {
        const sep = h('div', { class: 'menu-sep' });
        el.append(sep);
        popup.rows.push(sep);
        return;
      }
      const { text, index } = parseLabel(n.label);
      const sub = isSubmenu(n);
      const enabled = sub ? true : this.host.isEnabled(n.id);
      const checked = !sub && this.host.isChecked(n.id);
      const row = h(
        'div',
        { class: `menu-row${enabled ? '' : ' disabled'}`, role: 'menuitem' },
        h('span', { class: 'menu-check' }, checked ? '✓' : ''),
        h('span', { class: 'menu-label' }, mnemonicLabel(text, index)),
        h('span', { class: 'menu-key' }, n.key ? prettyKey(n.key) : ''),
        h('span', { class: 'menu-arrow' }, sub ? '▶' : ''),
      );
      row.addEventListener('mouseenter', () => this.setActive(popup, idx, true));
      row.addEventListener('mouseup', (e) => {
        e.preventDefault();
        this.activate(popup, idx);
      });
      row.addEventListener('mousedown', (e) => e.preventDefault());
      el.append(row);
      popup.rows.push(row);
    });
    document.body.append(el);
    // Keep the popup on screen.
    const r = el.getBoundingClientRect();
    const left = Math.max(0, Math.min(x, window.innerWidth - r.width - 2));
    const top = Math.max(0, Math.min(y, window.innerHeight - r.height - 2));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    return popup;
  }

  private setActive(p: OpenPopup, idx: number, openSub: boolean): void {
    if (p.child) {
      for (let c: OpenPopup | undefined = p.child; c; c = c.child) c.el.remove();
      p.child = undefined;
    }
    p.active = idx;
    p.rows.forEach((r, k) => r.classList.toggle('active', k === idx));
    const n = p.nodes[idx];
    if (!n || isSeparator(n)) {
      this.host.hint(null);
      return;
    }
    this.host.hint(parseLabel(n.label).text.replace(/\.\.\.$/, ''));
    if (isSubmenu(n) && openSub) {
      const r = p.rows[idx].getBoundingClientRect();
      p.child = this.buildPopup(n.items, r.right - 3, r.top - 3);
    }
  }

  private activate(p: OpenPopup, idx: number): void {
    const n = p.nodes[idx];
    if (!n || isSeparator(n)) return;
    if (isSubmenu(n)) {
      this.setActive(p, idx, true);
      if (p.child) this.moveActive(p.child, 1);
      return;
    }
    if (!this.host.isEnabled(n.id)) return;
    this.close();
    this.host.run(n.id);
  }

  private moveActive(p: OpenPopup, dir: number): void {
    const count = p.nodes.length;
    let i = p.active;
    for (let k = 0; k < count; k++) {
      i = (i + dir + count) % count;
      if (!isSeparator(p.nodes[i])) break;
    }
    this.setActive(p, i, false);
  }

  private deepest(): OpenPopup | null {
    let p = this.popup;
    while (p?.child) p = p.child;
    return p;
  }

  private parentOf(target: OpenPopup): OpenPopup | null {
    for (let p = this.popup; p; p = p.child ?? null) if (p.child === target) return p;
    return null;
  }

  /** Handle a key while the menu has focus. Returns true when consumed. */
  handleKey(e: KeyboardEvent): boolean {
    if (e.key === 'Alt') {
      if (e.type === 'keydown') {
        if (!e.repeat) this.altTap = true;
        return true;
      }
      if (!this.altTap) return true;
      this.altTap = false;
      if (this.isOpen) this.close();
      else if (this.tops.length) {
        this.focused = true;
        this.openIndex = -1;
        this.tops.forEach((t, k) => t.classList.toggle('hot', k === 0));
        this.el.classList.add('mnemonics');
      }
      return true;
    }
    if (e.type !== 'keydown') return false;
    this.altTap = false;
    if (e.altKey && !e.ctrlKey && e.key.length === 1) {
      const i = this.findMnemonic(this.menus, e.key);
      if (i >= 0) {
        this.el.classList.add('mnemonics');
        this.open(i, true);
        return true;
      }
      return false;
    }
    if (!this.isOpen) return false;
    const p = this.deepest();
    const hot = this.tops.findIndex((t) => t.classList.contains('hot'));
    switch (e.key) {
      case 'Escape':
        if (p && p !== this.popup) {
          const parent = this.parentOf(p);
          if (parent) this.setActive(parent, parent.active, false);
        } else this.close();
        return true;
      case 'ArrowDown':
        if (p) this.moveActive(p, 1);
        else if (hot >= 0) this.open(hot, true);
        return true;
      case 'ArrowUp':
        if (p) this.moveActive(p, -1);
        return true;
      case 'ArrowRight': {
        const n = p && p.active >= 0 ? p.nodes[p.active] : null;
        if (p && n && isSubmenu(n)) this.activate(p, p.active);
        else this.switchTop(1, hot);
        return true;
      }
      case 'ArrowLeft':
        if (p && p !== this.popup) {
          const parent = this.parentOf(p);
          if (parent) this.setActive(parent, parent.active, false);
        } else this.switchTop(-1, hot);
        return true;
      case 'Enter':
        if (p && p.active >= 0) this.activate(p, p.active);
        else if (hot >= 0) this.open(hot, true);
        return true;
      default:
        if (e.key.length === 1 && !e.ctrlKey) {
          if (p) {
            const i = this.findMnemonic(p.nodes, e.key);
            if (i >= 0) this.activate(p, i);
          } else {
            const i = this.findMnemonic(this.menus, e.key);
            if (i >= 0) this.open(i, true);
          }
          return true;
        }
        return true;
    }
  }

  private switchTop(dir: number, hot: number): void {
    const n = this.tops.length;
    if (!n) return;
    const cur = this.openIndex >= 0 ? this.openIndex : Math.max(hot, 0);
    const next = (cur + dir + n) % n;
    if (this.openIndex >= 0) this.open(next, true);
    else this.tops.forEach((t, k) => t.classList.toggle('hot', k === next));
  }

  private findMnemonic(nodes: MenuNode[], key: string): number {
    const k = key.toLowerCase();
    return nodes.findIndex((n) => !isSeparator(n) && parseLabel(n.label).mnemonic === k);
  }
}
