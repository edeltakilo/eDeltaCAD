/**
 * The Text tab's Xyz (insertion point and justification), More (angle and
 * spacing) and Reset buttons.
 */
import { measureTextWidth } from '../render/renderer';
import { fmt } from '../tools/tool';
import { DIALOGS } from './dialogData';
import { evaluateNumber } from './entry';
import { openResDialog } from './resDialog';
import { DEFAULT_TEXT, type TextProps } from './toolbar';

// DeltaCad shows the insertion point picker and justification buttons on their own;
// this little dialog uses the same two controls as the Edit Text dialog.
DIALOGS.textInsertion = {
  title: 'Insertion Point',
  w: 170,
  h: 74,
  controls: [
    ['Static', 'Insertion Point', -1, 6, 4, 60, 8],
    ['OwnerDraw', '', 1213, 6, 14, 44, 33],
    ['Static', 'Justification', -1, 6, 52, 60, 8],
    ['OwnerDraw', '', 1228, 6, 60, 93, 12],
    ['DefPushButton', 'OK', 1, 124, 6, 40, 14],
    ['PushButton', 'Cancel', 2, 124, 23, 40, 14],
  ],
};

export async function textInsertionDialog(t: TextProps): Promise<boolean> {
  let flags = t.flags;
  const r = await openResDialog(
    'textInsertion',
    (d) => {
      d.textFlags = t.flags;
    },
    undefined,
    (d) => {
      flags = d.textFlags;
    },
  );
  if (r !== 'ok') return false;
  t.flags = flags;
  return true;
}

/** DeltaCad's "More" dialog: text angle and extra spacing, with the font's measurements shown. */
export async function textMoreDialog(t: TextProps, scale: number): Promise<boolean> {
  let ok = false;
  const pts = parseFloat(t.height) || 12;
  const cell = (pts / 72) * scale;
  await openResDialog(
    '800',
    (d) => {
      d.setText(802, `Height = ${fmt(cell)}`);
      d.setText(801, `Ascent = ${fmt(cell * 0.79)}`);
      d.setText(803, `Descent = ${fmt(cell * 0.21)}`);
      d.setText(810, `Line Spacing = ${fmt(cell + t.lineSpacing)}  (width of "M" = ${fmt(measureTextWidth('M', { face: t.font, bold: false, italic: false }, cell))})`);
      d.setText(807, fmt(t.angle));
      d.setText(804, fmt(t.charSpacing));
      d.setText(805, fmt(t.lineSpacing));
    },
    (id, d) => {
      if (id === 808) d.setText(807, '0');
      else if (id === 809) d.setText(807, '90');
      else if (id === 811) {
        d.setText(807, '0');
        d.setText(804, '0');
        d.setText(805, '0');
      }
      return true;
    },
    (d) => {
      try {
        t.angle = evaluateNumber(d.text(807));
        t.charSpacing = evaluateNumber(d.text(804));
        t.lineSpacing = evaluateNumber(d.text(805));
        ok = true;
      } catch {
        return true;
      }
    },
  );
  return ok;
}

export function resetText(t: TextProps): void {
  Object.assign(t, DEFAULT_TEXT);
}

