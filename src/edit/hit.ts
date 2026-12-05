/**
 * Finding objects under the cursor and inside selection boxes, using the
 * same primitives the renderer draws.
 */
import { pathTextBoxes, type Bounds, type Primitive, type Pt } from '../render/geometry';
import { segmentDistance } from './entities';

/** Bounds of one primitive (text uses its turned box). */
export function primBounds(p: Primitive): Bounds {
  const pts = primOutline(p);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of pts) {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
  }
  return { minX, minY, maxX, maxY };
}

function primOutline(p: Primitive): Pt[] {
  switch (p.kind) {
    case 'stroke':
    case 'fill':
      return p.pts;
    case 'point':
      return [p.p];
    case 'arrow':
      return [p.tip, p.from];
    case 'text': {
      const hw = p.width / 2;
      const hh = p.height / 2;
      const c = Math.cos(p.angle);
      const s = Math.sin(p.angle);
      return [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ].map(([dx, dy]) => ({ x: p.center.x + dx * c - dy * s, y: p.center.y + dx * s + dy * c }));
    }
    case 'pathText':
      return pathTextBoxes(p).flat();
  }
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to a primitive (0 inside filled areas and text boxes). */
export function primDistance(prim: Primitive, p: Pt): number {
  switch (prim.kind) {
    case 'point':
      return Math.hypot(p.x - prim.p.x, p.y - prim.p.y);
    case 'arrow':
      return segmentDistance(p, prim.tip, prim.from);
    case 'text': {
      const box = primOutline(prim);
      if (pointInPolygon(p, box)) return 0;
      return polyDistance(p, box, true);
    }
    case 'pathText': {
      let best = Infinity;
      for (const box of pathTextBoxes(prim)) {
        if (pointInPolygon(p, box)) return 0;
        best = Math.min(best, polyDistance(p, box, true));
      }
      return best;
    }
    case 'fill':
      if (pointInPolygon(p, prim.pts)) return 0;
      return polyDistance(p, prim.pts, true);
    case 'stroke':
      return polyDistance(p, prim.pts, prim.closed);
  }
}

function polyDistance(p: Pt, pts: Pt[], closed: boolean): number {
  let best = Infinity;
  const n = pts.length;
  if (n === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y);
  for (let i = 0; i + 1 < n; i++) best = Math.min(best, segmentDistance(p, pts[i], pts[i + 1]));
  if (closed && n > 2) best = Math.min(best, segmentDistance(p, pts[n - 1], pts[0]));
  return best;
}

/** Spatial helper over a drawing's primitives. */
export class HitIndex {
  private bounds: Bounds[];

  constructor(private prims: Primitive[]) {
    this.bounds = prims.map(primBounds);
  }

  /**
   * The entity nearest p within tol, or null. Later objects win ties, as they
   * are drawn on top. `accept` can limit which entities count.
   */
  hit(p: Pt, tol: number, accept?: (owner: number) => boolean): number | null {
    let best: number | null = null;
    let bestD = tol;
    for (let i = 0; i < this.prims.length; i++) {
      const prim = this.prims[i];
      const owner = prim.owner;
      if (owner === undefined) continue;
      const b = this.bounds[i];
      if (p.x < b.minX - tol || p.x > b.maxX + tol || p.y < b.minY - tol || p.y > b.maxY + tol) continue;
      if (accept && !accept(owner)) continue;
      const dist = primDistance(prim, p);
      if (dist <= bestD) {
        bestD = dist;
        best = owner;
      }
    }
    return best;
  }

  /** Entities lying entirely inside the box. */
  inside(box: Bounds, accept?: (owner: number) => boolean): Set<number> {
    const yes = new Set<number>();
    const no = new Set<number>();
    for (let i = 0; i < this.prims.length; i++) {
      const owner = this.prims[i].owner;
      if (owner === undefined || no.has(owner)) continue;
      const b = this.bounds[i];
      const ok = b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY;
      if (ok) yes.add(owner);
      else {
        no.add(owner);
        yes.delete(owner);
      }
    }
    if (accept) for (const o of [...yes]) if (!accept(o)) yes.delete(o);
    return yes;
  }

  /** Entities entirely inside a polygon. */
  insidePolygon(poly: Pt[]): Set<number> {
    const yes = new Set<number>();
    const no = new Set<number>();
    for (const prim of this.prims) {
      const owner = prim.owner;
      if (owner === undefined || no.has(owner)) continue;
      if (primOutline(prim).every((q) => pointInPolygon(q, poly))) yes.add(owner);
      else {
        no.add(owner);
        yes.delete(owner);
      }
    }
    return yes;
  }

  /** Bounds of the given entities. */
  boundsOf(owners: ReadonlySet<number>): Bounds | null {
    let out: Bounds | null = null;
    for (let i = 0; i < this.prims.length; i++) {
      const o = this.prims[i].owner;
      if (o === undefined || !owners.has(o)) continue;
      const b = this.bounds[i];
      if (!Number.isFinite(b.minX)) continue;
      out = out
        ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
        : { ...b };
    }
    return out;
  }
}
