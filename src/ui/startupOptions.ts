/**
 * Options > Point, Line, Circle, Shapes, Text, Dimension and Spline: the
 * settings each toolbar tab starts with, kept in the browser (DeltaCad kept
 * them in DELTACAD.DAT). OK also applies them to the toolbar now.
 */
import { fmt } from '../tools/tool';
import { evaluateNumber } from './entry';
import { openResDialog, type ResDialog } from './resDialog';
import { DEFAULT_DIM, DEFAULT_TEXT, FONT_FACES, FONT_STYLES, type DimStartup, type TabProps, type TextProps, type Toolbar } from './toolbar';
import { DIM_PRECISIONS, LINE_TYPES, LINE_WEIGHTS, TEXT_HEIGHTS } from './toolbarData';

export interface Startup {
  tabs: Record<string, TabProps>;
  text: TextProps;
  dim: DimStartup;
  /** Point tab: permanent points and their weight. */
  permanent: boolean;
  pointWeight: number;
}

const STORE = 'edeltacad.startup';

export function defaultStartup(): Startup {
  return {
    tabs: {},
    text: { ...DEFAULT_TEXT },
    dim: { ...DEFAULT_DIM },
    permanent: false,
    pointWeight: 1,
  };
}

export function loadStartup(): Startup {
  const d = defaultStartup();
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (s) return { ...d, ...s, text: { ...d.text, ...s.text }, dim: { ...d.dim, ...s.dim }, tabs: { ...s.tabs } };
  } catch {
    // Unreadable or unavailable storage: start from the defaults.
  }
  return d;
}

export function saveStartup(s: Startup): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // Lasts for this session only.
  }
}

export function clearStartup(): void {
  try {
    localStorage.removeItem(STORE);
    localStorage.removeItem('edeltacad.grid');
    localStorage.removeItem('edeltacad.background');
  } catch {
    // Nothing stored.
  }
}

/** Put the startup settings on the toolbar. */
export function applyStartup(tb: Toolbar, s: Startup): void {
  for (const [tab, p] of Object.entries(s.tabs)) if (tb.props.has(tab)) tb.props.set(tab, { ...p });
  Object.assign(tb.text, s.text);
  tb.dim = { ...s.dim };
  tb.dimPrecision = s.dim.precision;
  tb.arrowsIn = s.dim.arrowsIn;
  tb.toggles.set('perm', s.permanent);
  tb.toggles.set('temp', !s.permanent);
  tb.pointWeight = s.pointWeight;
}

const fontControls = (d: ResDialog, font: string, style: string) => {
  const faces = FONT_FACES.includes(font) ? FONT_FACES : [...FONT_FACES, font];
  d.options(1205, faces, faces.indexOf(font));
  d.options(1208, FONT_STYLES, Math.max(0, FONT_STYLES.indexOf(style)));
  return faces;
};

/** Startup options dialog for one toolbar tab; resolves true when OK was pressed. */
export async function startupDialog(tab: string, s: Startup, tb: Toolbar): Promise<boolean> {
  const props = s.tabs[tab] ?? { ...tb.props.get(tab)! };
  let ok = false;
  const key = tab === 'Point' ? '2200' : tab === 'Text' ? '2300' : tab === 'Dimension' ? '2400' : '2100';
  let faces: string[] = FONT_FACES;
  await openResDialog(
    key,
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent = `${tab === 'Shapes' ? 'Shape' : tab} Startup Options`;
      d.color = props.color;
      if (d.has(2601)) d.hide(2601);
      if (key === '2100') {
        d.options(1306, LINE_TYPES, props.lineType);
        d.options(1307, LINE_WEIGHTS, props.lineWeight);
      } else if (key === '2200') {
        d.setChecked(s.permanent ? 1403 : 1404, true);
        d.options(1307, LINE_WEIGHTS, s.pointWeight);
      } else if (key === '2300') {
        const t = s.text;
        faces = fontControls(d, t.font, t.style);
        d.setText(1209, t.height);
        d.setText(1210, fmt(t.angle));
        d.setText(1211, fmt(t.charSpacing));
        d.setText(1212, fmt(t.lineSpacing));
        d.textFlags = t.flags;
        for (const id of [1201, 1202, 1203, 1204]) d.hide(id);
      } else {
        const m = s.dim;
        faces = fontControls(d, m.font, m.style);
        d.setText(1209, fmt(m.height));
        d.options(1708, DIM_PRECISIONS, m.precision);
        d.options(2401, DIM_PRECISIONS.slice(0, 5), Math.min(4, m.anglePrecision));
        d.setText(2402, m.diameterText.trim());
        d.setText(2403, m.radiusText.trim());
        d.group([2404, 2405]);
        d.group([2406, 2407]);
        d.setChecked(m.diameterBefore ? 2404 : 2405, true);
        d.setChecked(m.radiusBefore ? 2406 : 2407, true);
        d.setChecked(10010, m.leadingZero);
        // Arrows in or out, as on the Dimension tab.
        const io = d.el(1707);
        const sel = document.createElement('select');
        sel.className = 'res-combo';
        sel.style.cssText = io.style.cssText;
        for (const [i, label] of ['→ ←', '← →'].entries()) sel.append(new Option(label, String(i)));
        sel.selectedIndex = m.arrowsIn ? 0 : 1;
        sel.id = 'dim-arrows';
        io.replaceWith(sel);
        // Text orientation and justification are not stored per dimension here yet.
        for (const id of [905, 906, 1228]) d.hide(id);
      }
    },
    undefined,
    (d) => {
      try {
        if (key === '2100') s.tabs[tab] = { color: d.color, lineType: d.selected(1306), lineWeight: d.selected(1307) };
        else if (key === '2200') {
          s.permanent = d.checked(1403);
          s.pointWeight = d.selected(1307);
          s.tabs[tab] = { ...props, color: d.color };
        } else if (key === '2300') {
          const h = d.text(1209).trim();
          if (!(parseFloat(h) > 0)) throw new Error('height');
          s.text = {
            font: faces[d.selected(1205)] ?? 'Arial',
            style: FONT_STYLES[d.selected(1208)] ?? 'Regular',
            height: TEXT_HEIGHTS.includes(h) ? h : String(parseFloat(h)),
            flags: d.textFlags,
            angle: evaluateNumber(d.text(1210)),
            charSpacing: evaluateNumber(d.text(1211)),
            lineSpacing: evaluateNumber(d.text(1212)),
          };
          s.tabs[tab] = { ...props, color: d.color };
        } else {
          const height = evaluateNumber(d.text(1209));
          if (!(height > 0)) throw new Error('height');
          const sp = (t: string) => (t.trim() ? ` ${t.trim()}` : '');
          s.dim = {
            font: faces[d.selected(1205)] ?? 'Arial',
            style: FONT_STYLES[d.selected(1208)] ?? 'Regular',
            height,
            precision: d.selected(1708),
            anglePrecision: d.selected(2401),
            arrowsIn: (d.root.querySelector('#dim-arrows') as HTMLSelectElement).selectedIndex === 0,
            diameterText: sp(d.text(2402)),
            radiusText: sp(d.text(2403)),
            diameterBefore: d.checked(2404),
            radiusBefore: d.checked(2406),
            leadingZero: d.checked(10010),
          };
          s.tabs[tab] = { ...props, color: d.color };
        }
        ok = true;
      } catch {
        return true;
      }
    },
  );
  if (ok) {
    saveStartup(s);
    applyStartup(tb, s);
    tb.render();
  }
  return ok;
}
