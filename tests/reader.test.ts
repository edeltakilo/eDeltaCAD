import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unwrap, wrap, DcFormatError } from '../src/format/container';
import { readDrawing } from '../src/format/reader';
import type { DcDrawing } from '../src/format/types';

const SAMPLES = join(__dirname, 'fixtures', 'samples');
const expected: Record<string, {
  version: number; top: number; groups: number; types: Record<string, number>;
  layers: string[]; fonts: string[]; texts: string[]; scale: number;
}> = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'expected.json'), 'utf8'));

const files = readdirSync(SAMPLES).filter((f) => f.toUpperCase().endsWith('.DC')).sort();
const load = (f: string) => new Uint8Array(readFileSync(join(SAMPLES, f)));

function typeCounts(d: DcDrawing): Record<string, number> {
  const c: Record<string, number> = {};
  for (const e of [...d.entities, ...d.groups.flatMap((g) => g.entities)]) c[e.type] = (c[e.type] ?? 0) + 1;
  return c;
}

describe('sample drawings', () => {
  it('has all 39 samples', () => {
    expect(files.length).toBe(39);
  });

  for (const f of files) {
    it(`reads ${f}`, () => {
      const d = readDrawing(load(f));
      const exp = expected[f];
      expect(d.version).toBe(exp.version);
      expect(d.entities.length).toBe(exp.top);
      expect(d.groups.length).toBe(exp.groups);
      expect(typeCounts(d)).toEqual(exp.types);
      expect(d.header.layers.map((l) => l.name.text)).toEqual(exp.layers);
      expect(d.header.fonts.map((x) => x.face.text)).toEqual(exp.fonts);
      expect(d.header.scale).toBe(exp.scale);
      const texts = d.entities.flatMap((e) => ('text' in e ? [e.text.text] : [])).slice(0, 3);
      expect(texts).toEqual(exp.texts);
    });
  }
});

describe('container', () => {
  it('re-wraps a payload that unwraps to the same bytes', () => {
    for (const f of files) {
      const { version, key, payload } = unwrap(load(f));
      const again = unwrap(wrap(version, key, payload));
      expect(again.version).toBe(version);
      expect(again.payload).toEqual(payload);
    }
  });

  it('splits large payloads into 150,000 byte blocks', () => {
    const payload = new Uint8Array(400000).map((_, i) => (i * 7) & 0xff);
    const key = new Uint8Array(77).map((_, i) => i * 3);
    const bytes = wrap(800, key, payload);
    expect(unwrap(bytes).payload).toEqual(payload);
  });

  it('rejects files that are not drawings', () => {
    expect(() => unwrap(new TextEncoder().encode('hello world'))).toThrow(DcFormatError);
  });
});

describe('specific drawings', () => {
  it('reads version 8 units and colours (DISK.DC)', () => {
    const d = readDrawing(load('DISK.DC'));
    expect(d.header.units?.text).toBe('Unknown Units');
    expect(d.header.palette).toHaveLength(32);
    expect(d.entities[0].color.kind).toBe('rgb');
  });

  it('resolves every symbol insert to a group (GEARS.DC)', () => {
    const d = readDrawing(load('GEARS.DC'));
    const ids = new Set(d.groups.map((g) => g.id));
    const inserts = [...d.entities, ...d.groups.flatMap((g) => g.entities)].filter((e) => e.type === 0x10);
    expect(inserts.length).toBe(90);
    for (const e of inserts) if (e.type === 0x10) expect(ids.has(e.group)).toBe(true);
  });
});
