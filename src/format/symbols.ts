/**
 * DeltaCad symbol libraries (.SYM). A library is "Sym" (ANSI names) or "SyM"
 * (UTF-16 names), a count, then (name length, offset, "Section<TAB>Name<NUL>")
 * entries, then the symbols one after another. Each symbol at its offset is a
 * length, then:
 *
 * - before version 8: the base point and two box corners as int32 in 1/10000
 *   units, then "MCB", two version bytes, the drawing header without a
 *   thumbnail, an object count and the objects;
 * - version 8: an 8-byte marker, the base point and the box (left, bottom,
 *   width, height) as doubles, then "MCB", two version bytes and a 77-byte key
 *   like a .DC file, then the same header, count and objects, XORed with the
 *   key but not compressed.
 */
import { applyKey, DcFormatError, KEY_LENGTH } from './container';
import { encodeCp1252 } from './cp1252';
import { PayloadReader, readEntity, readHeader } from './reader';
import type { DcEntity, DcFont, DcHeader } from './types';
import { PayloadWriter, writeEntity, writeHeader } from './writer';

/** Starts every version 8 symbol record. */
const V8_MARKER = [0x15, 0x61, 0x91, 0x7e, 0x4b, 0x67, 0x94, 0x7e];

export interface SymbolEntry {
  section: string;
  name: string;
  offset: number;
}

export interface SymbolLibrary {
  wide: boolean;
  entries: SymbolEntry[];
}

export interface SymbolData {
  version: number;
  entities: DcEntity[];
  fonts: DcFont[];
}

function isV8Record(bytes: Uint8Array, offset: number): boolean {
  return V8_MARKER.every((b, i) => bytes[offset + 4 + i] === b);
}

/** The point a symbol is pasted by. */
export function symbolBasePoint(bytes: Uint8Array, entry: SymbolEntry): { x: number; y: number } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.offset;
  if (isV8Record(bytes, o)) return { x: dv.getFloat64(o + 12, true), y: dv.getFloat64(o + 20, true) };
  return { x: dv.getInt32(o + 4, true) / 10000, y: dv.getInt32(o + 8, true) / 10000 };
}

/** One symbol's record bytes, length included. */
export function symbolRecord(bytes: Uint8Array, entry: SymbolEntry): Uint8Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = dv.getUint32(entry.offset, true);
  return bytes.slice(entry.offset, Math.min(bytes.length, entry.offset + 4 + size));
}

export function readSymbolIndex(bytes: Uint8Array): SymbolLibrary {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2]);
  if (sig !== 'Sym' && sig !== 'SyM') throw new DcFormatError('Not a DeltaCad symbol file');
  const wide = sig === 'SyM';
  const n = dv.getUint32(3, true);
  const entries: SymbolEntry[] = [];
  let p = 7;
  const dec = new TextDecoder(wide ? 'utf-16le' : 'windows-1252');
  for (let i = 0; i < n && p + 8 <= bytes.length; i++) {
    const len = dv.getUint32(p, true);
    const offset = dv.getUint32(p + 4, true);
    const nbytes = wide ? len * 2 : len;
    const raw = dec.decode(bytes.subarray(p + 8, p + 8 + nbytes)).replace(/\0.*$/s, '');
    const tab = raw.indexOf('\t');
    entries.push({ section: tab >= 0 ? raw.slice(0, tab) : '', name: tab >= 0 ? raw.slice(tab + 1) : raw, offset });
    p += 8 + nbytes;
  }
  return { wide, entries };
}

/** Try to read `count` objects starting at `pos`; null if they do not parse. */
function tryObjects(payload: Uint8Array, version: number, pos: number, mustEnd = false): DcEntity[] | null {
  const r = new PayloadReader(payload, version);
  r.pos = pos;
  try {
    const count = r.i32();
    if (count < 1 || count > 100000) return null;
    const out: DcEntity[] = [];
    for (let i = 0; i < count; i++) out.push(readEntity(r, r.u8()));
    // Only a short trailer follows the objects.
    if (mustEnd && r.remaining > 32) return null;
    return out;
  } catch {
    return null;
  }
}

export function readSymbol(bytes: Uint8Array, entry: SymbolEntry): SymbolData {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = dv.getUint32(entry.offset, true);
  const end = Math.min(bytes.length, entry.offset + 4 + size);
  // Find the clipboard drawing after the box (its offset differs by format).
  let m = -1;
  for (let i = entry.offset + 4; i < Math.min(end, entry.offset + 80); i++) {
    if (bytes[i] === 0x4d && bytes[i + 1] === 0x43 && bytes[i + 2] === 0x42) {
      m = i;
      break;
    }
  }
  if (m < 0) throw new DcFormatError(`Symbol ${entry.name} has no drawing data`);
  const version = bytes[m + 3] * 100 + bytes[m + 4];
  if (isV8Record(bytes, entry.offset) && m === entry.offset + 60 && end - m >= 5 + KEY_LENGTH) {
    const key = bytes.slice(m + 5, m + 5 + KEY_LENGTH);
    const data = bytes.slice(m + 5 + KEY_LENGTH, end);
    applyKey(data, key, 0);
    const payload = new Uint8Array(16 + data.length);
    payload.set(data, 16);
    const r = new PayloadReader(payload, version);
    const h = readHeader(r);
    const ents = tryObjects(payload, version, r.pos);
    if (!ents) throw new DcFormatError(`Symbol ${entry.name} could not be read`);
    return { version, entities: ents, fonts: h.fonts };
  }
  const readVersion = version < 300 ? 300 : version;
  // The reader expects a thumbnail first; give it an empty one.
  const rest = bytes.subarray(m + 5, end);
  const payload = new Uint8Array(16 + rest.length);
  payload.set(rest, 16);
  let fonts: DcFont[] = [];
  if (version >= 300) {
    try {
      const r = new PayloadReader(payload, readVersion);
      const h = readHeader(r);
      fonts = h.fonts;
      const ents = tryObjects(payload, readVersion, r.pos);
      if (ents) return { version, entities: ents, fonts };
    } catch {
      /* fall through to the scan */
    }
  }
  // Older layouts: find where the object list starts.
  for (let pos = 16 + 40; pos < payload.length - 8; pos++) {
    const ents = tryObjects(payload, readVersion, pos, true);
    if (ents) return { version, entities: ents, fonts };
  }
  throw new DcFormatError(`Symbol ${entry.name} could not be read`);
}

// ------------------------------------------------------------------ writing

export interface SymbolBox {
  base: { x: number; y: number };
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** DeltaCad leaves this much room around a symbol's objects in its box. */
export const SYMBOL_BOX_MARGIN = 0.15;

/**
 * Build one symbol record (length included) from objects and the header of
 * the drawing they came from. Version 8 drawings make version 8 records.
 */
export function makeSymbolRecord(version: number, header: DcHeader, entities: DcEntity[], box: SymbolBox, key?: Uint8Array): Uint8Array {
  const w = new PayloadWriter(version);
  writeHeader(w, { ...header, thumbnail: { total: 0, width: 0, height: 0, data: new Uint8Array(0) } });
  w.i32(entities.length);
  for (const e of entities) writeEntity(w, e);
  const payload = w.bytes().subarray(16);
  const m = SYMBOL_BOX_MARGIN;
  const out = new PayloadWriter(version);
  out.i32(0);
  if (version >= 800) {
    out.raw(new Uint8Array(V8_MARKER));
    [box.base.x, box.base.y, box.minX - m, box.minY - m, box.maxX - box.minX + 2 * m, box.maxY - box.minY + 2 * m].forEach((v) => out.f64(v));
  } else {
    const q = (v: number) => Math.round(v * 10000);
    [box.base.x, box.base.y, box.minX - m, box.maxY + m, box.maxX + m, box.minY - m].forEach((v) => out.i32(q(v)));
  }
  out.raw(new Uint8Array([0x4d, 0x43, 0x42, Math.floor(version / 100), version % 100]));
  if (version >= 800) {
    const k = key ?? randomKey();
    const data = payload.slice();
    applyKey(data, k, 0);
    out.raw(k);
    out.raw(data);
  } else {
    out.raw(payload);
  }
  const rec = out.bytes();
  new DataView(rec.buffer).setUint32(0, rec.length - 4, true);
  return rec;
}

function randomKey(): Uint8Array {
  const k = new Uint8Array(KEY_LENGTH);
  globalThis.crypto.getRandomValues(k);
  return k;
}

export interface SymbolFileEntry {
  section: string;
  name: string;
  record: Uint8Array;
}

/** Every symbol of a library with its record, in file order. */
export function symbolFileEntries(bytes: Uint8Array): { wide: boolean; entries: SymbolFileEntry[] } {
  const lib = readSymbolIndex(bytes);
  return { wide: lib.wide, entries: lib.entries.map((e) => ({ section: e.section, name: e.name, record: symbolRecord(bytes, e) })) };
}

/** Write a symbol library: the index, then the records in the same order. */
export function writeSymbolFile(wide: boolean, entries: SymbolFileEntry[]): Uint8Array {
  const names = entries.map((e) => {
    const text = `${e.section}\t${e.name}\0`;
    if (!wide) return { len: text.length, bytes: encodeCp1252(text) };
    const b = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      b[i * 2] = text.charCodeAt(i) & 0xff;
      b[i * 2 + 1] = text.charCodeAt(i) >> 8;
    }
    return { len: text.length, bytes: b };
  });
  const indexSize = 7 + names.reduce((a, n) => a + 8 + n.bytes.length, 0);
  const total = indexSize + entries.reduce((a, e) => a + e.record.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set([0x53, 0x79, wide ? 0x4d : 0x6d], 0);
  dv.setUint32(3, entries.length, true);
  let p = 7;
  let off = indexSize;
  entries.forEach((e, i) => {
    dv.setUint32(p, names[i].len, true);
    dv.setUint32(p + 4, off, true);
    out.set(names[i].bytes, p + 8);
    p += 8 + names[i].bytes.length;
    out.set(e.record, off);
    off += e.record.length;
  });
  return out;
}
