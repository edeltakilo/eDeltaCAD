import { describe, expect, it } from 'vitest';
import { MENUS, ACCELERATORS } from '../src/ui/menuData';
import { parseLabel, prettyKey, isSubmenu } from '../src/ui/menuTypes';
import { TOOLBAR_TABS } from '../src/ui/toolbarData';

describe('menus', () => {
  it('keeps the main menu bar as compiled into DeltaCad', () => {
    expect(MENUS.MAINMENUBAR.map((m) => ('label' in m ? parseLabel(m.label).text : '-'))).toEqual([
      'File', 'Edit', 'Draw', 'View', 'Options', 'Window', 'Help',
    ]);
    expect(MENUS.MINIMENUBAR.map((m) => ('label' in m ? m.label : '-'))).toEqual(['&File', '&Help']);
  });

  it('keeps the original labels word for word', () => {
    const draw = MENUS.MAINMENUBAR[2];
    expect(isSubmenu(draw)).toBe(true);
    const point = isSubmenu(draw) ? draw.items[0] : null;
    expect(point && isSubmenu(point) ? point.items.map((i) => ('label' in i ? i.label : '')) : []).toContain('&Equaly Spaced');
  });

  it('parses mnemonics and key names', () => {
    expect(parseLabel('Save &As...')).toEqual({ text: 'Save As...', mnemonic: 'a', index: 5 });
    expect(prettyKey('CTRL+SHIFT+Y')).toBe('Ctrl+Shift+Y');
    expect(prettyKey('CTRL+PageDown')).toBe('Ctrl+PgDn');
  });

  it('maps F3 to F11 to the toolbar tabs', () => {
    const f = new Map(ACCELERATORS.MAINMENUBAR);
    expect(f.get('F3')).toBe(8209);
    expect(f.get('F11')).toBe(8217);
  });
});

describe('toolbar', () => {
  it('has the eleven tabs in DeltaCad order', () => {
    expect(TOOLBAR_TABS.map((t) => t.name)).toEqual([
      'Select', 'Edit', 'View', 'Point', 'Line', 'Circle', 'Shapes', 'Text', 'Dimension', 'Spline', 'Macro',
    ]);
  });

  it('every button runs a command that exists in the menus', () => {
    const ids = new Set<number>();
    const walk = (nodes: typeof MENUS.MAINMENUBAR) => {
      for (const n of nodes) {
        if ('id' in n) ids.add(n.id);
        if ('items' in n) walk(n.items);
      }
    };
    walk(MENUS.MAINMENUBAR);
    for (const t of TOOLBAR_TABS) for (const b of t.buttons) expect(ids.has(b.id), `${t.name}: ${b.tip}`).toBe(true);
  });
});

describe('templates', () => {
  it('embeds every File > New template and each one opens', async () => {
    const { TEMPLATES } = await import('../src/ui/app');
    const { TEMPLATE_DATA } = await import('../src/ui/templateData');
    const { readDrawing } = await import('../src/format/reader');
    for (const name of TEMPLATES) {
      const b64 = TEMPLATE_DATA[name];
      expect(b64, name).toBeTruthy();
      const d = readDrawing(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      expect(d.version).toBeGreaterThanOrEqual(700);
    }
  });
});
