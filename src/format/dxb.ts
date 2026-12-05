/**
 * DXB (Drawing Interchange Binary): AutoCAD's compact binary format for plain
 * geometry (lines, points, circles, arcs, solids and polylines, by layer and
 * colour). It holds no text, blocks or line types.
 */
import { ACI_RGB, rgbToAci } from './aci';
import type { CadDrawing, CadEntity, CadProps, CadShape, CadVertex, Pt } from './cad';
import { arcPts, triangulate } from './dxf';
import { bezierPoints } from '../render/geometry';

const DEG = Math.PI / 180;
const MAGIC = 'AutoCAD DXB 1.0\r\n\x1a\0';

export class DxbError extends Error {}

export function readDxb(bytes: Uint8Array): CadDrawing {
  const head = String.fromCharCode(...bytes.subarray(0, MAGIC.length));
  if (head !== MAGIC) throw new DxbError('This is not a DXB file.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = MAGIC.length;
  let float = false;
  let scale = 1;
  let layer = '0';
  let color: CadProps['color'] = 0;
  const entities: CadEntity[] = [];
  const layers = new Set<string>(['0']);
  const need = (n: number) => {
    if (i + n > bytes.length) throw new DxbError('The DXB file ends unexpectedly.');
  };
  const n = (): number => {
    if (float) {
      need(8);
      const x = v.getFloat64(i, true);
      i += 8;
      return x;
    }
    need(2);
    const x = v.getInt16(i, true) * scale;
    i += 2;
    return x;
  };
  const a = (): number => {
    if (float) {
      need(8);
      const x = v.getFloat64(i, true);
      i += 8;
      return x;
    }
    need(4);
    const x = v.getInt32(i, true) / 1e6;
    i += 4;
    return x;
  };
  const u = (): number => {
    if (float) {
      need(8);
      const x = v.getFloat64(i, true);
      i += 8;
      return x;
    }
    need(4);
    const x = v.getInt32(i, true) / 65536;
    i += 4;
    return x;
  };
  const w = (): number => {
    need(2);
    const x = v.getInt16(i, true);
    i += 2;
    return x;
  };
  const p = (): Pt => ({ x: n(), y: n() });
  const props = (): CadProps => ({ layer, color, lineType: 'CONTINUOUS', lineWeight: -1 });
  const push = (s: CadShape) => entities.push({ ...s, ...props() } as CadEntity);
  let lastLine: { a: Pt; b: Pt } | null = null;
  let lastTrace: Pt[] | null = null;
  let poly: { pts: CadVertex[]; closed: boolean } | null = null;
  let bulge = 0;

  while (i < bytes.length) {
    const type = bytes[i++];
    if (type === 0) break;
    switch (type) {
      case 1: {
        const from = { x: n(), y: n() };
        n();
        const to = { x: n(), y: n() };
        n();
        push({ t: 'line', a: from, b: to });
        lastLine = { a: from, b: to };
        break;
      }
      case 2:
        push({ t: 'point', p: p() });
        break;
      case 3: {
        const c = p();
        push({ t: 'circle', c, r: n() });
        break;
      }
      case 8: {
        const c = p();
        const r = n();
        push({ t: 'arc', c, r, a0: a(), a1: a() });
        break;
      }
      case 9:
      case 11: {
        const q = [p(), p(), p(), p()];
        // Corners run 1-2-4-3, as in DXF.
        push({ t: 'solid', pts: [q[0], q[1], q[3], q[2]] });
        lastTrace = q;
        break;
      }
      case 22: {
        const q: Pt[] = [];
        for (let k = 0; k < 4; k++) {
          q.push(p());
          n();
        }
        push({ t: 'poly', pts: q, closed: true });
        break;
      }
      case 17:
        if (poly && poly.pts.length >= 2) push({ t: 'poly', pts: poly.pts, closed: poly.closed });
        poly = null;
        break;
      case 19:
        poly = { pts: [], closed: w() !== 0 };
        bulge = 0;
        break;
      case 20: {
        const q = p();
        if (poly) {
          if (bulge && poly.pts.length) poly.pts[poly.pts.length - 1].bulge = bulge;
          bulge = 0;
          poly.pts.push(q);
        }
        break;
      }
      case 128:
        need(8);
        scale = v.getFloat64(i, true);
        i += 8;
        break;
      case 129: {
        let s = '';
        while (i < bytes.length && bytes[i] !== 0) s += String.fromCharCode(bytes[i++]);
        i++;
        layer = s || '0';
        layers.add(layer);
        break;
      }
      case 130: {
        const to = p();
        if (lastLine) {
          push({ t: 'line', a: lastLine.b, b: to });
          lastLine = { a: lastLine.b, b: to };
        }
        break;
      }
      case 131: {
        const q3 = p();
        const q4 = p();
        if (lastTrace) {
          const q: Pt[] = [lastTrace[2], lastTrace[3], q3, q4];
          push({ t: 'solid', pts: [q[0], q[1], q[3], q[2]] });
          lastTrace = q;
        }
        break;
      }
      case 132:
        p();
        break;
      case 133:
        bulge = u();
        break;
      case 134:
        n();
        n();
        break;
      case 135:
        float = w() !== 0;
        break;
      case 136: {
        const c = w();
        color = c === 256 ? 'layer' : c === 0 ? 'block' : c === 7 ? 0 : ACI_RGB[Math.abs(c) & 255] ?? 0;
        break;
      }
      case 137: {
        const to = p();
        n();
        if (lastLine) {
          push({ t: 'line', a: lastLine.b, b: to });
          lastLine = { a: lastLine.b, b: to };
        }
        break;
      }
      default:
        throw new DxbError(`Unknown DXB item ${type} at byte ${i - 1}.`);
    }
  }
  return { layers: [...layers].map((name) => ({ name, color: 0, on: true, lineType: 'CONTINUOUS' })), blocks: [], entities };
}

/** Write floating-point DXB. Blocks are drawn in place; text is left out (DXB has none). */
export function writeDxb(d: CadDrawing): Uint8Array {
  const out: number[] = [];
  for (const c of MAGIC) out.push(c.charCodeAt(0));
  const buf = new DataView(new ArrayBuffer(8));
  const f = (x: number) => {
    buf.setFloat64(0, Number.isFinite(x) ? x : 0, true);
    for (let k = 0; k < 8; k++) out.push(buf.getUint8(k));
  };
  const w = (x: number) => {
    buf.setInt16(0, x, true);
    out.push(buf.getUint8(0), buf.getUint8(1));
  };
  const pt = (q: Pt) => {
    f(q.x);
    f(q.y);
  };
  out.push(135);
  w(1);
  let layer = '';
  let color = -1;
  const props = (e: CadEntity) => {
    if (e.layer !== layer) {
      layer = e.layer;
      out.push(129);
      for (const ch of layer) out.push(ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63);
      out.push(0);
    }
    const c = e.color === 'layer' ? 256 : e.color === 'block' ? 0 : rgbToAci(e.color);
    if (c !== color) {
      color = c;
      out.push(136);
      w(c);
    }
  };
  const poly = (pts: CadVertex[], closed: boolean) => {
    if (pts.length < 2) return;
    out.push(19);
    w(closed ? 1 : 0);
    pts.forEach((q, k) => {
      if (k > 0 && pts[k - 1].bulge) {
        out.push(133);
        f(pts[k - 1].bulge!);
      }
      out.push(20);
      pt(q);
    });
    out.push(17);
  };
  const solid = (q: Pt[]) => {
    out.push(11);
    const [a, b, c, dd] = q;
    pt(a);
    pt(b);
    pt(dd ?? c);
    pt(c);
  };
  const blocks = new Map(d.blocks.map((b) => [b.name.toUpperCase(), b]));
  const emit = (e: CadEntity, m: (q: Pt) => Pt, k: number, depth: number) => {
    if (e.t === 'insert') {
      const b = blocks.get(e.block.toUpperCase());
      if (!b || depth > 8) return;
      const cs = Math.cos(e.angle * DEG);
      const sn = Math.sin(e.angle * DEG);
      const local = (q: Pt) => {
        const x = (q.x - b.base.x) * e.sx;
        const y = (q.y - b.base.y) * e.sy;
        return m({ x: e.at.x + x * cs - y * sn, y: e.at.y + x * sn + y * cs });
      };
      const kk = k * Math.abs(e.sx);
      // Mirrored or stretched inserts lose circles' and bulges' shape: flatten them.
      for (const x of b.entities) emit(x, local, Math.abs(e.sx - e.sy) < 1e-12 && e.sx > 0 ? kk : NaN, depth + 1);
      return;
    }
    props(e);
    const exact = Number.isFinite(k);
    switch (e.t) {
      case 'line':
        poly([m(e.a), m(e.b)], false);
        break;
      case 'point':
        out.push(2);
        pt(m(e.p));
        break;
      case 'circle':
        if (exact) {
          out.push(3);
          pt(m(e.c));
          f(e.r * k);
        } else {
          const ps = arcPts(e.c, e.r, e.r, 0, 0, 2 * Math.PI);
          ps.pop();
          poly(ps.map(m), true);
        }
        break;
      case 'arc': {
        let a1 = e.a1;
        while (a1 <= e.a0) a1 += 360;
        poly(arcPts(e.c, e.r, e.r, 0, e.a0 * DEG, a1 * DEG).map(m), false);
        break;
      }
      case 'ellipse': {
        const full = Math.abs(e.t1 - e.t0 - 2 * Math.PI) < 1e-9;
        const ps = arcPts(e.c, e.rx, e.ry, e.rot * DEG, e.t0, e.t1, 3 * DEG);
        if (full) ps.pop();
        poly(ps.map(m), full);
        break;
      }
      case 'poly':
        poly(exact ? e.pts.map((q) => ({ ...m(q), bulge: q.bulge })) : e.pts.map(m), e.closed);
        break;
      case 'spline':
        if (e.bezier) poly(bezierPoints(e.bezier).map(m), false);
        else if (e.through) poly(e.through.map(m), !!e.closed);
        break;
      case 'solid':
        solid(e.pts.map(m));
        break;
      case 'hatch':
        for (const l of e.loops) for (const t of triangulate(l)) solid(t.map(m));
        break;
      case 'text':
        break;
    }
  };
  for (const e of d.entities) emit(e, (q) => q, 1, 0);
  out.push(0);
  return Uint8Array.from(out);
}
