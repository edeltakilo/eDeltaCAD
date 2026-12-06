/**
 * Changing symbol files: what File > Symbols' Add Symbol, Delete Symbol,
 * Copy Symbol, New Symbol File and Rename Symbol buttons do, and the macro
 * functions dcAddSymbol, dcDeleteSymbol, dcNewSymbolFile and
 * dcCopySymboltoClipboard.
 */
import {
  makeSymbolRecord,
  readSymbol,
  readSymbolIndex,
  symbolBasePoint,
  symbolFileEntries,
  writeSymbolFile,
  type SymbolFileEntry,
} from '../format/symbols';
import type { DcDrawing, DcEntity } from '../format/types';
import { EntityType } from '../format/types';
import { buildContext, entityPrimitives, primitiveBounds } from '../render/geometry';
import { ungroupInsert, type Clipboard } from '../tools/select';
import { loadSymbolFile, saveSymbolFile } from './symbolStore';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function isDrawing(o: object): o is DcDrawing {
  return 'header' in o && 'entities' in o && 'groups' in o;
}

/** The clipboard as a symbol record. Group inserts are replaced by their objects. */
export function clipboardRecord(clip: Clipboard, fallback: DcDrawing): Uint8Array {
  const src = isDrawing(clip.source) ? clip.source : null;
  const base = src ?? fallback;
  const flatten = (e: DcEntity, depth = 0): DcEntity[] =>
    e.type === EntityType.Insert && src && depth < 32 ? ungroupInsert(src, e).flatMap((c) => flatten(c, depth + 1)) : [e];
  const entities = clip.entities.flatMap((e) => flatten(e)).filter((e) => e.type !== EntityType.Insert);
  if (!entities.length) throw new Error('There is nothing on the clipboard to make a symbol from.');
  const header = { ...base.header, fonts: clip.fonts ?? base.header.fonts };
  const drawing: DcDrawing = { ...base, header, entities, groups: [] };
  const ctx = buildContext(drawing);
  const b = primitiveBounds(entities.flatMap((e) => entityPrimitives(e, ctx))) ?? { minX: clip.base.x, minY: clip.base.y, maxX: clip.base.x, maxY: clip.base.y };
  return makeSymbolRecord(base.version, header, entities, { base: clip.base, ...b });
}

async function entriesOf(file: string): Promise<{ wide: boolean; entries: SymbolFileEntry[] }> {
  const bytes = await loadSymbolFile(file);
  if (!bytes) throw new Error(`Can't open the symbol file ${file}`);
  return symbolFileEntries(bytes);
}

/** Add the clipboard to a symbol file. A symbol with the same section and name is replaced. */
export async function addSymbol(file: string, section: string, name: string, clip: Clipboard, fallback: DcDrawing): Promise<void> {
  const lib = await entriesOf(file);
  const record = clipboardRecord(clip, fallback);
  const i = lib.entries.findIndex((e) => same(e.section, section) && same(e.name, name));
  if (i >= 0) lib.entries[i] = { section, name, record };
  else lib.entries.push({ section, name, record });
  await saveSymbolFile(file, writeSymbolFile(lib.wide, lib.entries));
}

/** Start a new symbol file holding the clipboard. */
export async function newSymbolFile(file: string, section: string, name: string, clip: Clipboard, fallback: DcDrawing): Promise<void> {
  const record = clipboardRecord(clip, fallback);
  const wide = record.length > 12 && record[4] === 0x15;
  await saveSymbolFile(file, writeSymbolFile(wide, [{ section, name, record }]));
}

/** Delete a symbol. Returns false if the file has no such symbol. */
export async function deleteSymbol(file: string, section: string, name: string): Promise<boolean> {
  const lib = await entriesOf(file);
  const i = lib.entries.findIndex((e) => same(e.section, section) && same(e.name, name));
  if (i < 0) return false;
  lib.entries.splice(i, 1);
  await saveSymbolFile(file, writeSymbolFile(lib.wide, lib.entries));
  return true;
}

export async function renameSymbol(file: string, section: string, name: string, newSection: string, newName: string): Promise<boolean> {
  const lib = await entriesOf(file);
  const e = lib.entries.find((x) => same(x.section, section) && same(x.name, name));
  if (!e) return false;
  e.section = newSection;
  e.name = newName;
  await saveSymbolFile(file, writeSymbolFile(lib.wide, lib.entries));
  return true;
}

/** A symbol as clipboard contents; null if the file has no such symbol. */
export async function symbolClipboard(file: string, section: string, name: string): Promise<Clipboard | null> {
  const bytes = await loadSymbolFile(file);
  if (!bytes) throw new Error(`Can't open the symbol file ${file}`);
  const entry = readSymbolIndex(bytes).entries.find((e) => same(e.section, section) && same(e.name, name));
  if (!entry) return null;
  const s = readSymbol(bytes, entry);
  const picked = { entities: s.entities, fonts: s.fonts, base: symbolBasePoint(bytes, entry) };
  return { ...picked, source: picked };
}
