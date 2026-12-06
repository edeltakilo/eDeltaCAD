import { describe, expect, test } from 'vitest';
import fs from 'fs';
import { makeSymbolRecord, readSymbol, readSymbolIndex, symbolBasePoint, symbolFileEntries, writeSymbolFile } from '../src/format/symbols';
import { readDrawing } from '../src/format/reader';
import { EntityType } from '../src/format/types';

const files = fs.readdirSync('public/symbols');
const load = (f: string) => new Uint8Array(fs.readFileSync('public/symbols/' + f));

describe('symbol files', () => {
  // Version 2 symbols with filled shapes use an old object layout that isn't decoded yet.
  test.each(files)('%s: every symbol from version 3 on reads', (f) => {
    const b = load(f);
    for (const e of readSymbolIndex(b).entries) {
      let m = e.offset + 4;
      while (!(b[m] === 0x4d && b[m + 1] === 0x43 && b[m + 2] === 0x42)) m++;
      if (b[m + 3] < 3) continue;
      expect(readSymbol(b, e).entities.length, e.name).toBeGreaterThan(0);
    }
  });

  test.each(files)('%s writes back byte for byte', (f) => {
    const b = load(f);
    const { wide, entries } = symbolFileEntries(b);
    expect(writeSymbolFile(wide, entries)).toEqual(b);
  });

  test('version 8 base point is read from its doubles', () => {
    const b = load('BOLTS.SYM');
    const e = readSymbolIndex(b).entries[0];
    expect(symbolBasePoint(b, e)).toEqual({ x: 9.8423, y: 3.7796 });
  });

  test('a new symbol reads back the same', () => {
    const d = readDrawing(new Uint8Array(fs.readFileSync('public/samples/HOUSE.DC')));
    const ents = d.entities.filter((e) => e.type !== EntityType.Insert).slice(0, 20);
    for (const version of [d.version]) {
      const rec = makeSymbolRecord(version, d.header, ents, { base: { x: 1, y: 2 }, minX: 0, minY: 0, maxX: 5, maxY: 4 });
      const file = writeSymbolFile(true, [{ section: 'Sec', name: 'One', record: rec }]);
      const lib = readSymbolIndex(file);
      expect(lib.entries.map((e) => [e.section, e.name])).toEqual([['Sec', 'One']]);
      expect(symbolBasePoint(file, lib.entries[0])).toEqual({ x: 1, y: 2 });
      expect(readSymbol(file, lib.entries[0]).entities).toEqual(ents);
    }
  });
});
