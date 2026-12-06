/**
 * Writer for .DC drawings: the exact reverse of reader.ts. A drawing that was
 * read and not changed is written back byte for byte.
 */
import { encodeCp1252 } from './cp1252';
import { DcFormatError, KEY_LENGTH, wrap } from './container';
import type { DcColor, DcDrawing, DcEntity, DcEntityBase, DcHeader, DcRect, DcString } from './types';
import { EntityType } from './types';

export class PayloadWriter {
  private buf = new Uint8Array(4096);
  private view = new DataView(this.buf.buffer);
  pos = 0;

  constructor(readonly version: number) {}

  get v8(): boolean {
    return this.version >= 800;
  }

  private ensure(n: number): void {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf);
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }

  u8(v: number): void {
    this.ensure(1);
    this.buf[this.pos++] = v & 0xff;
  }

  i32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, Math.round(v) | 0, true);
    this.pos += 4;
  }

  f64(v: number): void {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, true);
    this.pos += 8;
  }

  raw(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }

  /** Version 7 coordinates are int32 in 1/10000 units. */
  coord(v: number): void {
    if (this.v8) this.f64(v);
    else this.i32(clampInt(Math.round(v * 10000)));
  }

  color(c: DcColor): void {
    if (!this.v8) {
      this.u8(c.kind === 'index' ? c.value : nearestIndex(c.value));
      return;
    }
    const v = c.kind === 'rgb' ? c.value : PALETTE_BGR[c.value & 15];
    this.u8(v & 0xff);
    this.u8((v >> 8) & 0xff);
    this.u8((v >> 16) & 0xff);
  }

  rect(r: DcRect, raw?: [number, number, number, number]): void {
    if (!this.v8) {
      for (const v of [r.x1, r.y1, r.x2, r.y2]) this.i32(clampInt(Math.round(v * 10000)));
      return;
    }
    // Reuse the stored (x, y, w, h) when the rect is unchanged, so values round-trip exactly.
    if (raw && raw[0] === r.x1 && raw[1] + raw[3] === r.y1 && raw[0] + raw[2] === r.x2 && raw[1] === r.y2) {
      raw.forEach((v) => this.f64(v));
      return;
    }
    this.f64(r.x1);
    this.f64(r.y2);
    this.f64(r.x2 - r.x1);
    this.f64(r.y1 - r.y2);
  }

  /** Write exactly n characters (padding with NULs or cutting as needed). */
  str(s: DcString, n: number): void {
    const text = storedText(s, n);
    if (!this.v8) {
      this.raw(encodeCp1252(text));
    } else {
      for (let i = 0; i < n; i++) {
        const c = text.charCodeAt(i);
        this.u8(c & 0xff);
        this.u8(c >> 8);
      }
    }
  }
}

/** The characters to store for a string field of length n. */
function storedText(s: DcString, n: number): string {
  // Keep the original padding when the visible text is unchanged.
  let t = s.raw.length === n && (s.raw.indexOf('\0') < 0 ? s.raw : s.raw.slice(0, s.raw.indexOf('\0'))) === s.text ? s.raw : s.text;
  if (t.length > n) t = t.slice(0, n);
  return t.padEnd(n, '\0');
}

/** Length to use for a variable-length string: the original length if the text is unchanged, else text + NUL. */
export function varLength(s: DcString): number {
  const nul = s.raw.indexOf('\0');
  const visible = nul < 0 ? s.raw : s.raw.slice(0, nul);
  if (visible === s.text) return s.raw.length;
  return s.text.length + 1;
}

function clampInt(v: number): number {
  return Math.max(-2147483648, Math.min(2147483647, v));
}

/** DeltaCad's palette as Windows COLORREF (0xBBGGRR). */
export const PALETTE_BGR = [
  0x000000, 0x0000ff, 0x00ff00, 0x00ffff, 0xff0000, 0xff00ff, 0x000080, 0x808080, 0xc0c0c0, 0xffff00, 0x008000,
  0x008080, 0x800000, 0x800080, 0x808000, 0xffffff,
];

function nearestIndex(bgr: number): number {
  let best = 0;
  let bestD = Infinity;
  PALETTE_BGR.forEach((p, i) => {
    let d = 0;
    for (let k = 0; k < 24; k += 8) d += (((p >> k) & 0xff) - ((bgr >> k) & 0xff)) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export function writeHeader(w: PayloadWriter, h: DcHeader): void {
  const v = w.version;
  const t = h.thumbnail;
  w.i32(t.total);
  w.i32(t.width);
  w.i32(t.height);
  w.i32(t.data.length);
  w.raw(t.data);
  w.f64(h.scale);
  w.coord(h.origin.x);
  w.coord(h.origin.y);
  h.settingsF.forEach((x) => w.f64(x));
  w.coord(h.settingsA);
  w.i32(h.settingsB);
  w.f64(h.settingsG0);
  h.settingsG.forEach((x) => w.coord(x));
  w.i32(h.settingsH);
  if (v >= 301) {
    const c = h.settingsC ?? { c: 0.1, i: [0, 0, 0] };
    w.coord(c.c);
    c.i.forEach((x) => w.i32(x));
  }
  if (v >= 400) (h.settingsD ?? [0.075, 0.15]).forEach((x) => w.f64(x));
  if (v >= 600) {
    const pad = { text: '', raw: '' };
    w.str(h.str16a ?? pad, 16);
    w.str(h.str16b ?? pad, 16);
    w.i32(h.settingsE ?? 0);
    (h.settingsF4 ?? [0, 0, 0, 0]).forEach((x) => w.u8(x));
  }
  if (v >= 800) {
    const pal = h.palette ?? new Array(32).fill(0xffffff);
    for (let i = 0; i < 32; i++) w.color({ kind: 'rgb', value: pal[i] ?? 0xffffff });
    const units = h.units ?? { text: 'Inches', raw: 'Inches' };
    const n = varLength(units);
    w.i32(n);
    w.str(units, n);
    w.f64(h.unitScale ?? 1);
  }
  w.i32(h.current);
  for (let i = 0; i < 8; i++) w.i32(h.ints8[i] ?? 0);
  w.i32(h.layers.length);
  for (const l of h.layers) {
    w.u8(l.flags);
    if (v < 400) w.str(l.name, 16);
    else {
      const n = varLength(l.name);
      w.i32(n);
      w.str(l.name, n);
    }
  }
  w.i32(h.currentLayer);
  w.i32(h.views.length);
  for (const vw of h.views) {
    vw.bytes3.forEach((x) => w.u8(x));
    w.str(vw.name, 16);
    vw.bytes2.forEach((x) => w.u8(x));
    w.color(vw.color);
    w.u8(vw.byte3);
    w.f64(vw.scale);
    w.rect(vw.rect, vw.rectRaw);
    for (let i = 0; i < 8; i++) w.i32(vw.ints[i] ?? 0);
  }
  w.i32(h.fonts.length);
  for (const f of h.fonts) {
    for (let i = 0; i < 8; i++) w.i32(f.logfont[i] ?? 0);
    w.str(f.face, 32);
  }
}

function writeBase(w: PayloadWriter, e: DcEntityBase): void {
  w.u8(e.lineType);
  w.u8(e.lineWeight);
  w.u8(e.flags);
  w.color(e.color);
  w.u8(e.layer);
  w.coord(e.size);
  w.rect(e.rect, e.rectRaw);
}

export function writeEntity(w: PayloadWriter, e: DcEntity): void {
  const v7 = !w.v8;
  w.u8(e.type);
  writeBase(w, e);
  const pt = (p: { x: number; y: number }) => {
    w.coord(p.x);
    w.coord(p.y);
  };
  switch (e.type) {
    case EntityType.Point:
    case EntityType.Line:
    case EntityType.Ellipse:
    case EntityType.Box:
      return;
    case EntityType.Arc:
      pt(e.center);
      pt(e.start);
      pt(e.end);
      w.coord(e.rx);
      w.coord(e.ry);
      w.i32(e.i);
      w.f64(e.angle);
      return;
    case EntityType.RotatedEllipse:
      w.coord(e.radiusX);
      w.coord(e.radiusY);
      w.i32(e.i);
      w.f64(e.cos);
      w.f64(e.sin);
      return;
    case EntityType.RotatedArc:
      pt(e.center);
      pt(e.start);
      pt(e.end);
      w.coord(e.rx);
      w.coord(e.ry);
      w.i32(e.i);
      w.f64(e.cos);
      w.f64(e.sin);
      w.f64(e.angle);
      return;
    case EntityType.Shape:
      w.i32(e.points.length);
      e.points.forEach(pt);
      return;
    case EntityType.Spline: {
      const segs = Math.floor((e.points.length - 1) / 3);
      w.i32(segs);
      e.points.slice(0, 3 * segs + 1).forEach(pt);
      return;
    }
    case EntityType.Text: {
      const n = varLength(e.text);
      w.i32(n);
      w.i32(e.i1);
      w.coord(e.width);
      w.i32(e.i2);
      w.coord(e.x);
      w.coord(e.y);
      w.coord(e.charSpacing);
      w.coord(e.lineSpacing);
      w.coord(v7 ? e.angle / 1000 : e.angle);
      w.coord(v7 ? e.height / 10 : e.height);
      w.i32(e.textFlags);
      w.str(e.text, n);
      return;
    }
    case EntityType.CText: {
      const n = varLength(e.text);
      w.i32(n);
      w.i32(e.i1);
      e.geom.forEach((g, i) => w.coord(v7 && i === 4 ? g / 1000 : v7 && i === 5 ? g / 10 : g));
      w.i32(e.i3);
      w.str(e.text, n);
      return;
    }
    case EntityType.SpText: {
      const n = varLength(e.text);
      w.i32(n);
      w.i32(e.i1);
      w.coord(e.geom[0]);
      w.coord(v7 ? e.geom[1] / 10 : e.geom[1]);
      w.i32(e.i2);
      w.i32(e.points.length);
      e.points.forEach(pt);
      w.str(e.text, n);
      return;
    }
    case EntityType.Dimension: {
      const n = varLength(e.text);
      w.i32(n);
      w.i32(e.i1);
      w.coord(e.d1);
      w.i32(e.i2);
      e.geom.forEach((g, i) => w.coord(v7 && i === 6 ? g / 10 : g));
      if (!v7) {
        w.i32(e.i3 ?? 0);
        w.f64(e.d2 ?? 0);
      }
      w.str(e.text, n);
      return;
    }
    case EntityType.Insert:
      w.i32(e.group);
      w.coord(e.x);
      w.coord(e.y);
      w.f64(e.scale);
      w.coord(e.angle);
      w.i32(e.i);
      return;
    case EntityType.Picture:
      w.i32(e.data.length);
      e.d3.forEach((x) => w.f64(x));
      e.i2.forEach((x) => w.i32(x));
      e.d4.forEach((x) => w.f64(x));
      w.i32(e.i);
      w.raw(e.data);
      return;
  }
}

/** Encode a drawing's payload (everything inside the container). */
export function encodePayload(d: DcDrawing, version = d.version): Uint8Array {
  if (version !== d.version) throw new DcFormatError('Changing the file version is not supported yet');
  const w = new PayloadWriter(version);
  writeHeader(w, d.header);
  for (const e of d.entities) writeEntity(w, e);
  for (const g of d.groups) {
    w.u8(EntityType.GroupStart);
    w.i32(g.id);
    w.str(g.name, version < 701 ? 32 : 256);
    for (const e of g.entities) writeEntity(w, e);
  }
  return w.bytes();
}

/** Write a complete .DC file. */
export function writeDrawing(d: DcDrawing): Uint8Array {
  const key = d.key.length === KEY_LENGTH ? d.key : new Uint8Array(KEY_LENGTH);
  return wrap(d.version, key, encodePayload(d));
}
