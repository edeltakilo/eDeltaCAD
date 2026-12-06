import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { DrawingDocument } from '../src/document';
import { readDrawing } from '../src/format/reader';
import { EntityType } from '../src/format/types';
import { DcApi, type MacroAppHost } from '../src/macro/dcapi';
import { parse } from '../src/macro/parser';
import { checkMacro, runMacro, type MacroUi } from '../src/macro/run';
import type { Rec } from '../src/macro/runtime';
import { Viewport } from '../src/render/viewport';
import { DEFAULT_DIM, DEFAULT_TEXT } from '../src/ui/toolbar';

const sample = (name: string) => readFileSync(`public/macros/${name}`, 'latin1');
const blank = () => new DrawingDocument(readDrawing(new Uint8Array(readFileSync('public/new/DEFAULT.DC'))), 'Sheet1', false);

/** A stand-in for the application: one window, a toolbar's settings, no screen. */
function fakeHost(doc: DrawingDocument) {
  const props = new Map<string, { color: number; lineType: number; lineWeight: number }>();
  for (const t of ['Select', 'Edit', 'View', 'Point', 'Line', 'Circle', 'Shapes', 'Text', 'Dimension', 'Spline', 'Macro']) props.set(t, { color: 0, lineType: 0, lineWeight: 1 });
  const toolbar = {
    props,
    toggles: new Map<string, boolean>([['temp', true]]),
    text: { ...DEFAULT_TEXT },
    dim: { ...DEFAULT_DIM },
    dimPrecision: 2,
    arrowsIn: true,
    pointWeight: 1,
    currentLayer: 0,
    render() {},
  };
  const view = new Viewport(doc.scale);
  view.width = 800;
  view.height = 600;
  const win = {
    doc,
    view,
    bookmarks: new Map(),
    viewAll() {
      view.fit(doc.bounds);
    },
    viewBox() {},
    centerOn() {},
    previous() {},
    setViewScale(s: number) {
      view.viewScale = s;
    },
    bookmark() {},
    updateTitle() {},
  };
  let copy = false;
  const host: MacroAppHost = {
    toolbar: toolbar as unknown as MacroAppHost['toolbar'],
    windows: () => [win as never],
    active: () => win as never,
    activate() {},
    basePoint: null,
    clipboard: null,
    refresh() {},
    newDrawing: async () => null,
    openDrawing: async () => null,
    closeWindow: async () => {},
    save: async () => true,
    print: async () => {},
    windowMode() {},
    readInput: (s) => Number(s),
    pickTolerance: () => 0.01,
    setCopyMode: (on) => (copy = on),
    copyMode: () => copy,
  };
  return { host, toolbar };
}

interface Run {
  doc: DrawingDocument;
  printed: string[];
  boxes: string[];
  error: { message: string; line: number } | null;
}

async function run(src: string, opts: { doc?: DrawingDocument; dialog?: (r: Rec) => number; input?: string } = {}): Promise<Run> {
  const doc = opts.doc ?? blank();
  const { host } = fakeHost(doc);
  const printed: string[] = [];
  const boxes: string[] = [];
  const ui: MacroUi = {
    msgbox: async (p) => {
      boxes.push(p);
      return 1;
    },
    inputbox: async () => opts.input ?? '',
    dialog: async (r) => opts.dialog?.(r) ?? -1,
    print: (s) => printed.push(s.replace(/[ \t]+/g, ' ').trim()),
    beep() {},
  };
  const dc = new DcApi(host, async () => {});
  const error = await runMacro(src, { ui, dc, frame: async () => {} }).done;
  return { doc, printed, boxes, error };
}

describe('BASIC language', () => {
  it('parses every sample macro', () => {
    for (const f of ['Airfoil', 'Barcode', 'Calendar', 'Dpermpnt', 'Findtext', 'Gears', 'Makegear', 'Objfindr', 'Parabola', 'Showprt', 'Spiral', 'Ungroup']) {
      expect(() => parse(sample(`${f}.bas`))).not.toThrow();
      expect(checkMacro(sample(`${f}.bas`))).toBeNull();
    }
  });

  it('runs loops, procedures, ByRef arguments and functions', async () => {
    const r = await run(`
Function Twice(ByVal n As Integer) As Integer
  Twice = n * 2
End Function
Sub Bump(x)
  x = x + 1
End Sub
Sub Main
  Dim total As Long, i As Integer
  For i = 1 To 10 Step 3
    total = total + Twice(i)
  Next i
  k = 5
  Bump k
  Print total; k
  s$ = "a"
  Do While Len(s$) < 4
    s$ = s$ & "b"
  Loop
  Print s$, UCase(Mid(s$, 2, 2))
  Select Case total
    Case 1 To 10: Print "small"
    Case Is > 40: Print "big"
    Case Else: Print "middle"
  End Select
End Sub`);
    expect(r.error).toBeNull();
    // 2*(1+4+7+10) = 44
    expect(r.printed).toEqual(['44 6', 'abbb BB', 'big']);
  });

  it('handles arrays, ReDim Preserve, user types and Format', async () => {
    const r = await run(`
Type Pt
  x As Double
  y As Double
End Type
Sub Main
  Dim a() As Integer
  ReDim a(3)
  a(3) = 7
  ReDim Preserve a(5)
  Dim p As Pt
  p.x = 1.5
  Print a(3); UBound(a); p.x; Format(3.14159, "0.00"); Format(5, "000")
  Print Str(12); Val("  3.5xyz"); Int(-2.5); Fix(-2.5); CInt(2.5); CInt(3.5); 7 \\ 2; 7 Mod 3
  Print Year(DateSerial(2001, 2, 3)); Chr(65); Asc("a"); InStr("hello", "l"); Left("abc", 2); Right("abc", 2)
End Sub`);
    expect(r.error).toBeNull();
    expect(r.printed).toEqual(['7 5 1.5 3.14005', '12 3.5 -3 -2 2 4 3 1', '2001 A 97 3 abbc']);
  });

  it('reports errors with their line', async () => {
    const r = await run('Sub Main\n  Dim a(2)\n  a(5) = 1\nEnd Sub');
    expect(r.error).toEqual({ line: 3, message: 'Subscript out of range' });
    expect(checkMacro('Sub Main\n  If x Then\nEnd Sub')?.line).toBeGreaterThan(0);
    expect(checkMacro('Sub Foo\nEnd Sub')?.message).toBe('The macro has no Sub Main');
  });

  it('catches errors with On Error', async () => {
    const r = await run(`
Sub Main
  On Error Resume Next
  x = 1 / 0
  Print Err.Number
  On Error GoTo handler
  y = CInt("abc")
  Print "not here"
  Exit Sub
handler:
  Print "caught "; Err.Number
End Sub`);
    expect(r.error).toBeNull();
    expect(r.printed).toEqual(['11', 'caught 13']);
  });

  it('shows message boxes and stops at End', async () => {
    const r = await run('Sub Main\n  MsgBox "Hello"\n  End\n  MsgBox "never"\nEnd Sub');
    expect(r.error).toBeNull();
    expect(r.boxes).toEqual(['Hello']);
  });
});

describe('DeltaCad macro functions', () => {
  it('Spiral draws one filled spline as one undo step', async () => {
    const r = await run(sample('Spiral.bas'));
    expect(r.error).toBeNull();
    const ents = r.doc.drawing.entities;
    expect(ents.length).toBe(1);
    expect(ents[0].type).toBe(EntityType.Spline);
    expect(ents[0].lineType).toBe(9);
    expect(r.doc.canUndo).toBe(true);
    r.doc.undo();
    expect(r.doc.drawing.entities.length).toBe(0);
    expect(r.doc.canUndo).toBe(false);
  });

  it('Gears makes six grouped gears and turns them', async () => {
    const r = await run(sample('Gears.bas'));
    expect(r.error).toBeNull();
    const d = r.doc.drawing;
    expect(d.groups.map((g) => g.name.text)).toEqual(['Gear1', 'Gear2', 'Gear3', 'Gear4', 'Gear5', 'Gear6']);
    const inserts = d.entities.filter((e) => e.type === EntityType.Insert);
    expect(inserts.length).toBe(6);
    // The first gear sits at the origin and has turned 75 times 5 degrees.
    const g1 = inserts.find((e) => e.type === EntityType.Insert && d.groups.find((g) => g.id === e.group)?.name.text === 'Gear1');
    if (g1?.type !== EntityType.Insert) throw new Error('no gear');
    expect(g1.x).toBeCloseTo(0, 6);
    expect(g1.y).toBeCloseTo(0, 6);
    expect(((g1.angle % 360) + 360) % 360).toBeCloseTo(375 % 360, 4);
  });

  it('Calendar fills a dialog record and draws a calendar', async () => {
    let seen: Rec | null = null;
    const r = await run(sample('Calendar.bas'), {
      dialog: (rec) => {
        seen = rec;
        rec.idd_year = '2024';
        return -1;
      },
    });
    expect(r.error).toBeNull();
    expect(seen!.$type.name).toBe('GetYearDialog');
    const texts = r.doc.drawing.entities.filter((e) => e.type === EntityType.Text).map((e) => ('text' in e ? e.text.text : ''));
    expect(texts.some((t) => /2024/.test(t))).toBe(true);
    expect(texts).toContain('January');
  });

  it('runs the other samples without errors', async () => {
    for (const f of ['Parabola', 'Airfoil', 'Barcode', 'Makegear']) {
      const r = await run(sample(`${f}.bas`), { dialog: () => -1, input: '1' });
      expect(r.error, f).toBeNull();
      expect(r.doc.drawing.entities.length, f).toBeGreaterThan(0);
    }
  });

  it('walks objects and reads their data', async () => {
    const r = await run(`
Sub Main
  dcSetLineParms dcRED, dcSOLID, dcTHICK
  dcCreateLine 0, 0, 2, 1
  dcCreateCircle 5, 5, 1
  dcSetTextParms dcBLUE, "Arial", "Bold", 0, 12, 8, 0, 0
  dcCreateText 1, 1, 0, "Hi"
  n = 0
  ot = dcGetFirstObject("")
  While ot <> dcNone
    n = n + 1
    If ot = dcLine Then
      dcGetLineData xa#, ya#, xb#, yb#, c&, lt&, lw&, layer$, arrow&
      Print xa#; ya#; xb#; yb#; c&; lw&; layer$
    ElseIf ot = dcCircle Then
      dcGetCircleData cx#, cy#, xa#, ya#, xb#, yb#, hr#, wr#, ang#, arrow&, c&, lt&, lw&, layer$
      Print cx#; cy#; hr#
    ElseIf ot = dcText Then
      dcGetTextData x#, y#, t$, xc#, xl#, a#, h#, w#, f$, st$, fl&, c&, layer$
      Print t$; " "; f$; " "; st$; fl&; c&
    End If
    ot = dcGetNextObject
  Wend
  Print n
  If dcSelectObjInBox(-1, -1, 3, 3) Then dcEraseSelObjs
  Print dcGetFirstObject("")
End Sub`);
    expect(r.error).toBeNull();
    expect(r.printed).toEqual(['0 0 2 1 1 2 default', '5 5 1', 'Hi Arial Bold 8 4', '3', '4']);
  });

  it('manages layers', async () => {
    const r = await run(`
Sub Main
  dcAddLayer "walls"
  dcSetCurrentLayer "walls"
  dcCreateLine 0, 0, 1, 1
  dcGetCurrentLayer l$
  Print l$; dcDoesLayerExist("walls"); dcGetNumberofLayers
  dcTurnLayerOff "default"
  Print dcIsLayerOn("default")
End Sub`);
    expect(r.error).toBeNull();
    expect(r.printed).toEqual(['wallsTrue 2', 'False']);
    expect(r.doc.drawing.entities[0].layer).toBe(1);
  });
});


describe('samples on a real drawing', () => {
  const house = () => new DrawingDocument(readDrawing(new Uint8Array(readFileSync('tests/fixtures/samples/HOUSE.DC'))), 'HOUSE.DC', true);
  for (const f of ['Objfindr', 'Findtext', 'Showprt', 'Ungroup', 'Dpermpnt']) {
    it(`${f} runs on HOUSE.DC`, async () => {
      const r = await run(sample(`${f}.bas`), { doc: house(), dialog: () => -1, input: 'a' });
      expect(r.error, JSON.stringify(r.error)).toBeNull();
    });
  }
});
