/**
 * DXF (Drawing Exchange Format) reading and writing.
 *
 * The reader takes ASCII DXF from any AutoCAD release (R12 to current) and
 * returns plain CAD objects. The writer produces AutoCAD R12 DXF (AC1009), the
 * version every CAD program reads.
 */
import { ACI_RGB, rgbToAci } from './aci';
import {
  INSUNITS,
  insunitsFor,
  type CadBlock,
  type CadDrawing,
  type CadEntity,
  type CadLayer,
  type CadProps,
  type CadShape,
  type CadVertex,
  type Pt,
} from './cad';
import { decodeCp1252 } from './cp1252';
import { bezierPoints } from '../render/geometry';

const DEG = Math.PI / 180;

export class DxfError extends Error {}

// ---------------------------------------------------------------- reading

interface Pair {
  code: number;
  value: string;
}

/** Decode a DXF file's bytes: UTF-8 when valid (R2007 and later), else Windows-1252. */
export function decodeDxfBytes(bytes: Uint8Array): string {
  if (bytes.length > 22 && new TextDecoder('latin1').decode(bytes.subarray(0, 22)).startsWith('AutoCAD Binary DXF')) {
    throw new DxfError('Binary DXF files are not supported. Save the file as ASCII DXF and try again.');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return decodeCp1252(bytes);
  }
}

function pairsOf(text: string): Pair[] {
  const lines = text.split(/\r?\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) throw new DxfError(`This is not a DXF file (line ${i + 1}).`);
    out.push({ code, value: lines[i + 1] });
  }
  return out;
}

/** One entity's group codes. */
class Rec {
  constructor(
    readonly type: string,
    readonly pairs: Pair[],
  ) {}
  str(code: number, def = ''): string {
    const p = this.pairs.find((q) => q.code === code);
    return p ? p.value.trim() : def;
  }
  raw(code: number): string | undefined {
    return this.pairs.find((q) => q.code === code)?.value;
  }
  num(code: number, def = 0): number {
    const p = this.pairs.find((q) => q.code === code);
    const v = p ? parseFloat(p.value) : NaN;
    return Number.isFinite(v) ? v : def;
  }
  all(code: number): number[] {
    return this.pairs.filter((q) => q.code === code).map((q) => parseFloat(q.value));
  }
  pt(code: number): Pt {
    return { x: this.num(code), y: this.num(code + 10) };
  }
}

/** Split a section's pairs into records at each group code 0. */
function records(pairs: Pair[], from: number, to: number): Rec[] {
  const out: Rec[] = [];
  let i = from;
  while (i < to) {
    if (pairs[i].code !== 0) {
      i++;
      continue;
    }
    const type = pairs[i].value.trim().toUpperCase();
    let j = i + 1;
    while (j < to && pairs[j].code !== 0) j++;
    out.push(new Rec(type, pairs.slice(i + 1, j)));
    i = j;
  }
  return out;
}

/** Turn %%d, %%p, %%c and \U+XXXX into their characters. */
export function decodeDxfText(s: string): string {
  return s
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\M\+\d([0-9A-Fa-f]{4})/g, '?')
    .replace(/%%(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/%%([dDpPcCuUoO%])/g, (_, c: string) => ({ d: '°', p: '±', c: 'Ø', '%': '%' } as Record<string, string>)[c.toLowerCase()] ?? '');
}

/** Plain text of an MTEXT string: paragraphs become line breaks, formatting codes are dropped. */
export function mtextPlain(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{' || c === '}') continue;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = s[i + 1];
    if (n === undefined) break;
    if (n === 'P') {
      out += '\n';
      i++;
    } else if (n === '~') {
      out += ' ';
      i++;
    } else if (n === '\\' || n === '{' || n === '}') {
      out += n;
      i++;
    } else if ('LlOoKkNX'.includes(n)) i++;
    else if (n === 'S') {
      const end = s.indexOf(';', i);
      const frac = s.slice(i + 2, end < 0 ? s.length : end);
      out += frac.replace(/[\^#]/, '/');
      i = end < 0 ? s.length : end;
    } else if (n === 'U' && s[i + 2] === '+') {
      out += String.fromCharCode(parseInt(s.slice(i + 3, i + 7), 16));
      i += 6;
    } else {
      // \f, \F, \H, \W, \Q, \T, \A, \C, \c, \p ... run to the next ';'.
      const end = s.indexOf(';', i);
      i = end < 0 ? s.length : end;
    }
  }
  return decodeDxfText(out);
}

export function readDxf(text: string): CadDrawing {
  const pairs = pairsOf(text);
  const sections = new Map<string, [number, number]>();
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code === 0 && pairs[i].value.trim() === 'SECTION' && pairs[i + 1]?.code === 2) {
      const name = pairs[i + 1].value.trim().toUpperCase();
      let j = i + 2;
      while (j < pairs.length && !(pairs[j].code === 0 && pairs[j].value.trim() === 'ENDSEC')) j++;
      sections.set(name, [i + 2, j]);
      i = j;
    }
  }
  if (!sections.has('ENTITIES')) throw new DxfError('This DXF file has no ENTITIES section.');
  const drawing: CadDrawing = { layers: [], blocks: [], entities: [] };

  const header = sections.get('HEADER');
  if (header) {
    for (let i = header[0]; i < header[1]; i++) {
      if (pairs[i].code === 9 && pairs[i].value.trim() === '$DIMSCALE') {
        const v = parseFloat(pairs[i + 1]?.value ?? '');
        if (v > 0 && v !== 1) drawing.scale = v;
      }
      if (pairs[i].code === 9 && pairs[i].value.trim() === '$INSUNITS') {
        const u = INSUNITS[parseInt(pairs[i + 1]?.value ?? '0', 10)];
        if (u) {
          drawing.unitsPerInch = u.perInch;
          drawing.unitsName = u.name;
        }
      }
    }
  }

  const styles = new Map<string, { font: string; bold: boolean; italic: boolean }>();
  const tables = sections.get('TABLES');
  if (tables) {
    for (const r of records(pairs, tables[0], tables[1])) {
      if (r.type === 'LAYER') {
        const color = r.num(62, 7);
        const layer: CadLayer = {
          name: r.str(2, '0'),
          color: r.raw(420) !== undefined ? r.num(420) & 0xffffff : aciRgb(Math.abs(color)),
          on: color >= 0 && !(r.num(70) & 1),
          lineType: r.str(6, 'CONTINUOUS'),
        };
        drawing.layers.push(layer);
      } else if (r.type === 'STYLE') {
        const name = r.str(2);
        const file = r.str(3);
        const face = r.str(1000) || styleFace(name, file);
        styles.set(name.toUpperCase(), { font: face, bold: /BOLD|bd\.ttf$/i.test(name + ' ' + file), italic: /ITALIC|i\.ttf$/i.test(name + ' ' + file) });
      }
    }
  }

  const reader = new EntityReader(styles);
  const blocks = sections.get('BLOCKS');
  if (blocks) {
    const recs = records(pairs, blocks[0], blocks[1]);
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      if (r.type !== 'BLOCK') continue;
      let j = i + 1;
      while (j < recs.length && recs[j].type !== 'ENDBLK') j++;
      const name = r.str(2) || r.str(3);
      // Paper space and model space layout blocks hold nothing to draw.
      if (!/^\*(model|paper)_space/i.test(name)) {
        const block: CadBlock = { name, base: r.pt(10), entities: reader.read(recs.slice(i + 1, j)) };
        drawing.blocks.push(block);
      }
      i = j;
    }
  }
  const [a, b] = sections.get('ENTITIES')!;
  drawing.entities = reader.read(records(pairs, a, b));
  return drawing;
}

function styleFace(name: string, file: string): string {
  const f = file.replace(/\.(ttf|shx|otf)$/i, '');
  const known: Record<string, string> = { arial: 'Arial', arialbd: 'Arial', ariali: 'Arial', times: 'Times New Roman', cour: 'Courier New', verdana: 'Verdana', tahoma: 'Tahoma' };
  if (known[f.toLowerCase()]) return known[f.toLowerCase()];
  if (/\.(ttf|otf)$/i.test(file)) return f;
  if (/^(standard|txt|simplex|romans)$/i.test(f) || !f) return 'Arial';
  return name.replace(/_(BOLD|ITALIC)/gi, '') || 'Arial';
}

function aciRgb(n: number): number {
  // Colour 7 is black on DeltaCad's white paper.
  if (n === 7 || n <= 0 || n > 255) return 0;
  return ACI_RGB[n];
}

class EntityReader {
  constructor(private styles: Map<string, { font: string; bold: boolean; italic: boolean }>) {}

  read(recs: Rec[]): CadEntity[] {
    const out: CadEntity[] = [];
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      if (r.num(67) === 1) continue; // paper space
      if (r.type === 'POLYLINE') {
        const verts: Rec[] = [];
        let j = i + 1;
        while (j < recs.length && recs[j].type === 'VERTEX') verts.push(recs[j++]);
        if (recs[j]?.type === 'SEQEND') i = j;
        else i = j - 1;
        this.polyline(r, verts, out);
        continue;
      }
      if (r.type === 'INSERT' && r.num(66) === 1) {
        let j = i + 1;
        while (j < recs.length && recs[j].type === 'ATTRIB') {
          this.text(recs[j], out);
          j++;
        }
        if (recs[j]?.type === 'SEQEND') j++;
        this.one(r, out);
        i = j - 1;
        continue;
      }
      this.one(r, out);
    }
    return out;
  }

  private props(r: Rec): CadProps {
    const aci = r.num(62, 256);
    const tc = r.raw(420);
    let color: CadProps['color'];
    if (tc !== undefined) color = parseInt(tc, 10) & 0xffffff;
    else if (aci === 256) color = 'layer';
    else if (aci === 0) color = 'block';
    else color = aciRgb(Math.abs(aci));
    return { layer: r.str(8, '0'), color, lineType: r.str(6, 'BYLAYER'), lineWeight: r.num(370, -1) };
  }

  /** Object coordinate systems with a downward extrusion mirror X. */
  private flip(r: Rec): boolean {
    return r.num(230, 1) < 0;
  }

  private push(out: CadEntity[], r: Rec, s: CadShape): void {
    out.push({ ...s, ...this.props(r) } as CadEntity);
  }

  private one(r: Rec, out: CadEntity[]): void {
    const f = this.flip(r) ? -1 : 1;
    const ocs = (p: Pt): Pt => ({ x: p.x * f, y: p.y });
    switch (r.type) {
      case 'LINE':
        this.push(out, r, { t: 'line', a: r.pt(10), b: r.pt(11) });
        break;
      case 'POINT':
        this.push(out, r, { t: 'point', p: r.pt(10) });
        break;
      case 'CIRCLE':
        this.push(out, r, { t: 'circle', c: ocs(r.pt(10)), r: r.num(40) });
        break;
      case 'ARC': {
        let a0 = r.num(50);
        let a1 = r.num(51);
        if (f < 0) [a0, a1] = [180 - a1, 180 - a0];
        this.push(out, r, { t: 'arc', c: ocs(r.pt(10)), r: r.num(40), a0, a1 });
        break;
      }
      case 'ELLIPSE': {
        const c = r.pt(10);
        const m = r.pt(11);
        const rx = Math.hypot(m.x, m.y);
        let t0 = r.num(41, 0);
        let t1 = r.num(42, 2 * Math.PI);
        let rot = Math.atan2(m.y, m.x) / DEG;
        if (f < 0) {
          // Mirrored: reflect the major axis and run the parameters the other way.
          rot = 180 - rot;
          [t0, t1] = [-t1, -t0];
        }
        this.push(out, r, { t: 'ellipse', c: f < 0 ? { x: -c.x, y: c.y } : c, rx, ry: rx * r.num(40, 1), rot, t0, t1 });
        break;
      }
      case 'LWPOLYLINE': {
        const pts: CadVertex[] = [];
        for (const p of r.pairs) {
          if (p.code === 10) pts.push({ x: parseFloat(p.value) * f, y: 0 });
          else if (p.code === 20 && pts.length) pts[pts.length - 1].y = parseFloat(p.value);
          else if (p.code === 42 && pts.length) pts[pts.length - 1].bulge = parseFloat(p.value) * f;
        }
        if (pts.length >= 2) this.push(out, r, { t: 'poly', pts, closed: !!(r.num(70) & 1), width: r.num(43) });
        break;
      }
      case 'SPLINE':
        this.spline(r, out);
        break;
      case 'TEXT':
      case 'ATTRIB':
      case 'MTEXT':
        this.text(r, out);
        break;
      case 'SOLID':
      case 'TRACE':
      case '3DFACE': {
        const p = [r.pt(10), r.pt(11), r.pt(12), r.pt(13)].map(r.type === '3DFACE' ? (q) => q : ocs);
        // SOLID corners run 1-2-4-3; 3DFACE corners run in order.
        const pts = r.type === '3DFACE' ? p : [p[0], p[1], p[3], p[2]];
        const uniq = pts.filter((q, k) => k === 0 || Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) > 1e-12);
        if (r.type === '3DFACE') this.push(out, r, { t: 'poly', pts: uniq, closed: true });
        else if (uniq.length >= 3) this.push(out, r, { t: 'solid', pts: uniq });
        break;
      }
      case 'HATCH':
        this.hatch(r, out);
        break;
      case 'INSERT': {
        const at = ocs(r.pt(10));
        const sx = r.num(41, 1) * f;
        const sy = r.num(42, 1);
        const angle = f < 0 ? 180 - r.num(50) : r.num(50);
        const cols = Math.max(1, r.num(70, 1));
        const rows = Math.max(1, r.num(71, 1));
        const dx = r.num(44);
        const dy = r.num(45);
        const cs = Math.cos(angle * DEG);
        const sn = Math.sin(angle * DEG);
        for (let row = 0; row < Math.min(rows, 100); row++)
          for (let col = 0; col < Math.min(cols, 100); col++) {
            const ox = col * dx;
            const oy = row * dy;
            this.push(out, r, { t: 'insert', block: r.str(2), at: { x: at.x + ox * cs - oy * sn, y: at.y + ox * sn + oy * cs }, sx, sy, angle });
          }
        break;
      }
      case 'DIMENSION':
        // A dimension draws its anonymous block, which holds its lines, arrows and text.
        if (r.str(2)) this.push(out, r, { t: 'insert', block: r.str(2), at: { x: 0, y: 0 }, sx: 1, sy: 1, angle: 0 });
        break;
      case 'LEADER': {
        const xs = r.all(10);
        const ys = r.all(20);
        const pts = xs.map((x, k) => ({ x, y: ys[k] ?? 0 }));
        if (pts.length >= 2) this.push(out, r, { t: 'poly', pts, closed: false });
        break;
      }
    }
  }

  private polyline(r: Rec, verts: Rec[], out: CadEntity[]): void {
    const flags = r.num(70);
    if (flags & (16 | 64)) return; // polygon meshes and polyface meshes
    const f = flags & 8 ? 1 : this.flip(r) ? -1 : 1;
    // Spline-fit polylines carry frame (control) vertices flagged 16; draw only the curve.
    const pts: CadVertex[] = verts
      .filter((v) => !(v.num(70) & 16))
      .map((v) => ({ x: v.num(10) * f, y: v.num(20), bulge: v.num(42) * f || undefined }));
    if (pts.length >= 2) this.push(out, r, { t: 'poly', pts, closed: !!(flags & 1), width: r.num(40) });
  }

  private text(r: Rec, out: CadEntity[]): void {
    const style = this.styles.get(r.str(7, 'STANDARD').toUpperCase());
    const font = { font: style?.font ?? 'Arial', bold: style?.bold ?? false, italic: style?.italic ?? false };
    if (r.type === 'MTEXT') {
      const raw = r.pairs.filter((p) => p.code === 3).map((p) => p.value).join('') + (r.raw(1) ?? '');
      const text = mtextPlain(raw);
      const att = Math.min(9, Math.max(1, r.num(71, 1)));
      const h = (att - 1) % 3;
      const v = [3, 2, 1][Math.floor((att - 1) / 3)];
      let angle = r.num(50);
      if (r.raw(11) !== undefined) angle = Math.atan2(r.num(21), r.num(11)) / DEG;
      if (text.trim()) this.push(out, r, { t: 'text', at: r.pt(10), height: r.num(40, 1), angle, text, h, v, wrap: r.num(41), ...font });
      return;
    }
    const f = this.flip(r) ? -1 : 1;
    const text = decodeDxfText(r.raw(1) ?? '');
    if (!text.trim()) return;
    let h = r.num(72);
    let v = r.num(73);
    let at = r.pt(10);
    let angle = r.num(50);
    if (h === 3 || h === 5) {
      // Aligned and fit text: centred between the two points.
      const b = r.pt(11);
      at = { x: (at.x + b.x) / 2, y: (at.y + b.y) / 2 };
      angle = Math.atan2(b.y - r.num(20), b.x - r.num(10)) / DEG;
      h = 1;
      v = 0;
    } else if (h === 4) {
      at = r.pt(11);
      h = 1;
      v = 2;
    } else if (h || v) at = r.pt(11);
    if (f < 0) {
      at = { x: -at.x, y: at.y };
      angle = 180 - angle;
    }
    this.push(out, r, { t: 'text', at, height: r.num(40, 1), angle, text, h: Math.min(h, 2), v: Math.min(v, 3), ...font });
  }

  private spline(r: Rec, out: CadEntity[]): void {
    const degree = r.num(71, 3);
    const knots = r.all(40);
    const weights = r.all(41);
    const cx = r.all(10);
    const cy = r.all(20);
    const ctrl = cx.map((x, i) => ({ x, y: cy[i] ?? 0 }));
    const fx = r.all(11);
    const fy = r.all(21);
    const fit = fx.map((x, i) => ({ x, y: fy[i] ?? 0 }));
    const closed = !!(r.num(70) & 1);
    if (ctrl.length > degree && knots.length === ctrl.length + degree + 1) {
      const rational = weights.length === ctrl.length && weights.some((w) => Math.abs(w - 1) > 1e-9);
      const bez = !rational && degree <= 3 ? bsplineToBezier(degree, knots, ctrl) : null;
      if (bez) this.push(out, r, { t: 'spline', bezier: bez });
      else this.push(out, r, { t: 'spline', through: sampleBspline(degree, knots, ctrl, rational ? weights : null) });
    } else if (fit.length >= 2) this.push(out, r, { t: 'spline', through: fit, closed });
    else if (ctrl.length >= 2) this.push(out, r, { t: 'poly', pts: ctrl, closed: false });
  }

  private hatch(r: Rec, out: CadEntity[]): void {
    const p = r.pairs;
    const solid = r.num(70) === 1;
    const f = this.flip(r) ? -1 : 1;
    const loops: Pt[][] = [];
    let i = p.findIndex((q) => q.code === 91);
    if (i < 0) return;
    const nLoops = parseInt(p[i].value, 10);
    i++;
    const next = (code: number): number => {
      while (i < p.length && p[i].code !== code) i++;
      return i < p.length ? parseFloat(p[i++].value) : 0;
    };
    for (let l = 0; l < nLoops && i < p.length; l++) {
      const type = next(92);
      const pts: Pt[] = [];
      if (type & 2) {
        const hasBulge = next(72);
        next(73);
        const n = next(93);
        const verts: CadVertex[] = [];
        for (let k = 0; k < n; k++) {
          const x = next(10);
          const y = next(20);
          let bulge = 0;
          if (hasBulge && p[i]?.code === 42) bulge = parseFloat(p[i++].value);
          verts.push({ x, y, bulge });
        }
        pts.push(...flattenPoly(verts, true));
      } else {
        const n = next(93);
        for (let k = 0; k < n; k++) {
          const et = next(72);
          if (et === 1) {
            const a = { x: next(10), y: next(20) };
            const b = { x: next(11), y: next(21) };
            pts.push(a, b);
          } else if (et === 2) {
            const c = { x: next(10), y: next(20) };
            const rr = next(40);
            const s0 = next(50);
            const s1 = next(51);
            const ccw = next(73);
            pts.push(...arcPts(c, rr, rr, 0, ccw ? s0 * DEG : -s0 * DEG, ccw ? s1 * DEG : -s1 * DEG));
          } else if (et === 3) {
            const c = { x: next(10), y: next(20) };
            const m = { x: next(11), y: next(21) };
            const ratio = next(40);
            const s0 = next(50);
            const s1 = next(51);
            const ccw = next(73);
            const rx = Math.hypot(m.x, m.y);
            pts.push(...arcPts(c, rx, rx * ratio, Math.atan2(m.y, m.x), ccw ? s0 * DEG : -s0 * DEG, ccw ? s1 * DEG : -s1 * DEG));
          } else if (et === 4) {
            const deg = next(94);
            next(73);
            next(74);
            const nk = next(95);
            const nc = next(96);
            const knots: number[] = [];
            for (let q = 0; q < nk; q++) knots.push(next(40));
            const ctrl: Pt[] = [];
            for (let q = 0; q < nc; q++) ctrl.push({ x: next(10), y: next(20) });
            if (knots.length === ctrl.length + deg + 1) pts.push(...sampleBspline(deg, knots, ctrl, null));
            else pts.push(...ctrl);
          }
        }
      }
      const clean = pts.filter((q, k) => k === 0 || Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) > 1e-12);
      if (clean.length >= 3) loops.push(clean.map((q) => ({ x: q.x * f, y: q.y })));
    }
    if (loops.length) this.push(out, r, { t: 'hatch', loops, solid });
  }
}

/** Points along an elliptical arc from parameter t0 to t1 (radians; t1 < t0 runs clockwise). */
export function arcPts(c: Pt, rx: number, ry: number, rot: number, t0: number, t1: number, step = 4 * DEG): Pt[] {
  const n = Math.max(2, Math.ceil(Math.abs(t1 - t0) / step));
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const u = rx * Math.cos(t);
    const v = ry * Math.sin(t);
    out.push({ x: c.x + u * cs - v * sn, y: c.y + u * sn + v * cs });
  }
  return out;
}

/** The arc a polyline bulge describes from a to b: centre, radius and start/end angles (radians, ccw). */
export function bulgeArc(a: Pt, b: Pt, bulge: number): { c: Pt; r: number; a0: number; a1: number } {
  const sweep = 4 * Math.atan(bulge);
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const r = chord / (2 * Math.sin(Math.abs(sweep) / 2));
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  // Distance from the chord midpoint to the centre, on the left for positive bulges.
  const d = r * Math.cos(sweep / 2) * Math.sign(bulge);
  const ux = (b.x - a.x) / chord;
  const uy = (b.y - a.y) / chord;
  const c = { x: mx - uy * d, y: my + ux * d };
  const sa = Math.atan2(a.y - c.y, a.x - c.x);
  const sb = Math.atan2(b.y - c.y, b.x - c.x);
  return bulge > 0 ? { c, r, a0: sa, a1: sb } : { c, r, a0: sb, a1: sa };
}

/** A polyline's outline with bulges turned into arc points. */
export function flattenPoly(pts: CadVertex[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    out.push({ x: a.x, y: a.y });
    const b = pts[(i + 1) % n];
    if (!closed && i === n - 1) break;
    if (a.bulge && Math.abs(a.bulge) > 1e-9 && Math.hypot(b.x - a.x, b.y - a.y) > 1e-12) {
      const arc = bulgeArc(a, b, a.bulge);
      const t0 = Math.atan2(a.y - arc.c.y, a.x - arc.c.x);
      out.push(...arcPts(arc.c, arc.r, arc.r, 0, t0, t0 + 4 * Math.atan(a.bulge)).slice(1, -1));
    }
  }
  return out;
}

/** Cubic Bezier chain of a clamped B-spline of degree 1 to 3, or null if it is not clamped. */
export function bsplineToBezier(p: number, knots: number[], ctrl: Pt[]): Pt[] | null {
  const U = [...knots];
  let P = ctrl.map((q) => ({ ...q }));
  const m = U.length - 1;
  const eps = 1e-10 * Math.max(1, Math.abs(U[m] - U[0]));
  for (let k = 0; k <= p; k++) if (Math.abs(U[k] - U[0]) > eps || Math.abs(U[m - k] - U[m]) > eps) return null;
  // Insert each interior knot until it has multiplicity p.
  const distinct = [...new Set(U.slice(p + 1, U.length - p - 1).map((u) => u))];
  for (const u of distinct) {
    let mult = U.filter((x) => Math.abs(x - u) <= eps).length;
    while (mult < p) {
      let k = 0;
      while (k + 1 < U.length && U[k + 1] <= u + eps) k++;
      const Q: Pt[] = [];
      for (let i = 0; i <= P.length; i++) {
        if (i <= k - p) Q.push(P[i]);
        else if (i > k) Q.push(P[i - 1]);
        else {
          const den = U[i + p] - U[i];
          const a = den ? (u - U[i]) / den : 0;
          Q.push({ x: (1 - a) * P[i - 1].x + a * P[i].x, y: (1 - a) * P[i - 1].y + a * P[i].y });
        }
      }
      U.splice(k + 1, 0, u);
      P = Q;
      mult++;
    }
  }
  if ((P.length - 1) % p !== 0) return null;
  const out: Pt[] = [P[0]];
  for (let s = 0; s + p < P.length; s += p) {
    const seg = P.slice(s, s + p + 1);
    if (p === 3) out.push(seg[1], seg[2], seg[3]);
    else if (p === 2) {
      const [a, b, c] = seg;
      out.push({ x: a.x + (2 / 3) * (b.x - a.x), y: a.y + (2 / 3) * (b.y - a.y) }, { x: c.x + (2 / 3) * (b.x - c.x), y: c.y + (2 / 3) * (b.y - c.y) }, c);
    } else {
      const [a, b] = seg;
      out.push({ x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 }, b);
    }
  }
  return out;
}

/** Points along any (rational) B-spline, by de Boor's algorithm. */
export function sampleBspline(p: number, U: number[], P: Pt[], w: number[] | null, perSpan = 8): Pt[] {
  const W = w ?? P.map(() => 1);
  const lo = U[p];
  const hi = U[U.length - p - 1];
  const eval1 = (u: number): Pt => {
    let k = p;
    while (k < U.length - p - 2 && u >= U[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= p; j++) {
      const i = k - p + j;
      d.push({ x: P[i].x * W[i], y: P[i].y * W[i], w: W[i] });
    }
    for (let r = 1; r <= p; r++)
      for (let j = p; j >= r; j--) {
        const i = k - p + j;
        const den = U[i + p - r + 1] - U[i];
        const a = den ? (u - U[i]) / den : 0;
        d[j] = { x: (1 - a) * d[j - 1].x + a * d[j].x, y: (1 - a) * d[j - 1].y + a * d[j].y, w: (1 - a) * d[j - 1].w + a * d[j].w };
      }
    return { x: d[p].x / d[p].w, y: d[p].y / d[p].w };
  };
  const n = Math.max(2, (P.length - p) * perSpan);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) out.push(eval1(lo + ((hi - lo) * i) / n));
  return out;
}

// ---------------------------------------------------------------- writing

export interface DxfLineType {
  name: string;
  description: string;
  /** Dash lengths positive, gaps negative, drawing units. */
  pattern: number[];
}

const num = (v: number) => {
  if (!Number.isFinite(v)) return '0.0';
  const s = (Math.abs(v) < 1e-12 ? 0 : v).toPrecision(15).replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '.0$1');
  return s.includes('.') || s.includes('e') ? s : `${s}.0`;
};

/** Characters a DXF R12 file cannot hold directly become \U+XXXX. */
export function encodeDxfText(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
}

class DxfWriter {
  private out: string[] = [];
  g(code: number, value: string | number): void {
    this.out.push(String(code).padStart(3, ' '), typeof value === 'number' ? (Number.isInteger(value) && code >= 60 && code < 100 ? String(value) : num(value)) : value);
  }
  int(code: number, v: number): void {
    this.out.push(String(code).padStart(3, ' '), String(Math.round(v)));
  }
  pt(code: number, p: Pt): void {
    this.g(code, num(p.x));
    this.g(code + 10, num(p.y));
    this.g(code + 20, '0.0');
  }
  text(): string {
    return this.out.join('\r\n') + '\r\n';
  }
}

function styleName(e: { font?: string; bold?: boolean; italic?: boolean }): string {
  const face = (e.font || 'Arial').replace(/[<>/\\":;?*|=`]/g, '_');
  return `${face}${e.bold ? '_BOLD' : ''}${e.italic ? '_ITALIC' : ''}`.toUpperCase();
}

export function writeDxf(d: CadDrawing, lineTypes: DxfLineType[]): string {
  const w = new DxfWriter();
  const all = [...d.entities, ...d.blocks.flatMap((b) => b.entities)];
  const ext = extents(d.entities);
  w.g(0, 'SECTION');
  w.g(2, 'HEADER');
  w.g(9, '$ACADVER');
  w.g(1, 'AC1009');
  w.g(9, '$DWGCODEPAGE');
  w.g(3, 'ANSI_1252');
  w.g(9, '$INSBASE');
  w.pt(10, { x: 0, y: 0 });
  w.g(9, '$EXTMIN');
  w.pt(10, ext ? { x: ext.minX, y: ext.minY } : { x: 0, y: 0 });
  w.g(9, '$EXTMAX');
  w.pt(10, ext ? { x: ext.maxX, y: ext.maxY } : { x: 0, y: 0 });
  w.g(9, '$LTSCALE');
  w.g(40, num(1));
  if (d.scale && d.scale > 0) {
    w.g(9, '$DIMSCALE');
    w.g(40, num(d.scale));
  }
  const iu = insunitsFor(d.unitsPerInch);
  if (iu) {
    w.g(9, '$INSUNITS');
    w.int(70, iu);
  }
  w.g(0, 'ENDSEC');

  w.g(0, 'SECTION');
  w.g(2, 'TABLES');
  w.g(0, 'TABLE');
  w.g(2, 'LTYPE');
  w.int(70, lineTypes.length);
  for (const lt of lineTypes) {
    w.g(0, 'LTYPE');
    w.g(2, lt.name);
    w.int(70, 0);
    w.g(3, lt.description);
    w.int(72, 65);
    w.int(73, lt.pattern.length);
    w.g(40, num(lt.pattern.reduce((s, v) => s + Math.abs(v), 0)));
    for (const v of lt.pattern) w.g(49, num(v));
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE');
  w.g(2, 'LAYER');
  const layers = d.layers.length ? d.layers : [{ name: '0', color: 7, on: true, lineType: 'CONTINUOUS' }];
  w.int(70, layers.length);
  for (const l of layers) {
    w.g(0, 'LAYER');
    w.g(2, l.name);
    w.int(70, 0);
    w.int(62, l.on ? l.color || 7 : -(l.color || 7));
    w.g(6, l.lineType || 'CONTINUOUS');
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE');
  w.g(2, 'STYLE');
  const styles = new Map<string, { font?: string; bold?: boolean; italic?: boolean }>([['STANDARD', { font: 'Arial' }]]);
  for (const e of all) if (e.t === 'text') styles.set(styleName(e), e);
  w.int(70, styles.size);
  for (const [name, s] of styles) {
    w.g(0, 'STYLE');
    w.g(2, name);
    w.int(70, 0);
    w.g(40, '0.0');
    w.g(41, '1.0');
    w.g(50, s.italic ? '15.0' : '0.0');
    w.int(71, 0);
    w.g(42, '0.2');
    w.g(3, fontFile(s));
    w.g(4, '');
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'ENDSEC');

  w.g(0, 'SECTION');
  w.g(2, 'BLOCKS');
  for (const b of d.blocks) {
    w.g(0, 'BLOCK');
    w.g(8, '0');
    w.g(2, b.name);
    w.int(70, 0);
    w.pt(10, b.base);
    w.g(3, b.name);
    for (const e of b.entities) writeEntity(w, e);
    w.g(0, 'ENDBLK');
    w.g(8, '0');
  }
  w.g(0, 'ENDSEC');

  w.g(0, 'SECTION');
  w.g(2, 'ENTITIES');
  for (const e of d.entities) writeEntity(w, e);
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  return w.text();
}

function fontFile(s: { font?: string; bold?: boolean; italic?: boolean }): string {
  const f = (s.font || 'Arial').toLowerCase();
  if (f === 'arial') return s.bold && s.italic ? 'arialbi.ttf' : s.bold ? 'arialbd.ttf' : s.italic ? 'ariali.ttf' : 'arial.ttf';
  if (f === 'times new roman') return s.bold ? 'timesbd.ttf' : s.italic ? 'timesi.ttf' : 'times.ttf';
  if (f === 'courier new') return 'cour.ttf';
  return `${s.font}.ttf`;
}

function common(w: DxfWriter, type: string, e: CadEntity): void {
  w.g(0, type);
  w.g(8, e.layer || '0');
  if (e.lineType && !/^(BYLAYER|)$/i.test(e.lineType)) w.g(6, e.lineType);
  w.int(62, e.color === 'layer' ? 256 : e.color === 'block' ? 0 : rgbToAci(e.color));
}

function writeEntity(w: DxfWriter, e: CadEntity): void {
  switch (e.t) {
    case 'line':
      common(w, 'LINE', e);
      w.pt(10, e.a);
      w.pt(11, e.b);
      break;
    case 'point':
      common(w, 'POINT', e);
      w.pt(10, e.p);
      break;
    case 'circle':
      common(w, 'CIRCLE', e);
      w.pt(10, e.c);
      w.g(40, num(e.r));
      break;
    case 'arc':
      common(w, 'ARC', e);
      w.pt(10, e.c);
      w.g(40, num(e.r));
      w.g(50, num(norm(e.a0)));
      w.g(51, num(norm(e.a1)));
      break;
    case 'ellipse': {
      // R12 has no ellipses: write the outline.
      const full = Math.abs(e.t1 - e.t0 - 2 * Math.PI) < 1e-9;
      const pts = arcPts(e.c, e.rx, e.ry, e.rot * DEG, e.t0, e.t1, 3 * DEG);
      if (full) pts.pop();
      polyline(w, e, pts, full);
      break;
    }
    case 'poly':
      polyline(w, e, e.pts, e.closed);
      break;
    case 'spline':
      if (e.bezier) polyline(w, e, bezierPoints(e.bezier), false);
      else if (e.through) polyline(w, e, e.through, !!e.closed);
      break;
    case 'solid':
      solid(w, e, e.pts);
      break;
    case 'hatch':
      for (const loop of e.loops) for (const tri of triangulate(loop)) solid(w, e, tri);
      break;
    case 'text': {
      common(w, 'TEXT', e);
      w.pt(10, e.at);
      w.g(40, num(e.height));
      w.g(1, encodeDxfText(e.text.replace(/\r?\n/g, ' ')));
      if (e.angle) w.g(50, num(norm(e.angle)));
      w.g(7, styleName(e));
      if (e.h) w.int(72, e.h);
      if (e.h || e.v) w.pt(11, e.at);
      if (e.v) w.int(73, e.v);
      break;
    }
    case 'insert':
      common(w, 'INSERT', e);
      w.g(2, e.block);
      w.pt(10, e.at);
      if (e.sx !== 1) w.g(41, num(e.sx));
      if (e.sy !== 1) w.g(42, num(e.sy));
      if (e.angle) w.g(50, num(norm(e.angle)));
      break;
  }
}

function norm(a: number): number {
  const r = a % 360;
  return r < 0 ? r + 360 : r;
}

function polyline(w: DxfWriter, e: CadEntity, pts: CadVertex[], closed: boolean): void {
  if (pts.length === 2 && !closed && !pts[0].bulge && !(e.t === 'poly' && e.width)) {
    common(w, 'LINE', e);
    w.pt(10, pts[0]);
    w.pt(11, pts[1]);
    return;
  }
  common(w, 'POLYLINE', e);
  w.int(66, 1);
  w.pt(10, { x: 0, y: 0 });
  w.int(70, closed ? 1 : 0);
  const width = e.t === 'poly' ? e.width : undefined;
  if (width) {
    w.g(40, num(width));
    w.g(41, num(width));
  }
  for (const p of pts) {
    w.g(0, 'VERTEX');
    w.g(8, e.layer || '0');
    w.pt(10, p);
    if (p.bulge) w.g(42, num(p.bulge));
  }
  w.g(0, 'SEQEND');
  w.g(8, e.layer || '0');
}

function solid(w: DxfWriter, e: CadEntity, pts: Pt[]): void {
  common(w, 'SOLID', e);
  const [a, b, c, d] = pts;
  w.pt(10, a);
  w.pt(11, b);
  // SOLID corners run 1-2-4-3.
  w.pt(12, d ?? c);
  w.pt(13, c);
}

function extents(es: CadEntity[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const pts: Pt[] = [];
  for (const e of es) {
    if (e.t === 'line') pts.push(e.a, e.b);
    else if (e.t === 'point') pts.push(e.p);
    else if (e.t === 'circle' || e.t === 'arc') pts.push({ x: e.c.x - e.r, y: e.c.y - e.r }, { x: e.c.x + e.r, y: e.c.y + e.r });
    else if (e.t === 'ellipse') pts.push({ x: e.c.x - e.rx, y: e.c.y - e.rx }, { x: e.c.x + e.rx, y: e.c.y + e.rx });
    else if (e.t === 'poly' || e.t === 'solid') pts.push(...e.pts);
    else if (e.t === 'spline') pts.push(...(e.bezier ?? e.through ?? []));
    else if (e.t === 'hatch') pts.push(...e.loops.flat());
    else if (e.t === 'text' || e.t === 'insert') pts.push(e.at);
  }
  if (!pts.length) return null;
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    minY: Math.min(...pts.map((p) => p.y)),
    maxX: Math.max(...pts.map((p) => p.x)),
    maxY: Math.max(...pts.map((p) => p.y)),
  };
}

/** Ear-clipping triangulation of a simple polygon. */
export function triangulate(poly: Pt[]): Pt[][] {
  const pts = poly.filter((p, i) => i === 0 || Math.hypot(p.x - poly[i - 1].x, p.y - poly[i - 1].y) > 1e-12);
  if (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-12) pts.pop();
  if (pts.length < 3) return [];
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  const idx = pts.map((_, i) => i);
  if (area < 0) idx.reverse();
  const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inside = (p: Pt, a: Pt, b: Pt, c: Pt) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  const out: Pt[][] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = pts[idx[(i + idx.length - 1) % idx.length]];
      const b = pts[idx[i]];
      const c = pts[idx[(i + 1) % idx.length]];
      if (cross(a, b, c) <= 0) continue;
      let ear = true;
      for (const j of idx) {
        const p = pts[j];
        if (p === a || p === b || p === c) continue;
        if (inside(p, a, b, c)) {
          ear = false;
          break;
        }
      }
      if (!ear) continue;
      out.push([a, b, c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // Not simple: fan the rest.
      for (let i = 1; i + 1 < idx.length; i++) out.push([pts[idx[0]], pts[idx[i]], pts[idx[i + 1]]]);
      return out;
    }
  }
  if (idx.length === 3) out.push(idx.map((i) => pts[i]));
  return out;
}
