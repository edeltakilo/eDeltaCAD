/**
 * Options menu settings kept in the browser (DeltaCad kept them in DELTACAD.DAT).
 */
import { openResDialog } from './resDialog';

const BG = 'edeltacad.background';

export function loadBackground(): 'white' | 'black' {
  try {
    return localStorage.getItem(BG) === 'black' ? 'black' : 'white';
  } catch {
    return 'white';
  }
}

export function saveBackground(b: 'white' | 'black'): void {
  try {
    localStorage.setItem(BG, b);
  } catch {
    // Lasts for this session only.
  }
}

/** Options > Background Color (dialog 4200). Resolves true for black, false for white, null on Cancel. */
export async function backgroundDialog(current: 'white' | 'black'): Promise<boolean | null> {
  let black: boolean | null = null;
  await openResDialog(
    '4200',
    (d) => {
      d.setChecked(current === 'black' ? 4203 : 4201, true);
      d.hide(2601);
    },
    undefined,
    (d) => {
      black = d.checked(4203);
    },
  );
  return black;
}
