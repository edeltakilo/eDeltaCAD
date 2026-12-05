/**
 * DeltaCad symbol libraries (.SYM). A library is "Sym" (ANSI names) or "SyM"
 * (UTF-16 names), a count, then (name length, offset, "Section<TAB>Name")
 * entries. Each symbol at its offset is a length, a bounding box and base
 * point, and a clipboard drawing: "MCB", two version bytes, the drawing
 * header without a thumbnail, an object count and the objects.
 */
import { DcFormatError } from './container';
import { PayloadReader, readEntity, readHeader } from './reader';
import type { DcEntity, DcFont } from './types';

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
