/**
 * Edit Object (Edit tab, first button): DeltaCad's Edit Line, Edit Point,
 * Edit Circle, Edit Text, Edit Dim and Edit Shape dialogs, laid out from the
 * program's own resources. OK replaces the object with the edited one (one undo step).
 */
import type { DrawingDocument } from '../document';
import { formatLength } from '../edit/dims';
import { colorFor, fontIndexFor, makeArc, makeCircle, makeText, rectOf, sizeOf, withBounds } from '../edit/entities';
import type { DcColor, DcDrawing, DcEntity } from '../format/types';
import { EntityType } from '../format/types';
import { PALETTE_BGR } from '../format/writer';
import { DIM_NO_EXT_A, DIM_NO_EXT_B, DimType, dimensionGeometry, lineEndpoints, type Pt } from '../render/geometry';
import { objectArea, objectLength } from '../tools/dim';
import { circleOf } from '../tools/draw';
import { withEnds } from '../tools/modify';
import { ungroupInsert } from '../tools/select';
import { fmt, type CopiedProps, type ToolHost } from '../tools/tool';
import { confirmBox, messageBox } from './dialogs';
import { evaluateNumber } from './entry';
import { openResDialog, type ResDialog } from './resDialog';
import { DIM_PRECISIONS, LINE_TYPES, LINE_WEIGHTS } from './toolbarData';

const DEG = Math.PI / 180;
const FILL_TYPES = [...LINE_TYPES, 'Filled', 'Hatched'];

export function colorIndexOf(c: DcColor): number {
  if (c.kind === 'index') return c.value & 15;
  const i = PALETTE_BGR.indexOf(c.value);
  return i >= 0 ? i : 0;
}

/** Colour, line type, weight and layer controls shared by the Edit dialogs. */
class Common {
  constructor(
    private d: ResDialog,
    private drawing: DcDrawing,
    private e: DcEntity,
    private fill = false,
  ) {
    d.color = colorIndexOf(e.color);
    if (d.has(1306)) {
      const lt = e.lineType;
      d.options(1306, fill ? FILL_TYPES : LINE_TYPES, fill ? (lt <= 9 ? lt : 10) : Math.min(lt, LINE_TYPES.length - 1));
    }
    if (d.has(1307)) d.options(1307, LINE_WEIGHTS, e.lineWeight);
    if (d.has(1308)) d.options(1308, drawing.header.layers.map((l) => l.name.text), e.layer);
  }

  apply<T extends DcEntity>(e: T): T {
    const d = this.d;
    const out = { ...e };
    if (d.color !== colorIndexOf(this.e.color)) out.color = colorFor(this.drawing, d.color);
    if (this.d.has(1306)) {
      const sel = d.selected(1306);
      const orig = this.e.lineType;
      // Keep the hatch pattern when "Hatched" is still chosen.
      out.lineType = this.fill && sel === 10 ? (orig >= 10 ? orig : 10) : sel;
    }
    if (d.has(1307)) out.lineWeight = d.selected(1307);
    if (d.has(1308)) out.layer = d.selected(1308);
    return out;
  }
}

const num = (d: ResDialog, id: number) => evaluateNumber(d.text(id));
const setNum = (d: ResDialog, id: number, v: number) => d.setText(id, fmt(v));
const setPt = (d: ResDialog, ix: number, iy: number, p: Pt) => {
  setNum(d, ix, p.x);
  setNum(d, iy, p.y);
};
const getPt = (d: ResDialog, ix: number, iy: number): Pt => ({ x: num(d, ix), y: num(d, iy) });

/** Run the right Edit dialog for object `index`; resolves when it closes. */
export async function editObject(host: ToolHost, index: number): Promise<void> {
  const doc = host.doc;
  const e = doc.drawing.entities[index];
  if (!e) return;
  let result: DcEntity | DcEntity[] | null = null;
  const fail = (err: unknown) => {
    void messageBox(err instanceof Error ? err.message : String(err), 'DeltaCad', 'error');
    return true;
  };
  const run = async (key: string, setup: (d: ResDialog) => void, build: (d: ResDialog) => DcEntity | DcEntity[], onButton?: (id: number, d: ResDialog) => boolean | void) => {
    await openResDialog(key, setup, onButton, (d) => {
      try {
        result = build(d);
      } catch (err) {
        return fail(err);
      }
    });
  };
  const d0 = doc.drawing;
  switch (e.type) {
    case EntityType.Line: {
      let c: Common;
      await run(
        '1300',
        (d) => {
          c = new Common(d, d0, e);
          const [a, b] = lineEndpoints(e);
          setPt(d, 1301, 1302, a);
          setPt(d, 1303, 1304, b);
          const show = () => {
            try {
              const p = getPt(d, 1301, 1302);
              const q = getPt(d, 1303, 1304);
              d.setText(1309, `Length = ${fmt(Math.hypot(q.x - p.x, q.y - p.y))}`);
              d.setText(1310, `Angle = ${fmt((((Math.atan2(q.y - p.y, q.x - p.x) / DEG) % 360) + 360) % 360)}`);
            } catch {
              /* still typing */
            }
          };
          for (const id of [1301, 1302, 1303, 1304]) d.el(id).addEventListener('input', show);
          show();
          d.hide(1311);
          d.hide(1312);
          d.hide(1313);
        },
        (d) => withEnds(c.apply(e), getPt(d, 1301, 1302), getPt(d, 1303, 1304)),
      );
      break;
    }
    case EntityType.Point: {
      let c: Common;
      await run(
        '1400',
        (d) => {
          c = new Common(d, d0, e);
          d.options(1307, ['1', '2', '3', '4', '5'], Math.max(0, e.lineWeight - 1));
          setPt(d, 1401, 1402, { x: e.rect.x1, y: e.rect.y1 });
          d.setChecked(e.lineType ? 1403 : 1404, true);
        },
        (d) => {
          const p = getPt(d, 1401, 1402);
          const out = c.apply(e);
          return { ...out, lineType: d.checked(1403) ? 1 : 0, lineWeight: d.selected(1307) + 1, rect: { x1: p.x, y1: p.y, x2: p.x, y2: p.y }, rectRaw: undefined };
        },
      );
      break;
    }
    case EntityType.Ellipse:
    case EntityType.Arc: {
      const circle = circleOf(e);
      if (!circle) return void messageBox('Editing ellipses is not available yet.');
      let c: Common;
      const isArc = e.type === EntityType.Arc;
      await run(
        '1500',
        (d) => {
          c = new Common(d, d0, e, !isArc);
          setPt(d, 1501, 1502, circle.c);
          setNum(d, 1504, circle.r);
          d.hide(1503);
          d.hide(1310);
          d.root.querySelectorAll('.res-static').forEach((s) => {
            if (s.textContent === 'Angle') (s as HTMLElement).style.display = 'none';
          });
          if (isArc) {
            setPt(d, 1301, 1302, e.start);
            setPt(d, 1303, 1304, e.end);
          } else {
            for (const id of [1301, 1302, 1303, 1304]) d.hide(id);
            d.root.querySelectorAll('.res-static').forEach((s) => {
              if (/^(End A|End B|X|Y)$/.test(s.textContent ?? '')) (s as HTMLElement).style.display = 'none';
            });
          }
          d.hide(1311);
          d.hide(1312);
          d.hide(1313);
          d.hide(1803);
          d.setText(1309, `Length = ${fmt(objectLength(e, host))}`);
          d.setText(1802, isArc ? '' : `Area = ${fmt(objectArea(e, host))}`);
        },
        (d) => {
          const cen = getPt(d, 1501, 1502);
          const r = num(d, 1504);
          if (!(r > 0)) throw new Error('The radius must be greater than zero.');
          let ne: DcEntity;
          if (isArc) {
            const s = getPt(d, 1301, 1302);
            const f = getPt(d, 1303, 1304);
            ne = makeArc(d0, { color: 0, lineType: 0, lineWeight: 1, layer: e.layer }, cen, r, Math.atan2(s.y - cen.y, s.x - cen.x) / DEG, Math.atan2(f.y - cen.y, f.x - cen.x) / DEG);
          } else ne = makeCircle(d0, { color: 0, lineType: 0, lineWeight: 1, layer: e.layer }, cen, r);
          const out = c.apply({ ...ne, color: e.color, lineType: e.lineType, lineWeight: e.lineWeight, layer: e.layer, flags: e.flags });
          return withBounds(d0, out);
        },
      );
      break;
    }
    case EntityType.Text: {
      let c: Common;
      const font = d0.header.fonts[e.i1];
      const faces = [...new Set(['Arial', 'Times New Roman', 'Courier New', 'Verdana', ...d0.header.fonts.map((f) => f.face.text)])];
      const styles = ['Regular', 'Italic', 'Bold', 'Bold Italic'];
      await run(
        '1600',
        (d) => {
          c = new Common(d, d0, e);
          setPt(d, 1401, 1402, { x: e.x, y: e.y });
          const face = font?.face.text ?? 'Arial';
          d.options(1205, faces, faces.indexOf(face));
          const bold = (font?.logfont[4] ?? 400) >= 600;
          const italic = !!font?.logfont[5];
          d.options(1208, styles, (bold ? 2 : 0) + (italic ? 1 : 0));
          setNum(d, 1209, e.height);
          setNum(d, 1210, e.angle);
          d.setText(1601, e.text.text.replace(/\r\n/g, '\n'));
          setNum(d, 1211, e.charSpacing);
          setNum(d, 1212, e.lineSpacing);
          d.textFlags = e.textFlags;
          d.setChecked(3802, true);
          for (const id of [1229, 1602, 1803, 1808, 3801, 3802]) d.hide(id);
          hideLabels(d, /^(Width|Mirror)/);
          ctrlEnterNewLine(d);
        },
        (d) => {
          const text = d.text(1601);
          if (!text) throw new Error('The text cannot be empty.');
          const st = d.selected(1208);
          const f = { face: d.text(1205) ? faces[d.selected(1205)] : 'Arial', bold: st >= 2, italic: st % 2 === 1 };
          const { index: fi, fonts } = fontIndexFor(d0.header.fonts, f);
          pendingFonts = fonts;
          const at = getPt(d, 1401, 1402);
          const flags = (e.textFlags & ~0x7e) | (d.textFlags & 0x7e);
          const made = makeText(
            d0,
            { color: 0, lineType: 0, lineWeight: 0, layer: e.layer },
            at,
            { text, height: num(d, 1209), angle: num(d, 1210), font: f, flags, charSpacing: num(d, 1211), lineSpacing: num(d, 1212) },
            fi,
          );
          return c.apply({ ...made, color: e.color, flags: e.flags });
        },
      );
      break;
    }
    case EntityType.CText:
    case EntityType.SpText: {
      let c: Common;
      const curved = e.type === EntityType.CText;
      const font = d0.header.fonts[e.i1];
      const faces = [...new Set(['Arial', 'Times New Roman', 'Courier New', 'Verdana', ...d0.header.fonts.map((f) => f.face.text)])];
      const styles = ['Regular', 'Italic', 'Bold', 'Bold Italic'];
      let pts = e.type === EntityType.SpText ? e.points.map((p) => ({ ...p })) : [];
      const fillPts = (d: ResDialog) => {
        const sel = Math.max(0, d.selected(1801));
        d.options(1801, pts.map((p) => `${fmt(p.x)}, ${fmt(p.y)}`), sel);
        d.setText(1807, String(pts.length));
      };
      await run(
        curved ? '6200' : '7400',
        (d) => {
          c = new Common(d, d0, e);
          const face = font?.face.text ?? 'Arial';
          d.options(1205, faces, faces.indexOf(face));
          const bold = (font?.logfont[4] ?? 400) >= 600;
          d.options(1208, styles, (bold ? 2 : 0) + (font?.logfont[5] ? 1 : 0));
          d.setText(1601, e.text.text);
          if (e.type === EntityType.CText) {
            setPt(d, 1401, 1402, { x: e.geom[0], y: e.geom[1] });
            setNum(d, 1211, e.geom[2]);
            setNum(d, 6201, e.geom[3]);
            setNum(d, 1210, e.geom[4]);
            setNum(d, 1209, e.geom[5]);
            d.textFlags = e.i3;
          } else {
            setNum(d, 1211, e.geom[0]);
            setNum(d, 1209, e.geom[1]);
            d.textFlags = e.i2;
            fillPts(d);
            d.setText(1309, `Spline Length = ${fmt(objectLength(e, host))}`);
          }
          for (const id of [1602, 1803, 1808, 3801, 3802]) if (d.has(id)) d.hide(id);
          hideLabels(d, /^Mirror/);
          // Justification is for multi-line text only.
          d.hide(1228);
        },
        (d) => {
          const text = d.text(1601).replace(/\r?\n/g, ' ');
          if (!text) throw new Error('The text cannot be empty.');
          const st = d.selected(1208);
          const f = { face: d.text(1205) ? faces[d.selected(1205)] : 'Arial', bold: st >= 2, italic: st % 2 === 1 };
          const { index: fi, fonts } = fontIndexFor(d0.header.fonts, f);
          pendingFonts = fonts;
          const height = num(d, 1209);
          if (!(height > 0)) throw new Error('The height must be greater than zero.');
          const str = { text, raw: text + '\0' };
          if (e.type === EntityType.CText) {
            const r = num(d, 6201);
            if (!r) throw new Error('The radius cannot be zero.');
            const at = getPt(d, 1401, 1402);
            const flags = (e.i3 & ~0x1e) | (d.textFlags & 0x1e);
            return withBounds(d0, c.apply({ ...e, i1: fi, i3: flags, geom: [at.x, at.y, num(d, 1211), r, num(d, 1210), height], text: str, rectRaw: undefined }));
          }
          if (pts.length < 4) throw new Error('A spline needs at least four points.');
          const flags = (e.i2 & ~0x1e) | (d.textFlags & 0x1e);
          return withBounds(d0, c.apply({ ...e, i1: fi, i2: flags, geom: [num(d, 1211), height], points: pts, text: str, rectRaw: undefined }));
        },
        (id, d) => {
          if (curved) return true;
          const i = d.selected(1801);
          if (id === 1806 && i >= 0 && pts.length > 4) {
            pts = pts.filter((_, k) => k !== i);
            fillPts(d);
          } else if ((id === 1805 || id === 1804) && i >= 0) {
            void openResDialog(
              '1900',
              (p) => setPt(p, 1401, 1402, pts[i]),
              undefined,
              (p) => {
                try {
                  const q = getPt(p, 1401, 1402);
                  if (id === 1805) pts[i] = q;
                  else pts.splice(i + 1, 0, q);
                  fillPts(d);
                } catch (err) {
                  return fail(err);
                }
              },
            );
          }
          return true;
        },
      );
      break;
    }
    case EntityType.Dimension: {
      let c: Common;
      await run(
        '1700',
        (d) => {
          c = new Common(d, d0, e);
          const g = e.geom;
          setPt(d, 1702, 1704, { x: g[0], y: g[1] });
          setPt(d, 1701, 1703, { x: g[2], y: g[3] });
          setPt(d, 1706, 1705, { x: g[4], y: g[5] });
          d.setText(1601, e.text.text.replace(/\r\n/g, '\n'));
          setNum(d, 1209, g[6]);
          setNum(d, 1210, g[7]);
          setNum(d, 1709, g[8]);
          d.group([1717, 1718]);
          d.group([1719, 1720]);
          d.setChecked(e.lineWeight & DIM_NO_EXT_A ? 1718 : 1717, true);
          d.setChecked(e.lineWeight & DIM_NO_EXT_B ? 1720 : 1719, true);
          d.options(1708, DIM_PRECISIONS, host.dimSettings().precision);
          d.options(1205, ['Arial'], 0);
          d.options(1208, ['Regular'], 0);
          d.setChecked(906, true);
          for (const id of [1602, 905, 906, 1707, 1712]) d.hide(id);
          const linear = e.lineType <= DimType.AngledAngled;
          if (!linear) for (const id of [1717, 1718, 1719, 1720, 1721, 1722, 1724, 1725, 1709, 1711]) d.hide(id);
        },
        (d) => {
          const g = [...e.geom];
          const A = getPt(d, 1702, 1704);
          const B = getPt(d, 1701, 1703);
          const T = getPt(d, 1706, 1705);
          [g[0], g[1], g[2], g[3], g[4], g[5]] = [A.x, A.y, B.x, B.y, T.x, T.y];
          g[6] = num(d, 1209);
          g[7] = num(d, 1210);
          g[8] = num(d, 1709);
          let text = d.text(1601);
          // Re-measure a linear dimension whose ends moved but whose number was left alone.
          const linear = e.lineType <= DimType.AngledAngled;
          if (linear && text === e.text.text.replace(/\r\n/g, '\n')) {
            const before = dimensionGeometry(e.geom);
            const after = dimensionGeometry(g);
            const v0 = Math.hypot(before.dimB.x - before.dimA.x, before.dimB.y - before.dimA.y);
            const v1 = Math.hypot(after.dimB.x - after.dimA.x, after.dimB.y - after.dimA.y);
            if (Math.abs(v0 - v1) > 1e-9) text = formatLength(v1, d.selected(1708)).text;
          }
          let flags = e.lineWeight & ~(DIM_NO_EXT_A | DIM_NO_EXT_B);
          if (linear && d.checked(1718)) flags |= DIM_NO_EXT_A;
          if (linear && d.checked(1720)) flags |= DIM_NO_EXT_B;
          const dims = dimensionGeometry(g);
          const rect = rectOf([A, B, T, ...(linear ? [dims.dimA, dims.dimB] : [])]);
          const out = c.apply(e);
          return {
            ...out,
            lineType: e.lineType,
            lineWeight: flags,
            flags: /\\\\FR\(/.test(text) ? 1 : 0,
            geom: g,
            i2: text.split('\n').length,
            text: { text, raw: text + '\0' },
            rect,
            rectRaw: undefined,
            size: sizeOf(rect),
          };
        },
      );
      break;
    }
    case EntityType.Shape: {
      let c: Common;
      let pts = e.points.map((p) => ({ ...p }));
      const fill = (d: ResDialog) => {
        const sel = Math.max(0, d.selected(1801));
        d.options(
          1801,
          pts.map((p) => `${fmt(p.x)}, ${fmt(p.y)}`),
          sel,
        );
        d.setText(1807, String(pts.length));
      };
      await run(
        '1800',
        (d) => {
          c = new Common(d, d0, e, true);
          fill(d);
          d.setText(1309, `Length = ${fmt(objectLength(e, host))}`);
          d.setText(1802, `Area = ${fmt(objectArea(e, host))}`);
          d.hide(1803);
          d.hide(1808);
        },
        () => {
          if (pts.length < 2) throw new Error('A shape needs at least two points.');
          const rect = rectOf(pts);
          return { ...c.apply(e), points: pts, rect, rectRaw: undefined, size: sizeOf(rect) };
        },
        (id, d) => {
          const i = d.selected(1801);
          if (id === 1806 && i >= 0 && pts.length > 2) {
            pts = pts.filter((_, k) => k !== i);
            fill(d);
          } else if ((id === 1805 || id === 1804) && i >= 0) {
            const base = pts[i];
            void openResDialog(
              '1900',
              (p) => setPt(p, 1401, 1402, base),
              undefined,
              (p) => {
                try {
                  const q = getPt(p, 1401, 1402);
                  if (id === 1805) pts[i] = q;
                  else pts.splice(i + 1, 0, q);
                  fill(d);
                } catch (err) {
                  return fail(err);
                }
              },
            );
          }
          return true;
        },
      );
      break;
    }
    case EntityType.Insert: {
      const g = d0.groups.find((x) => x.id === e.group);
      let c: Common;
      let ungroup = false;
      let newName: string | null = null;
      await run(
        '3800',
        (d) => {
          c = new Common(d, d0, e);
          setPt(d, 1401, 1402, { x: e.x, y: e.y });
          d.setText(3803, g?.name.text ?? '');
          setNum(d, 3804, e.scale);
          setNum(d, 1310, e.angle);
          for (const id of [3801, 3802, 3805, 10062]) d.hide(id);
          d.root.querySelectorAll('.res-static').forEach((s) => {
            if (s.textContent === 'Mirror') (s as HTMLElement).style.display = 'none';
          });
        },
        (d) => {
          const at = getPt(d, 1401, 1402);
          const scale = num(d, 3804);
          if (!(scale > 0)) throw new Error('The scale must be greater than zero.');
          const name = d.text(3803).trim();
          if (g && name && name !== g.name.text) {
            if (d0.groups.some((x) => x !== g && x.name.text.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a group named ${name}.`);
            newName = name;
          }
          if (ungroup) return ungroupInsert(d0, e);
          return withBounds(d0, { ...c.apply(e), x: at.x, y: at.y, scale, angle: num(d, 1310) });
        },
        (id, d) => {
          if (id !== 3806) return true;
          void confirmBox('Are you sure you want to ungroup this object?').then((a) => {
            if (a !== 'yes') return;
            ungroup = true;
            (d.el(1) as HTMLButtonElement).click();
          });
          return true;
        },
      );
      if (newName && g) pendingGroups = d0.groups.map((x) => (x === g ? { ...x, name: { text: newName!, raw: newName! } } : x));
      break;
    }
    default:
      await messageBox('Editing this kind of object is not available yet.');
      return;
  }
  if (result) {
    const ents = [...doc.drawing.entities];
    const parts = Array.isArray(result) ? result : [result];
    ents.splice(index, 1, ...parts);
    commitEdit(doc, ents);
  }
}

function hideLabels(d: ResDialog, re: RegExp): void {
  d.root.querySelectorAll('.res-static').forEach((s) => {
    if (re.test(s.textContent ?? '')) (s as HTMLElement).style.display = 'none';
  });
}

/** Ctrl+Enter starts a new line in the text box, as the dialogs say. */
function ctrlEnterNewLine(d: ResDialog): void {
  d.el<HTMLTextAreaElement>(1601).addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.ctrlKey) {
      ev.preventDefault();
      const t = ev.target as HTMLTextAreaElement;
      t.setRangeText('\n', t.selectionStart, t.selectionEnd, 'end');
    }
  });
}

let pendingFonts: DcDrawing['header']['fonts'] | undefined;
let pendingGroups: DcDrawing['groups'] | undefined;

function commitEdit(doc: DrawingDocument, ents: DcEntity[]): void {
  doc.commit('Edit Object', ents, { fonts: pendingFonts, groups: pendingGroups });
  pendingFonts = undefined;
  pendingGroups = undefined;
}


/** The Copy Properties dialog, filled from the object picked first. */
export async function copyPropertiesDialog(drawing: DcDrawing, from: DcEntity): Promise<CopiedProps | null> {
  let out: CopiedProps | null = null;
  const linear = from.type !== EntityType.Text && from.type !== EntityType.Dimension && from.type !== EntityType.Point;
  const r = await openResDialog(
    '5400',
    (d) => {
      d.options(1306, FILL_TYPES, from.lineType <= 9 ? from.lineType : 10);
      d.options(1307, LINE_WEIGHTS, linear ? from.lineWeight : 1);
      d.options(1308, drawing.header.layers.map((l) => l.name.text), from.layer);
      d.color = colorIndexOf(from.color);
      d.setChecked(5401, linear);
      d.setChecked(5402, linear);
      d.setChecked(5403, true);
      d.setChecked(5404, true);
      for (let id = 5405; id <= 5414; id++) d.hide(id);
      for (const id of [1403, 1404, 1205, 1208, 1209, 1201, 1202, 1203, 1204, 1213, 1211, 1212, 905, 906, 1707, 1228]) d.hide(id);
      d.root.querySelectorAll('.res-static').forEach((s) => {
        if (/^(Name|Style|Height|Insertion Point|Justification|Extra Inter|In\/Out)/.test(s.textContent ?? '')) (s as HTMLElement).style.display = 'none';
      });
    },
    undefined,
    (d) => {
      const lt = d.selected(1306);
      out = {
        lineType: d.checked(5401) ? (lt === 10 && from.lineType >= 10 ? from.lineType : lt) : undefined,
        lineWeight: d.checked(5402) ? d.selected(1307) : undefined,
        layer: d.checked(5403) ? d.selected(1308) : undefined,
        color: d.checked(5404) ? d.color : undefined,
      };
    },
  );
  return r === 'ok' ? out : null;
}

