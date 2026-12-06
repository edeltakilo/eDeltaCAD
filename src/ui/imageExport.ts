/**
 * Screen export: File > Export > Image File from screen (.JPG,.BMP,.PNG) and
 * the macro functions dcExportScreentoBMPFile and dcExportScreentoJPGFile.
 */
import { DIALOGS } from './dialogData';
import { messageBox } from './dialogs';
import type { DrawingWindow } from './drawingWindow';
import { openResDialog } from './resDialog';

export type ImageKind = 'bmp' | 'jpg' | 'png';

/** Screens are 96 dots per inch; a higher dpi draws the screen larger. */
export const SCREEN_DPI = 96;
const MAX_SIDE = 12000;

export function imageKind(name: string): ImageKind | null {
  const ext = /\.([^.\\/]+)$/.exec(name)?.[1].toLowerCase();
  return ext === 'bmp' ? 'bmp' : ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'png' ? 'png' : null;
}

/** A 24-bit Windows bitmap of the canvas. */
export function encodeBmp(canvas: HTMLCanvasElement, dpi: number): Uint8Array {
  const { width: w, height: ht } = canvas;
  const px = canvas.getContext('2d')!.getImageData(0, 0, w, ht).data;
  return bmpFromRgba(px, w, ht, dpi);
}

export function bmpFromRgba(px: Uint8ClampedArray, w: number, ht: number, dpi: number): Uint8Array {
  const row = (w * 3 + 3) & ~3;
  const size = 54 + row * ht;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  dv.setUint32(2, size, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, w, true);
  dv.setInt32(22, ht, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, row * ht, true);
  const ppm = Math.round(dpi / 0.0254);
  dv.setInt32(38, ppm, true);
  dv.setInt32(42, ppm, true);
  for (let y = 0; y < ht; y++) {
    let o = 54 + (ht - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      out[o++] = px[i + 2];
      out[o++] = px[i + 1];
      out[o++] = px[i];
    }
  }
  return out;
}

/** Put the dpi in a JPEG's JFIF header. */
export function setJpegDpi(b: Uint8Array, dpi: number): Uint8Array {
  // FF D8, FF E0, length, "JFIF\0", version (2), units, Xdensity, Ydensity
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46) {
    const d = Math.max(1, Math.min(65535, Math.round(dpi)));
    b[13] = 1;
    b[14] = d >> 8;
    b[15] = d & 0xff;
    b[16] = d >> 8;
    b[17] = d & 0xff;
  }
  return b;
}

async function blobBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
  if (!blob) throw new Error('The picture could not be made.');
  return new Uint8Array(await blob.arrayBuffer());
}

/** The window's drawing as an image file. dpi 0 or less means screen size. */
export async function screenImage(w: DrawingWindow, kind: ImageKind, dpi = 0, jpegQuality = 0.9): Promise<Uint8Array> {
  const d = dpi > 0 ? dpi : SCREEN_DPI;
  const scale = Math.min(d / SCREEN_DPI, MAX_SIDE / Math.max(1, w.view.width), MAX_SIDE / Math.max(1, w.view.height));
  const canvas = w.snapshot(scale);
  if (kind === 'bmp') return encodeBmp(canvas, d);
  if (kind === 'jpg') return setJpegDpi(await blobBytes(canvas, 'image/jpeg', jpegQuality), d);
  return blobBytes(canvas, 'image/png');
}

let lastDpi = 0;

/**
 * The Resolution choices DeltaCad adds to its export Save As window
 * (IDD_EXPORTBMP), shown here as their own small window. Resolves the dpi
 * (0 = screen resolution) or null when cancelled.
 */
export async function chooseResolution(): Promise<number | null> {
  const key = 'IDD_EXPORTBMP_WINDOW';
  if (!DIALOGS[key]) {
    const base = DIALOGS.IDD_EXPORTBMP;
    DIALOGS[key] = {
      title: 'Resolution',
      w: base.w + 52,
      h: base.h,
      controls: [...base.controls, ['DefPushButton', 'OK', 1, base.w + 4, 6, 44, 14], ['PushButton', 'Cancel', 2, base.w + 4, 23, 44, 14]],
    };
  }
  const radios = [3601, 3602, 3603, 3604, 3605, 3606];
  const values = [0, 72, 100, 150, 300];
  let out: number | null = null;
  const r = await openResDialog(
    key,
    (d) => {
      d.group(radios);
      const i = values.indexOf(lastDpi);
      d.setChecked(radios[i >= 0 ? i : 5], true);
      if (i < 0) d.setText(5303, String(lastDpi));
    },
    undefined,
    (d) => {
      const i = radios.findIndex((id) => d.checked(id));
      if (i === 5) {
        const v = Number(d.text(5303));
        if (!(v > 0 && v <= 2400)) {
          void messageBox('Enter a resolution between 1 and 2400 dpi.');
          return true;
        }
        out = Math.round(v);
      } else out = values[Math.max(0, i)];
    },
  );
  if (r !== 'ok' || out === null) return null;
  lastDpi = out;
  return out;
}
