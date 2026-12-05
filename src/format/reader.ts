/**
 * Parser for the decoded .DC payload (format versions 7.x and 8.x).
 * See docs/FILE_FORMAT.md for the layout.
 */
import { decodeCp1252 } from './cp1252';
import { DcFormatError, unwrap } from './container';
import type {
  DcColor,
  DcDrawing,
  DcEntity,
  DcEntityBase,
  DcFont,
  DcGroup,
  DcHeader,
  DcLayer,
  DcPoint,
  DcRect,
  DcString,
  DcView,
} from './types';
import { EntityType } from './types';

export class PayloadReader {
  readonly view: DataView;
  pos = 0;

  constructor(
    readonly bytes: Uint8Array,
    readonly version: number,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get v8(): boolean {
    return this.version >= 800;
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }

  private need(n: number): void {
    if (this.pos + n > this.bytes.length) {
      throw new DcFormatError(`Unexpected end of drawing data at offset 0x${this.pos.toString(16)}`);
    }
  }

  u8(): number {
    this.need(1);
    return this.bytes[this.pos++];
  }

  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  bytesN(n: number): Uint8Array {
    if (n < 0) throw new DcFormatError(`Negative length ${n} at offset 0x${this.pos.toString(16)}`);
    this.need(n);
    const out = this.bytes.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** Coordinate: int32 in 1/10000 units (v7) or double (v8). */
  coord(): number {
    return this.v8 ? this.f64() : this.i32() / 10000;
  }

  point(): DcPoint {
    const x = this.coord();
    return { x, y: this.coord() };
  }

  color(): DcColor {
    if (!this.v8) return { kind: 'index', value: this.u8() };
    this.need(3);
    const b = this.bytes;
    const value = b[this.pos] | (b[this.pos + 1] << 8) | (b[this.pos + 2] << 16);
    this.pos += 3;
    return { kind: 'rgb', value };
  }

  rect(): { rect: DcRect; raw?: [number, number, number, number] } {
    if (!this.v8) {
      const x1 = this.i32() / 10000;
      const y1 = this.i32() / 10000;
      const x2 = this.i32() / 10000;
      const y2 = this.i32() / 10000;
      return { rect: { x1, y1, x2, y2 } };
    }
    const x = this.f64();
    const y = this.f64();
    const w = this.f64();
    const h = this.f64();
    return { rect: { x1: x, y1: y + h, x2: x + w, y2: y }, raw: [x, y, w, h] };
  }

  /** n characters: n bytes of Windows-1252 (v7) or 2n bytes of UTF-16LE (v8). */
  str(n: number): DcString {
    let raw: string;
    if (!this.v8) {
      raw = decodeCp1252(this.bytesN(n));
    } else {
      const b = this.bytesN(2 * n);
      raw = '';
      for (let i = 0; i < n; i++) raw += String.fromCharCode(b[2 * i] | (b[2 * i + 1] << 8));
    }
    const nul = raw.indexOf('\0');
    return { text: nul < 0 ? raw : raw.slice(0, nul), raw };
  }

  ints(n: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(this.i32());
    return out;
  }

  f64s(n: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(this.f64());
    return out;
  }

  coords(n: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(this.coord());
    return out;
  }

  points(n: number): DcPoint[] {
    if (n < 0 || n > this.remaining) throw new DcFormatError(`Bad point count ${n}`);
    const out: DcPoint[] = [];
    for (let i = 0; i < n; i++) out.push(this.point());
    return out;
  }
}

export function readHeader(r: PayloadReader): DcHeader {
  const v = r.version;
  const total = r.i32();
  const width = r.i32();
  const height = r.i32();
  const n = r.i32();
  const thumbnail = { total, width, height, data: r.bytesN(n) };
  const scale = r.f64();
  const origin = r.point();
  const settingsF = r.f64s(18);
  const settingsA = r.coord();
  const settingsB = r.i32();
  const settingsG0 = r.f64();
  const settingsG = r.coords(5);
  const settingsH = r.i32();
  const h: DcHeader = {
    thumbnail,
    scale,
    origin,
    settingsF,
    settingsA,
    settingsB,
    settingsG0,
    settingsG,
    settingsH,
    current: 0,
    ints8: [],
    layers: [],
    currentLayer: 0,
    views: [],
    fonts: [],
  };
  if (v >= 301) {
    const c = r.coord();
    h.settingsC = { c, i: [r.i32(), r.i32(), r.i32()] };
  }
  if (v >= 400) h.settingsD = [r.f64(), r.f64()];
  if (v >= 600) {
    h.str16a = r.str(16);
    h.str16b = r.str(16);
    h.settingsE = r.i32();
    h.settingsF4 = [r.u8(), r.u8(), r.u8(), r.u8()];
  }
  if (v >= 800) {
    h.palette = [];
    for (let i = 0; i < 32; i++) h.palette.push(r.color().value);
    h.units = r.str(r.i32());
    h.unitScale = r.f64();
  }
  h.current = r.i32();
  h.ints8 = r.ints(8);

  const layerCount = r.i32();
  for (let i = 0; i < layerCount; i++) {
    const flags = r.u8();
    const layer: DcLayer = { flags, name: v < 400 ? r.str(16) : r.str(r.i32()) };
    h.layers.push(layer);
  }

  h.currentLayer = r.i32();
  const viewCount = r.i32();
  for (let i = 0; i < viewCount; i++) {
    const bytes3: [number, number, number] = [r.u8(), r.u8(), r.u8()];
    const name = r.str(16);
    const bytes2: [number, number] = [r.u8(), r.u8()];
    const color = r.color();
    const byte3 = r.u8();
    const vscale = r.f64();
    const { rect, raw } = r.rect();
    const view: DcView = { bytes3, name, bytes2, color, byte3, scale: vscale, rect, ints: r.ints(8) };
    if (raw) view.rectRaw = raw;
    h.views.push(view);
  }

  const fontCount = r.i32();
  for (let i = 0; i < fontCount; i++) {
    const font: DcFont = { logfont: r.ints(8), face: r.str(32) };
    h.fonts.push(font);
  }
  return h;
}

function readBase(r: PayloadReader): DcEntityBase {
  const lineType = r.u8();
  const lineWeight = r.u8();
  const flags = r.u8();
  const color = r.color();
  const layer = r.u8();
  const size = r.coord();
  const { rect, raw } = r.rect();
  const base: DcEntityBase = { lineType, lineWeight, flags, color, layer, size, rect };
  if (raw) base.rectRaw = raw;
  return base;
}

export function readEntity(r: PayloadReader, type: number): DcEntity {
  const at = r.pos - 1;
  const b = readBase(r);
  const v7 = !r.v8;
  switch (type) {
    case EntityType.Point:
    case EntityType.Line:
    case EntityType.Ellipse:
    case EntityType.Box:
      return { ...b, type } as DcEntity;
    case EntityType.Arc: {
      const center = r.point();
      const start = r.point();
      const end = r.point();
      const rx = r.coord();
      const ry = r.coord();
      return { ...b, type, center, start, end, rx, ry, i: r.i32(), angle: r.f64() };
    }
    case EntityType.RotatedEllipse: {
      const radiusX = r.coord();
      const radiusY = r.coord();
      const i = r.i32();
      return { ...b, type, radiusX, radiusY, i, cos: r.f64(), sin: r.f64() };
    }
    case EntityType.RotatedArc: {
      const center = r.point();
      const start = r.point();
      const end = r.point();
      const rx = r.coord();
      const ry = r.coord();
      const i = r.i32();
      const cos = r.f64();
      const sin = r.f64();
      return { ...b, type, center, start, end, rx, ry, i, cos, sin, angle: r.f64() };
    }
    case EntityType.Shape:
      return { ...b, type, points: r.points(r.i32()) };
    case EntityType.Spline: {
      const segments = r.i32();
      return { ...b, type, points: r.points(3 * segments + 1) };
    }
    case EntityType.Text: {
      const n = r.i32();
      const i1 = r.i32();
      const width = r.coord();
      const i2 = r.i32();
      const g = r.coords(6);
      const textFlags = r.i32();
      const text = r.str(n);
      // v7 stores the angle in tenths of a degree and the height in tenths of a point.
      if (v7) {
        g[4] *= 1000;
        g[5] *= 10;
      }
      return {
        ...b,
        type,
        i1,
        width,
        i2,
        x: g[0],
        y: g[1],
        charSpacing: g[2],
        lineSpacing: g[3],
        angle: g[4],
        height: g[5],
        textFlags,
        text,
      };
    }
    case EntityType.CText: {
      const n = r.i32();
      const i1 = r.i32();
      const geom = r.coords(6);
      const i3 = r.i32();
      const text = r.str(n);
      if (v7) {
        geom[4] *= 1000;
        geom[5] *= 10;
      }
      return { ...b, type, i1, geom, i3, text };
    }
    case EntityType.SpText: {
      const n = r.i32();
      const i1 = r.i32();
      const geom: [number, number] = [r.coord(), r.coord()];
      const i2 = r.i32();
      const points = r.points(r.i32());
      const text = r.str(n);
      if (v7) geom[1] *= 10;
      return { ...b, type, i1, geom, i2, points, text };
    }
    case EntityType.Dimension: {
      const n = r.i32();
      const i1 = r.i32();
      const d1 = r.coord();
      const i2 = r.i32();
      const geom = r.coords(9);
      const e: DcEntity = { ...b, type, i1, d1, i2, geom, text: { text: '', raw: '' } };
      if (!v7) {
        e.i3 = r.i32();
        e.d2 = r.f64();
      } else {
        geom[6] *= 10;
      }
      e.text = r.str(n);
      return e;
    }
    case EntityType.Insert: {
      const group = r.i32();
      const x = r.coord();
      const y = r.coord();
      const scale = r.f64();
      const angle = r.coord();
      return { ...b, type, group, x, y, scale, angle, i: r.i32() };
    }
    case EntityType.Picture: {
      const n = r.i32();
      const d3: [number, number, number] = [r.f64(), r.f64(), r.f64()];
      const i2: [number, number] = [r.i32(), r.i32()];
      const d4: [number, number, number, number] = [r.f64(), r.f64(), r.f64(), r.f64()];
      const i = r.i32();
      return { ...b, type, d3, i2, d4, i, data: r.bytesN(n) };
    }
    default:
      throw new DcFormatError(`Unknown object type 0x${type.toString(16)} at offset 0x${at.toString(16)}`);
  }
}

/** Parse a decoded payload. */
export function parsePayload(payload: Uint8Array, version: number, key: Uint8Array): DcDrawing {
  if (version < 300 || version >= 900) {
    throw new DcFormatError(`Unsupported DeltaCad file version ${(version / 100).toFixed(2)}`);
  }
  const r = new PayloadReader(payload, version);
  const header = readHeader(r);
  const entities: DcEntity[] = [];
  const groups: DcGroup[] = [];
  let current = entities;
  while (r.remaining > 0) {
    const type = r.u8();
    if (type === EntityType.GroupStart) {
      const id = r.i32();
      const name = r.str(version < 701 ? 32 : 256);
      const group: DcGroup = { id, name, entities: [] };
      groups.push(group);
      current = group.entities;
    } else {
      current.push(readEntity(r, type));
    }
  }
  return { version, key, header, entities, groups };
}

/** Read a complete .DC file. */
export function readDrawing(bytes: Uint8Array): DcDrawing {
  const { version, key, payload } = unwrap(bytes);
  return parsePayload(payload, version, key);
}
