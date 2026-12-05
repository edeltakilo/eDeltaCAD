import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unwrap } from '../src/format/container';
import { readDrawing } from '../src/format/reader';
import { encodePayload, writeDrawing } from '../src/format/writer';

const SAMPLES = join(__dirname, 'fixtures', 'samples');
const files = readdirSync(SAMPLES).sort();
const load = (f: string) => new Uint8Array(readFileSync(join(SAMPLES, f)));

describe('writer', () => {
  for (const f of files) {
    it(`writes ${f} back byte for byte`, () => {
      const bytes = load(f);
      const { payload } = unwrap(bytes);
      const d = readDrawing(bytes);
      expect(Buffer.from(encodePayload(d)).equals(Buffer.from(payload))).toBe(true);
      const again = readDrawing(writeDrawing(d));
      expect(again.version).toBe(d.version);
      expect(Buffer.from(unwrap(writeDrawing(d)).payload).equals(Buffer.from(payload))).toBe(true);
    });
  }

  it('saves edited text and layer names', () => {
    for (const f of ['CALC.DC', 'DISK.DC']) {
      const d = readDrawing(load(f));
      const t = d.entities.find((e) => e.type === 0x04);
      if (!t || t.type !== 0x04) throw new Error('no text');
      t.text = { text: 'Hello, wörld', raw: t.text.raw };
      d.header.layers[0].name = { text: 'renamed layer', raw: d.header.layers[0].name.raw };
      const back = readDrawing(writeDrawing(d));
      const t2 = back.entities.find((e) => e.type === 0x04);
      expect(t2 && 'text' in t2 ? t2.text.text : '').toBe('Hello, wörld');
      expect(back.header.layers[0].name.text).toBe('renamed layer');
    }
  });

  it('saves moved geometry', () => {
    const d = readDrawing(load('DISK.DC'));
    const line = d.entities.find((e) => e.type === 0x01)!;
    line.rect = { x1: 1.25, y1: 2.5, x2: 3.75, y2: -1 };
    const back = readDrawing(writeDrawing(d));
    const l2 = back.entities[d.entities.indexOf(line)];
    expect(l2.rect.x1).toBeCloseTo(1.25);
    expect(l2.rect.y1).toBeCloseTo(2.5);
    expect(l2.rect.x2).toBeCloseTo(3.75);
    expect(l2.rect.y2).toBeCloseTo(-1);
  });
});
