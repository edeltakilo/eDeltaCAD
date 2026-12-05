import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { DrawingDocument, layerIsOn, setLayerOn } from '../src/document';
import { DEFAULT_GRID, snapToGrid } from '../src/ui/grid';
import {
  applySim,
  makeArc,
  makeCircle,
  makeLine,
  makePoint,
  makeShape,
  makeText,
  fontIndexFor,
  mirrorAcross,
  objectPoints,
  rotationAbout,
  scaleAbout,
  transformEntity,
  translation,
  type NewProps,
} from '../src/edit/entities';
import { readDrawing } from '../src/format/reader';
import { EntityType, type DcEntity } from '../src/format/types';
import { PALETTE_BGR, writeDrawing } from '../src/format/writer';
import { lineEndpoints } from '../src/render/geometry';
import { circumcenter, threePointArc } from '../src/tools/draw';
import * as Draw from '../src/tools/draw';
import * as Sel from '../src/tools/select';
import * as Dim from '../src/tools/dim';
import * as Mod from '../src/tools/modify';
import { formatAngle, formatLength } from '../src/edit/dims';
import { buildContext, entityPrimitives } from '../src/render/geometry';
import type { ToolHost } from '../src/tools/tool';
import { evaluateNumber, parseEntry } from '../src/ui/entry';
import { readSymbol, readSymbolIndex } from '../src/format/symbols';
import { exportDxb, exportDxf, importDxb, importDxf } from '../src/format/exchange';
import { bsplineToBezier, sampleBspline } from '../src/format/dxf';
import { drawingPrimitives, primitiveBounds } from '../src/render/geometry';
import { MARGIN, isLandscape, layoutRegion, newRegion, regionsOf } from '../src/ui/printing';

const load = (name: string) => readDrawing(new Uint8Array(readFileSync(`tests/fixtures/samples/${name}`)));
const props: NewProps = { color: 1, lineType: 0, lineWeight: 1, layer: 0 };
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe('data entry', () => {
  it('reads numbers, pairs and expressions', () => {
    expect(parseEntry('1,2')).toEqual([1, 2]);
    expect(parseEntry(' -1.5 , .25 ')).toEqual([-1.5, 0.25]);
    expect(evaluateNumber('2*(3+4)')).toBe(14);
    expect(evaluateNumber('2^3')).toBe(8);
    expect(evaluateNumber('2**3')).toBe(8);
    expect(evaluateNumber('sqr(3)')).toBe(9);
    expect(evaluateNumber('rtd(arctan(1))')).toBeCloseTo(45, 9);
    expect(evaluateNumber('sin(dtr(30))')).toBeCloseTo(0.5, 9);
  });

  it('reads feet, inches and fractions as the help file shows', () => {
    expect(evaluateNumber(`2' 5"`)).toBe(29);
    expect(evaluateNumber(`3' 6 1/2`)).toBe(42.5);
    expect(evaluateNumber(`1'3 1/2"`)).toBe(15.5);
    expect(evaluateNumber('6 1/2')).toBe(6.5);
    expect(evaluateNumber('7/16')).toBe(0.4375);
  });

  it('clamps to plus or minus 100000 and uses ; with a decimal comma', () => {
    expect(evaluateNumber('1e9')).toBe(100000);
    expect(parseEntry('1,5;2', true)).toEqual([1.5, 2]);
  });

  it('rejects junk', () => {
    expect(() => parseEntry('abc')).toThrow();
    expect(() => parseEntry('1,')).toThrow();
    expect(() => parseEntry('(1')).toThrow();
  });
});

describe('new entities', () => {
  it('stores lines like DeltaCad: normalised rect plus direction flags', () => {
    const d = load('HOUSE.DC');
    for (const [a, b] of [
      [{ x: 0, y: 0 }, { x: 2, y: 1 }],
      [{ x: 2, y: 1 }, { x: 0, y: 0 }],
      [{ x: 0, y: 1 }, { x: 2, y: 0 }],
      [{ x: 1, y: 0 }, { x: 1, y: 3 }],
    ]) {
      const e = makeLine(d, props, a, b);
      expect(e.rect.x1).toBeLessThanOrEqual(e.rect.x2);
      expect(e.rect.y1).toBeGreaterThanOrEqual(e.rect.y2);
      const ends = lineEndpoints(e);
      const same = (ends[0].x === a.x && ends[0].y === a.y) || (ends[0].x === b.x && ends[0].y === b.y);
      expect(same).toBe(true);
      expect(e.size).toBe(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
    }
  });

  it('uses palette indices in version 7 files and RGB in version 8', () => {
    expect(makePoint(load('HOUSE.DC'), props, { x: 0, y: 0 }).color).toEqual({ kind: 'index', value: 1 });
    expect(makePoint(load('DEFAULT.DC'), props, { x: 0, y: 0 }).color).toEqual({ kind: 'rgb', value: 0x0000ff });
  });

  it('survives a save and reopen in both file versions', () => {
    for (const name of ['HOUSE.DC', 'DEFAULT.DC']) {
      const d = load(name);
      const font = { face: 'Arial', bold: true, italic: false };
      const { index, fonts } = fontIndexFor(d.header.fonts, font);
      d.header.fonts = fonts;
      const added: DcEntity[] = [
        makeLine(d, props, { x: 0, y: 0 }, { x: 3, y: 4 }),
        makeCircle(d, props, { x: 1, y: 1 }, 2),
        makeArc(d, props, { x: 0, y: 0 }, 1, 0, 90),
        makeText(d, props, { x: 1, y: 2 }, { text: 'Hello', height: 12, angle: 0, font }, index),
      ];
      d.entities = [...d.entities, ...added];
      const back = readDrawing(writeDrawing(d));
      const tail = back.entities.slice(-4);
      expect(tail.map((e) => e.type)).toEqual([EntityType.Line, EntityType.Ellipse, EntityType.Arc, EntityType.Text]);
      expect(lineEndpoints(tail[0])).toEqual([{ x: 0, y: 0 }, { x: 3, y: 4 }]);
      const t = tail[3] as Extract<DcEntity, { type: 4 }>;
      expect(t.text.text).toBe('Hello');
      expect(t.height).toBeCloseTo(12, 6);
      expect(back.header.fonts[t.i1].face.text).toBe('Arial');
      expect(back.header.fonts[t.i1].logfont[4]).toBe(700);
    }
  });

  it('lists object points for snapping', () => {
    const d = load('HOUSE.DC');
    const arc = makeArc(d, props, { x: 0, y: 0 }, 1, 0, 90);
    const pts = objectPoints(arc, d);
    close(pts[0], { x: 1, y: 0 });
    close(pts[1], { x: 0, y: 1 });
    close(pts[2], { x: 0, y: 0 });
  });
});

describe('geometry helpers', () => {
  it('finds circle centres and three-point arcs', () => {
    close(circumcenter({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })!, { x: 0, y: 0 });
    const ccw = threePointArc({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })!;
    expect(ccw.a0).toBeCloseTo(0, 6);
    expect(ccw.a1).toBeCloseTo(180, 6);
    const cw = threePointArc({ x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 })!;
    expect(cw.a0).toBeCloseTo(180, 6);
    expect(cw.a1).toBeCloseTo(360, 6);
  });

  it('rotates, scales and mirrors points', () => {
    close(applySim(rotationAbout({ x: 1, y: 1 }, 90), { x: 2, y: 1 }), { x: 1, y: 2 });
    close(applySim(scaleAbout({ x: 1, y: 1 }, 2), { x: 2, y: 1 }), { x: 3, y: 1 });
    close(applySim(mirrorAcross({ x: 0, y: 0 }, { x: 1, y: 1 }), { x: 2, y: 0 }), { x: 0, y: 2 });
    close(applySim(mirrorAcross({ x: 0, y: 1 }, { x: 5, y: 1 }), { x: 2, y: 3 }), { x: 2, y: -1 });
  });
});

describe('transforming entities', () => {
  const d = load('HOUSE.DC');

  it('moves every entity of every sample without breaking a save', () => {
    for (const name of ['HOUSE.DC', 'DISK.DC', 'VALVE.DC', 'BIKE.DC', 'GEARS.DC', 'FLOW.DC']) {
      const s = load(name);
      const moved = s.entities.map((e) => transformEntity(s, e, translation(1.5, -2)));
      moved.forEach((e, i) => {
        const o = s.entities[i];
        expect(e.type).toBe(o.type);
        expect(e.rect.x1).toBeCloseTo(o.rect.x1 + 1.5, 3);
        expect(e.rect.y2).toBeCloseTo(o.rect.y2 - 2, 3);
      });
      s.entities = moved;
      expect(readDrawing(writeDrawing(s)).entities.length).toBe(moved.length);
    }
  });

  it('rotates, scales and mirrors every entity of the samples and still saves', () => {
    for (const name of ['HOUSE.DC', 'DISK.DC', 'VALVE.DC', 'BIKE.DC', 'GEARS.DC', 'FLOW.DC', 'CLOCK.DC', 'COW.DC']) {
      const s = load(name);
      for (const m of [rotationAbout({ x: 1, y: 2 }, 33), scaleAbout({ x: 0, y: 0 }, 1.7), mirrorAcross({ x: 0, y: 0 }, { x: 1, y: 2 })]) {
        const out = s.entities.map((e) => transformEntity(s, e, m));
        for (const e of out) for (const v of [e.rect.x1, e.rect.y1, e.rect.x2, e.rect.y2, e.size]) expect(Number.isFinite(v)).toBe(true);
        const back = readDrawing(writeDrawing({ ...s, entities: out }));
        expect(back.entities.length).toBe(out.length);
      }
    }
  });

  it('turns a box into a four-sided shape when rotated off the axes', () => {
    const box: DcEntity = { ...makeLine(d, props, { x: 0, y: 0 }, { x: 2, y: 1 }), type: EntityType.Box, flags: 0 };
    expect(transformEntity(d, box, rotationAbout({ x: 0, y: 0 }, 90)).type).toBe(EntityType.Box);
    const turned = transformEntity(d, box, rotationAbout({ x: 0, y: 0 }, 30));
    expect(turned.type).toBe(EntityType.Shape);
  });

  it('keeps arcs counter-clockwise when mirrored', () => {
    const arc = makeArc(d, props, { x: 0, y: 0 }, 1, 0, 90) as Extract<DcEntity, { type: 9 }>;
    const m = transformEntity(d, arc, mirrorAcross({ x: 0, y: 0 }, { x: 0, y: 1 })) as typeof arc;
    close(m.start, { x: 0, y: 1 });
    close(m.end, { x: -1, y: 0 });
    expect(m.angle).toBe(90);
  });

  it('scales circles and lines about a point', () => {
    const c = transformEntity(d, makeCircle(d, props, { x: 1, y: 0 }, 1), scaleAbout({ x: 0, y: 0 }, 2));
    expect(c.rect).toEqual({ x1: 0, y1: 2, x2: 4, y2: -2 });
  });
});

/** A tool host without a window, for driving tools in tests. */
function fakeHost(doc: DrawingDocument): ToolHost & { messages: string[] } {
  return {
    doc,
    win: undefined as never,
    messages: [],
    props: () => props,
    textSettings: () => ({ font: { face: 'Arial', bold: false, italic: false }, height: 12, angle: 0, flags: 16, charSpacing: 0, lineSpacing: 0 }),
    dimSettings: () => ({
      precision: 2,
      arrowsIn: true,
      font: { face: 'Arial', bold: false, italic: false },
      height: 10,
      diameterSuffix: ' DIA',
      radiusSuffix: ' R',
    }),
    copyMode: () => false,
    basePoint: null,
    lastPoint: null,
    refresh() {},
    message(t: string) {
      this.messages.push(t);
    },
    startCommand() {},
    askText: async () => null,
    editObject: async () => {},
    copyProperties: async () => ({ color: 3, layer: 0 }),
  };
}

describe('tools', () => {
  it('Line makes a line from two points and Enter repeats the last offset', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Draw.LineTool(fakeHost(doc));
    t.point({ x: 0, y: 0 });
    t.point({ x: 1, y: 2 });
    t.point({ x: 5, y: 5 });
    t.enter();
    expect(doc.drawing.entities.length).toBe(2);
    expect(lineEndpoints(doc.drawing.entities[1])).toEqual([{ x: 5, y: 5 }, { x: 6, y: 7 }]);
    expect(doc.modified).toBe(true);
  });

  it('Line takes a typed length (feet, inches, fractions) toward the cursor', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Draw.LineTool(fakeHost(doc));
    t.point({ x: 1, y: 1 });
    t.preview({ x: 1, y: -5 }); // cursor straight below
    expect(t.number(evaluateNumber(`2' 6 1/2"`))).toBe(true);
    expect(lineEndpoints(doc.drawing.entities[0])).toEqual([{ x: 1, y: 1 }, { x: 1, y: 1 - 30.5 }].sort((p, q) => p.x - q.x || q.y - p.y));
    t.point({ x: 0, y: 0 });
    t.preview({ x: 3, y: 4 });
    t.number(10);
    const [a, b] = lineEndpoints(doc.drawing.entities[1]);
    close(a, { x: 0, y: 0 });
    close(b, { x: 6, y: 8 });
  });

  it('Circle takes a typed radius; undo and redo swap the drawing back and forth', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Draw.CircleTool(fakeHost(doc));
    t.point({ x: 1, y: 1 });
    expect(t.number(2)).toBe(true);
    expect(doc.drawing.entities[0].rect).toEqual({ x1: -1, y1: 3, x2: 3, y2: -1 });
    doc.undo();
    expect(doc.drawing.entities.length).toBe(0);
    doc.redo();
    expect(doc.drawing.entities.length).toBe(1);
  });

  it('Polygon closes on Enter', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Draw.PolyPointTool(fakeHost(doc), 'polygon');
    for (const p of [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }]) t.point(p);
    t.enter();
    const e = doc.drawing.entities[0];
    expect(e.type).toBe(EntityType.Shape);
  });

  it('Select picks by box, Move moves the selection, Erase removes it', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const host = fakeHost(doc);
    const line = new Draw.LineTool(host);
    line.point({ x: 0, y: 0 });
    line.point({ x: 1, y: 0 });
    line.point({ x: 5, y: 5 });
    line.point({ x: 6, y: 5 });
    const sel = new Sel.SelectTool(host);
    sel.point({ x: -1, y: -1 }, { ctrl: false, shift: false });
    sel.point({ x: 2, y: 1 }, { ctrl: false, shift: false });
    expect([...doc.selection]).toEqual([0]);
    const move = new Sel.MoveTool(host);
    move.point({ x: 0.5 + 1, y: 2 }); // base is the selection centre (0.5, 0)
    expect(lineEndpoints(doc.drawing.entities[0])).toEqual([{ x: 1, y: 2 }, { x: 2, y: 2 }]);
    move.enter();
    expect(lineEndpoints(doc.drawing.entities[0])).toEqual([{ x: 2, y: 4 }, { x: 3, y: 4 }]);
    Sel.eraseSelection(host);
    expect(doc.drawing.entities.length).toBe(1);
  });

  it('hit testing finds the object under the cursor', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('Line', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 10, y: 0 })]);
    doc.add('Circle', [makeCircle(doc.drawing, props, { x: 5, y: 5 }, 1)]);
    expect(doc.hits.hit({ x: 3, y: 0.05 }, 0.1)).toBe(0);
    expect(doc.hits.hit({ x: 6, y: 5 }, 0.1)).toBe(1);
    expect(doc.hits.hit({ x: 5, y: 5 }, 0.1)).toBe(null);
  });
});

describe('dimensions', () => {
  it('writes lengths the way DeltaCad does for each precision', () => {
    expect(formatLength(2.4, 2).text).toBe('2.40');
    expect(formatLength(13.2, 1).text).toBe('13.2');
    expect(formatLength(3.5, 5).text).toBe('3 \\\\FR(1/2)');
    expect(formatLength(117, 11).text).toBe(`9'-9"`);
    expect(formatLength(11, 11).text).toBe('11"');
    expect(formatLength(72, 11).text).toBe(`6'-0"`);
    expect(formatLength(30.25, 13)).toEqual({ text: `2'-6 \\\\FR(1/4)\\\\FR(")`, fractional: true });
    expect(formatLength(30.5, 16).text).toBe(`2'-6 \\\\FR(1/2)\\\\FR(")`);
    expect(formatAngle(59.4, 11)).toBe('59°');
  });

  it('Horizontal dimension stores its kind, angles and text, and survives save and reopen', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Dim.LinearDimTool(fakeHost(doc), 'horizontal');
    t.point({ x: 0, y: 0 });
    t.point({ x: 2, y: 1 });
    t.point({ x: 1, y: 3 });
    const e = doc.drawing.entities[0];
    expect(e.type).toBe(EntityType.Dimension);
    if (e.type !== EntityType.Dimension) return;
    expect(e.lineType).toBe(0);
    expect(e.text.text).toBe('2.00');
    expect(e.geom).toEqual([0, 0, 2, 1, 1, 3, 10, 0, 90]);
    for (const v of [700, 800]) {
      const again = readDrawing(writeDrawing({ ...doc.drawing, version: v }));
      const r = again.entities[0];
      expect(r.type).toBe(EntityType.Dimension);
      if (r.type !== EntityType.Dimension) continue;
      expect(r.lineType).toBe(0);
      expect(r.text.text).toBe('2.00');
      expect(r.geom.map((x) => +x.toFixed(4))).toEqual([0, 0, 2, 1, 1, 3, 10, 0, 90]);
    }
  });

  it('Vertical and angled dimensions measure along their own direction', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const h = fakeHost(doc);
    const v = new Dim.LinearDimTool(h, 'vertical');
    v.point({ x: 0, y: 0 });
    v.point({ x: 2, y: 1.5 });
    v.point({ x: -1, y: 1 });
    const a = new Dim.LinearDimTool(h, 'angled');
    a.point({ x: 0, y: 0 });
    a.point({ x: 3, y: 4 });
    expect(a.picksObjects()).toBe(true);
    expect(a.number(Math.atan2(4, 3) * (180 / Math.PI))).toBe(true);
    a.point({ x: 0, y: 2 });
    const p = new Dim.LinearDimTool(h, 'pointToPoint');
    p.point({ x: 0, y: 0 });
    p.point({ x: 1, y: 1 });
    p.point({ x: 0, y: 1 });
    const texts = doc.drawing.entities.map((e) => (e.type === EntityType.Dimension ? [e.lineType, e.text.text] : null));
    expect(texts).toEqual([
      [1, '1.50'],
      [2, '5.00'],
      [2, '1.41'],
    ]);
  });

  it('Diameter, radius, angle, arc length and area dimensions', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [
      makeCircle(doc.drawing, props, { x: 0, y: 0 }, 1),
      makeLine(doc.drawing, props, { x: 10, y: 0 }, { x: 20, y: 0 }),
      makeLine(doc.drawing, props, { x: 10, y: 0 }, { x: 15, y: 5 }),
      makeArc(doc.drawing, props, { x: 0, y: 10 }, 2, 0, 90),
    ]);
    const h = fakeHost(doc);
    const dia = new Dim.CircleDimTool(h, true);
    dia.object(0);
    dia.point({ x: 3, y: 0 });
    const rad = new Dim.CircleDimTool(h, false);
    rad.object(0);
    rad.point({ x: 0, y: 3 });
    const ang = new Dim.AngleDimTool(h);
    ang.object(1, { x: 19, y: 0 });
    ang.object(2, { x: 14, y: 4 });
    ang.point({ x: 14, y: 2 });
    const arc = new Dim.ArcLengthDimTool(h);
    arc.object(3);
    arc.point({ x: 3, y: 13 });
    const area = new Dim.MeasureDimTool(h, true);
    area.object(0, { x: 1, y: 0 });
    area.point({ x: 2, y: 2 });
    area.point({ x: 3, y: 2 });
    const dims = doc.drawing.entities.slice(4);
    expect(dims.map((e) => (e.type === EntityType.Dimension ? [e.lineType, e.text.text] : null))).toEqual([
      [5, '2.00 DIA'],
      [6, '1.00 R'],
      [7, '45.00°'],
      [9, '3.14'],
      [11, '3.14'],
    ]);
    // Every kind draws without trouble and puts its text where it was placed.
    const bc = buildContext(doc.drawing);
    for (const e of dims) {
      const prims = entityPrimitives(e, bc);
      expect(prims.some((p) => p.kind === 'text')).toBe(true);
      expect(prims.some((p) => p.kind === 'stroke')).toBe(true);
    }
  });

  it('Text pointer arrow asks for its text after the three points', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const t = new Dim.LeaderDimTool(fakeHost(doc), false);
    t.point({ x: 0, y: 0 });
    t.point({ x: 1, y: 1 });
    t.point({ x: 2, y: 1 });
    expect(t.takesText()).toBe(true);
    t.text('Weld here');
    const e = doc.drawing.entities[0];
    expect(e.type === EntityType.Dimension && [e.lineType, e.text.text]).toEqual([4, 'Weld here']);
  });
});

describe('edit tab', () => {
  const ends = (e: DcEntity) => lineEndpoints(e).map((p) => ({ x: +p.x.toFixed(6), y: +p.y.toFixed(6) }));

  it('Corner trims and extends two lines to meet, keeping the picked sides', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    // A horizontal line crossing past x=5, and a vertical line that stops short of y=0.
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 8, y: 0 }), makeLine(doc.drawing, props, { x: 5, y: 2 }, { x: 5, y: 6 })]);
    const t = new Mod.CornerTool(fakeHost(doc), 'corner');
    t.object(0, { x: 1, y: 0 });
    t.object(1, { x: 5, y: 4 });
    expect(ends(doc.drawing.entities[0])).toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }]);
    expect(ends(doc.drawing.entities[1])).toEqual([{ x: 5, y: 6 }, { x: 5, y: 0 }]);
    expect(doc.drawing.entities[0].color).toEqual(doc.drawing.entities[1].color);
  });

  it('Chamfer cuts the corner by the typed length and Enter reuses it', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 5, y: 0 }), makeLine(doc.drawing, props, { x: 5, y: 0 }, { x: 5, y: 5 })]);
    const t = new Mod.CornerTool(fakeHost(doc), 'chamfer');
    t.object(0, { x: 1, y: 0 });
    t.object(1, { x: 5, y: 4 });
    expect(t.number(1)).toBe(true);
    const e = doc.drawing.entities;
    expect(e.length).toBe(3);
    expect(ends(e[0])).toEqual([{ x: 0, y: 0 }, { x: 4, y: 0 }]);
    expect(ends(e[2])).toEqual([{ x: 4, y: 0 }, { x: 5, y: 1 }]);
  });

  it('Radius fillets two lines with a tangent arc', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 5, y: 0 }), makeLine(doc.drawing, props, { x: 5, y: 0 }, { x: 5, y: 5 })]);
    const t = new Mod.CornerTool(fakeHost(doc), 'radius');
    t.object(0, { x: 1, y: 0 });
    t.object(1, { x: 5, y: 4 });
    t.number(2);
    const [l1, l2, arc] = doc.drawing.entities;
    expect(ends(l1)).toEqual([{ x: 0, y: 0 }, { x: 3, y: 0 }]);
    expect(ends(l2)).toEqual([{ x: 5, y: 5 }, { x: 5, y: 2 }]);
    expect(arc.type).toBe(EntityType.Arc);
    if (arc.type !== EntityType.Arc) return;
    close(arc.center, { x: 3, y: 2 });
    close(arc.start, { x: 3, y: 0 });
    close(arc.end, { x: 5, y: 2 });
  });

  it('Corner works on a shape by turning it into lines first', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeShape(doc.drawing, props, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }])]);
    const t = new Mod.CornerTool(fakeHost(doc), 'chamfer');
    t.object(0, { x: 2, y: 0 });
    t.object(1, { x: 4, y: 2 });
    t.number(1);
    const lines = doc.drawing.entities.filter((e) => e.type === EntityType.Line);
    expect(lines.length).toBe(5);
  });

  it('Split cuts a line and a circle in two; Slide and Move Point move one end', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 4, y: 0 }), makeCircle(doc.drawing, props, { x: 10, y: 0 }, 1)]);
    const h = fakeHost(doc);
    const s = new Mod.SplitTool(h);
    s.object(0, { x: 1, y: 0 });
    s.point({ x: 1, y: 0.2 });
    s.object(2, { x: 11, y: 0 });
    s.point({ x: 11, y: 0 });
    const e = doc.drawing.entities;
    expect(e.length).toBe(4);
    expect(ends(e[0])).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }]);
    expect(ends(e[1])).toEqual([{ x: 1, y: 0 }, { x: 4, y: 0 }]);
    expect(e[2].type).toBe(EntityType.Arc);
    const slide = new Mod.SlideTool(h);
    slide.object(1, { x: 3.9, y: 0 });
    expect(slide.number(5)).toBe(true);
    expect(ends(doc.drawing.entities[1])).toEqual([{ x: 1, y: 0 }, { x: 6, y: 0 }]);
    const mp = new Mod.MovePointTool(h);
    mp.object(0, { x: 0.1, y: 0 });
    mp.point({ x: 0, y: 3 });
    expect(ends(doc.drawing.entities[0])).toEqual([{ x: 0, y: 3 }, { x: 1, y: 0 }]);
  });
});

describe('copy properties', () => {
  it('copies colour and layer to each object clicked after the first', async () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 1, y: 0 }), makeLine(doc.drawing, { ...props, color: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })]);
    const t = new Mod.CopyPropertiesTool(fakeHost(doc));
    t.object(0);
    await Promise.resolve();
    await Promise.resolve();
    t.object(1);
    const c = doc.drawing.entities[1].color;
    expect(c.kind === 'index' ? c.value : PALETTE_BGR.indexOf(c.value)).toBe(3);
  });
});

describe('groups and symbols', () => {
  it('Group makes one insert at the base point; ungroup puts the objects back where they were', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    doc.add('t', [makeLine(doc.drawing, props, { x: 0, y: 0 }, { x: 2, y: 0 }), makeCircle(doc.drawing, props, { x: 1, y: 1 }, 0.5)]);
    const h = fakeHost(doc);
    doc.selection = new Set([0, 1]);
    const g = new Sel.GroupTool(h);
    g.text('');
    expect(doc.drawing.groups.map((x) => x.name.text)).toContain('Group1');
    expect(doc.drawing.entities.length).toBe(1);
    const ins = doc.drawing.entities[0];
    expect(ins.type).toBe(EntityType.Insert);
    const back = Sel.ungroupInsert(doc.drawing, ins);
    expect(lineEndpoints(back[0]).map((p) => ({ x: +p.x.toFixed(6), y: +p.y.toFixed(6) }))).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }]);
    expect(back[1].rect).toEqual(doc.drawing.groups[doc.drawing.groups.length - 1].entities[1].rect && back[1].rect);
    // The drawing with its new group saves and reopens.
    const again = readDrawing(writeDrawing(doc.drawing));
    expect(again.groups.some((x) => x.name.text === 'Group1')).toBe(true);
  });

  it("reads DeltaCad's symbol libraries", () => {
    const bytes = new Uint8Array(readFileSync('public/symbols/DEFAULT.SYM'));
    const lib = readSymbolIndex(bytes);
    expect(lib.entries.length).toBe(19);
    expect(lib.entries[0]).toMatchObject({ section: 'Arrow', name: 'Down' });
    const s = readSymbol(bytes, lib.entries[0]);
    expect(s.version).toBe(400);
    expect(s.entities.length).toBe(7);
    const doors = new Uint8Array(readFileSync('public/symbols/DOORS.SYM'));
    const dl = readSymbolIndex(doors);
    expect(readSymbol(doors, dl.entries[0]).entities.length).toBeGreaterThan(0);
  });
});

describe('text', () => {
  const at = { x: 1, y: 2 };

  it('wraps multi-line text to the width and stores the margin as the width', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const h = fakeHost(doc);
    const t = new Draw.MultiTextTool(h);
    t.point!(at);
    expect(t.number!(1)).toBe(true);
    t.text!('Now is the time for all good men to come to the aid of their country');
    const e = doc.drawing.entities[doc.drawing.entities.length - 1];
    expect(e.type).toBe(EntityType.Text);
    if (e.type !== EntityType.Text) return;
    expect(e.width).toBe(1);
    expect(e.i2).toBeGreaterThan(2);
    expect(e.text.text.split('\r\n').length).toBe(e.i2);
  });

  it('places the text box from the insertion point flags', () => {
    const d = load('DEFAULT.DC');
    const font = { face: 'Arial', bold: false, italic: false };
    const left = makeText(d, props, at, { text: 'Hello', height: 12, angle: 0, font, flags: 16 }, 0);
    const centre = makeText(d, props, at, { text: 'Hello', height: 12, angle: 0, font, flags: 2 | 8 }, 0);
    expect(left.rect.x1).toBeCloseTo(at.x, 6);
    expect((centre.rect.x1 + centre.rect.x2) / 2).toBeCloseTo(at.x, 6);
    expect((centre.rect.y1 + centre.rect.y2) / 2).toBeCloseTo(at.y, 6);
  });

  it('curved text follows its circle and survives save and reopen', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const h = fakeHost(doc);
    const t = new Draw.CurvedTextTool(h);
    t.point!(at);
    t.point!({ x: 1, y: 0 }); // centre 2 below: radius 2, angle 0
    t.text!('DeltaCad');
    const e = doc.drawing.entities[doc.drawing.entities.length - 1];
    expect(e.type).toBe(EntityType.CText);
    if (e.type !== EntityType.CText) return;
    expect(e.geom[3]).toBeCloseTo(2, 9);
    expect(e.geom[4]).toBeCloseTo(0, 9);
    const prims = entityPrimitives(e, buildContext(doc.drawing));
    expect(prims[0].kind).toBe('pathText');
    // Every point of the path is on the circle around (1, 0).
    if (prims[0].kind === 'pathText') for (const p of prims[0].path) expect(Math.hypot(p.x - 1, p.y)).toBeCloseTo(2, 6);
    const again = readDrawing(writeDrawing(doc.drawing));
    const r = again.entities[again.entities.length - 1];
    expect(r.type === EntityType.CText && r.geom[3]).toBeCloseTo(2, 4);
    expect(r.type === EntityType.CText && r.text.text).toBe('DeltaCad');
  });

  it('spline text and parallel spline text', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const h = fakeHost(doc);
    const t = new Draw.SplineTextTool(h);
    for (const p of [{ x: -1, y: 0.5 }, { x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1.5, y: 0 }]) t.point!(p);
    t.enter!();
    expect(t.takesText!()).toBe(true);
    t.text!('Worlds Easiest CAD Program');
    const n = doc.drawing.entities.length;
    const e = doc.drawing.entities[n - 1];
    expect(e.type).toBe(EntityType.SpText);
    if (e.type !== EntityType.SpText) return;
    expect(e.points.length).toBe(10);
    const p = new Draw.ParallelSplineTextTool(h);
    p.object!(n - 1);
    expect(p.number!(0.25)).toBe(true);
    p.text!('Second line');
    const q = doc.drawing.entities[n];
    expect(q.type).toBe(EntityType.SpText);
    if (q.type !== EntityType.SpText) return;
    expect(Math.hypot(q.points[0].x - e.points[0].x, q.points[0].y - e.points[0].y)).toBeCloseTo(0.25, 6);
    const again = readDrawing(writeDrawing(doc.drawing));
    expect(again.entities.filter((x) => x.type === EntityType.SpText).length).toBe(2);
  });
});

describe('layers and grid', () => {
  it('keeps one on/off bit per layer, as DeltaCad does', () => {
    const d = load('HOUSE.DC');
    expect(d.header.ints8[0] & 3).toBe(3);
    let on = setLayerOn(d.header.ints8, 1, false);
    expect(layerIsOn(on, 0)).toBe(true);
    expect(layerIsOn(on, 1)).toBe(false);
    on = setLayerOn(on, 200, true);
    expect(on[6]).toBe(1 << 8);
  });

  it('hides objects on layers that are off, and undoes layer changes', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const s = doc.layerState;
    doc.commitLayers('New layer', { layers: [...s.layers, { flags: 1, name: { text: 'two', raw: 'two' } }], layersOn: setLayerOn(s.layersOn, 1, true), currentLayer: 1 });
    doc.add('t', [makeLine(doc.drawing, { ...props, layer: 1 }, { x: 0, y: 0 }, { x: 1, y: 1 })]);
    expect(doc.prims.length).toBeGreaterThan(0);
    doc.commitLayers('Off', { ...doc.layerState, layersOn: setLayerOn(doc.layerState.layersOn, 1, false) });
    expect(doc.prims.length).toBe(0);
    expect(doc.snapPoints.length).toBe(0);
    doc.undo();
    expect(doc.prims.length).toBeGreaterThan(0);
    doc.undo();
    doc.undo();
    expect(doc.drawing.header.layers.length).toBe(1);
    expect(doc.drawing.header.currentLayer).toBe(0);
  });

  it('snaps to X/Y and isometric grids', () => {
    const g = { ...DEFAULT_GRID, bx: 0.1 };
    expect(snapToGrid({ x: 0.42, y: 0.13 }, g, 1)).toEqual({ x: 0.35, y: 0.25 });
    expect(snapToGrid({ x: 1, y: 1 }, g, 4)).toEqual({ x: 1.1, y: 1 });
    const iso = { ...DEFAULT_GRID, isometric: true };
    const p = snapToGrid({ x: 0.13, y: 0.24 }, iso, 1);
    expect(p.x).toBeCloseTo(0.125, 9);
    expect(p.y).toBeCloseTo(0.25, 9);
  });
});

describe('drawing options', () => {
  it('header changes are one undo step', () => {
    const doc = new DrawingDocument(load('DEFAULT.DC'), 'Sheet1', false);
    const before = doc.drawing.header.scale;
    doc.commitHeader('Drawing scale', { scale: 48, settingsA: 0.25 });
    expect(doc.drawing.header.scale).toBe(48);
    expect(doc.settings.arrowLength).toBe(0.25);
    doc.undo();
    expect(doc.drawing.header.scale).toBe(before);
    doc.redo();
    expect(doc.drawing.header.scale).toBe(48);
    const again = readDrawing(writeDrawing(doc.drawing));
    expect(again.header.scale).toBe(48);
  });
});

describe('printing', () => {
  const letter = { name: 'Letter', w: 8.5, h: 11 };
  const house = () => new DrawingDocument(load('HOUSE.DC'), 'HOUSE', false);
  it('scale 0 fits the region on one sheet', () => {
    const doc = house();
    const v = { ...regionsOf(doc)[0], scale: 0 };
    const job = layoutRegion(doc, v, letter)!;
    expect(job.centers).toHaveLength(1);
    const r = v.rect;
    const pw = (isLandscape(v) ? 11 : 8.5) - 2 * MARGIN;
    const ph = (isLandscape(v) ? 8.5 : 11) - 2 * MARGIN;
    expect(job.unitsPerInch).toBeCloseTo(Math.max(Math.abs(r.x2 - r.x1) / pw, Math.abs(r.y2 - r.y1) / ph));
  });
  it('a fixed scale tiles sheets around the region centre', () => {
    const doc = house();
    const v = { ...regionsOf(doc)[0], scale: doc.scale / 2 };
    const job = layoutRegion(doc, v, letter)!;
    expect(job.cols * job.rows).toBe(job.centers.length);
    expect(job.centers.length).toBeGreaterThan(1);
    const cx = job.centers.reduce((s, c) => s + c.x, 0) / job.centers.length;
    expect(cx).toBeCloseTo((v.rect.x1 + v.rect.x2) / 2);
  });
  it('an all-zero rect prints every object on the print layers', () => {
    const doc = house();
    const v = newRegion('all');
    expect(layoutRegion(doc, v, letter)).not.toBeNull();
    const none = { ...v, ints: [0, 0, 0, 0, 0, 0, 0, 0] };
    expect(layoutRegion(doc, none, letter)).toBeNull();
  });
  it('print regions save with the drawing', () => {
    const doc = house();
    const views = [...regionsOf(doc), newRegion('third')];
    doc.commitHeader('Print region', { views });
    const again = readDrawing(writeDrawing(doc.drawing));
    expect(again.header.views.map((v) => v.name.text)).toContain('third');
  });
});

describe('DXF and DXB', () => {
  const template = () => load('DEFAULT.DC');
  const bounds = (d: ReturnType<typeof load>) => primitiveBounds(drawingPrimitives(d))!;
  it('reads the objects of a DXF file', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '0', 'LAYER', '2', 'WALLS', '70', '0', '62', '1', '6', 'CONTINUOUS', '0', 'LAYER', '2', 'HIDE', '70', '0', '62', '-3', '6', 'HIDDEN', '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '2', 'BOLT', '70', '0', '10', '0', '20', '0', '0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '40', '5', '0', 'ENDBLK', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '8', 'WALLS', '62', '256', '10', '0', '20', '0', '11', '100', '21', '0',
      '0', 'ARC', '8', '0', '10', '50', '20', '50', '40', '10', '50', '0', '51', '90',
      '0', 'LWPOLYLINE', '8', 'HIDE', '90', '3', '70', '0', '10', '0', '20', '10', '42', '1', '10', '20', '20', '10', '10', '20', '20', '40',
      '0', 'SPLINE', '8', '0', '70', '8', '71', '3', '72', '8', '73', '4', '40', '0', '40', '0', '40', '0', '40', '0', '40', '1', '40', '1', '40', '1', '40', '1',
      '10', '0', '20', '0', '10', '10', '20', '20', '10', '20', '20', '20', '10', '30', '20', '0',
      '0', 'MTEXT', '8', '0', '10', '5', '20', '60', '40', '2.5', '71', '1', '1', '{\\fArial|b1;Hello}\\PWorld',
      '0', 'INSERT', '8', '0', '2', 'BOLT', '10', '70', '20', '20', '41', '2', '42', '2',
      '0', 'INSERT', '8', '0', '2', 'BOLT', '10', '90', '20', '20', '41', '1', '42', '3',
      '0', 'HATCH', '8', '0', '2', 'SOLID', '70', '1', '91', '1', '92', '2', '72', '0', '73', '1', '93', '3', '10', '0', '20', '-10', '10', '10', '20', '-10', '10', '5', '20', '-20', '97', '0',
      '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\n');
    const { drawing: d } = importDxf(new TextEncoder().encode(dxf), template());
    const types = d.entities.map((e) => e.type);
    expect(types.filter((t) => t === EntityType.Line)).toHaveLength(2); // the line and the polyline's straight segment
    expect(types.filter((t) => t === EntityType.Arc)).toHaveLength(2); // the arc and the bulge
    expect(types).toContain(EntityType.Spline);
    expect(types).toContain(EntityType.Text);
    expect(types).toContain(EntityType.Insert); // uniform insert as a group
    expect(types).toContain(EntityType.Ellipse); // non-uniform insert exploded: circle becomes an ellipse
    const fill = d.entities.find((e) => e.type === EntityType.Shape)!;
    expect(fill.lineType).toBe(9);
    expect(d.groups.map((g) => g.name.text)).toEqual(['BOLT']);
    expect(d.header.units?.text).toBe('Millimeters');
    expect(d.header.layers.map((l) => l.name.text)).toEqual(['default', 'WALLS', 'HIDE']);
    expect(layerIsOn(d.header.ints8, 2)).toBe(false);
    const line = d.entities.find((e) => e.type === EntityType.Line && e.layer === 1)!;
    expect(line.color).toEqual({ kind: 'rgb', value: 0x0000ff }); // layer colour red, stored as BGR
    const hidden = d.entities.find((e) => e.layer === 2)!;
    expect(hidden.lineType).toBe(1);
    const text = d.entities.find((e) => e.type === EntityType.Text) as Extract<DcEntity, { type: 0x04 }>;
    expect(text.text.text).toBe('Hello\r\nWorld');
    const spline = d.entities.find((e) => e.type === EntityType.Spline) as Extract<DcEntity, { type: 0x0e }>;
    expect(spline.points).toHaveLength(4);
  });
  it('round-trips a drawing through DXF', () => {
    const house = load('HOUSE.DC');
    const bytes = exportDxf(house);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('AC1009');
    expect(text).toContain('\r\nborder\r\n');
    const { drawing: back } = importDxf(bytes, template());
    const a = bounds(house);
    const b = bounds(back);
    expect(b.minX).toBeCloseTo(a.minX, 0);
    expect(b.maxX).toBeCloseTo(a.maxX, 0);
    expect(b.maxY).toBeCloseTo(a.maxY, 0);
    expect(back.entities.length).toBeGreaterThan(house.entities.length / 2);
    expect(back.entities.some((e) => e.type === EntityType.Text)).toBe(true);
    // The imported drawing saves and reopens.
    expect(readDrawing(writeDrawing(back)).entities.length).toBe(back.entities.length);
  });
  it('round-trips geometry through DXB', () => {
    const d = load('BRACKET.DC');
    const { drawing: back } = importDxb(exportDxb(d), template());
    const a = bounds(d);
    const b = bounds(back);
    expect(b.minX).toBeCloseTo(a.minX, 2);
    expect(b.maxY).toBeCloseTo(a.maxY, 2);
  });
  it('converts clamped B-splines to Bezier chains', () => {
    const ctrl = [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 0 }, { x: 6, y: 1 }];
    const knots = [0, 0, 0, 0, 0.5, 1, 1, 1, 1];
    const bez = bsplineToBezier(3, knots, ctrl)!;
    expect(bez).toHaveLength(7);
    const samples = sampleBspline(3, knots, ctrl, null, 4);
    expect(bez[3].x).toBeCloseTo(samples[samples.length >> 1].x, 6);
    expect(bez[3].y).toBeCloseTo(samples[samples.length >> 1].y, 6);
  });
});

describe('DWG', () => {
  it('imports a DWG file through LibreDWG and the DXF reader', async () => {
    const { LibreDwg } = await import('@mlightcad/libredwg-web');
    const lib = await LibreDwg.create(`${process.cwd()}/node_modules/@mlightcad/libredwg-web/wasm`);
    const dwg = readFileSync('tests/fixtures/dwg/example_2018.dwg');
    const dxf = lib.dwg_write_dxf(dwg.buffer.slice(dwg.byteOffset, dwg.byteOffset + dwg.byteLength));
    expect(dxf).not.toBeNull();
    const { drawing } = importDxf(dxf!, load('DEFAULT.DC'));
    expect(drawing.entities.length).toBeGreaterThan(50);
    expect(drawing.header.layers.map((l) => l.name.text)).toContain('Tavolo 3');
    expect(drawing.entities.some((e) => e.type === EntityType.Text)).toBe(true);
  });
});
