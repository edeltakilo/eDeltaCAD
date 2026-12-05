/**
 * AutoCAD Color Index (ACI): the 256 colours DXF and DXB files name by number.
 * 1-9 are the standard colours, 10-249 run round the colour wheel in 24 hues
 * of 10 shades each, and 250-255 are greys.
 */

/** RGB (0xRRGGBB) of each ACI number; 0 (ByBlock) and 256 (ByLayer) are not colours. */
export const ACI_RGB: number[] = (() => {
  const t = new Array<number>(256).fill(0);
  const std = [0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
  for (let i = 1; i <= 9; i++) t[i] = std[i];
  const values = [1, 0.8, 0.6, 0.5, 0.3];
  for (let i = 10; i < 250; i++) {
    const hue = Math.floor((i - 10) / 10) * 15;
    const shade = (i - 10) % 10;
    const v = values[shade >> 1];
    const s = shade & 1 ? 0.5 : 1;
    t[i] = hsv(hue, s, v);
  }
  const greys = [0x33, 0x5b, 0x84, 0xad, 0xd6, 0xff];
  for (let i = 0; i < 6; i++) t[250 + i] = greys[i] * 0x010101;
  return t;
})();

function hsv(h: number, s: number, v: number): number {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const k = (n: number) => Math.round((n + m) * 255);
  return (k(r) << 16) | (k(g) << 8) | k(b);
}

/**
 * The nearest ACI number for an RGB colour. Black becomes 7, which CAD programs
 * show black on a white background and white on a black one, as DeltaCad does.
 */
export function rgbToAci(rgb: number): number {
  if ((rgb & 0xffffff) === 0) return 7;
  let best = 1;
  let bestD = Infinity;
  for (let i = 1; i < 256; i++) {
    if (i === 7) continue;
    const c = ACI_RGB[i];
    const d = ((c >> 16) - (rgb >> 16)) ** 2 + (((c >> 8) & 255) - ((rgb >> 8) & 255)) ** 2 + ((c & 255) - (rgb & 255)) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
