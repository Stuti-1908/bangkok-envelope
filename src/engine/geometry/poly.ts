/**
 * Polygon helpers on top of Clipper2 (D-010). All engine geometry is in local
 * metres; Clipper works on integers, so we scale to millimetres.
 */
import { Clipper, FillRule, EndType, JoinType, Path64, Paths64, Point64 } from "clipper2-js";
import type { Vec2 } from "../projection";

export const SCALE = 1000; // metres -> millimetres

export type Ring = Vec2[]; // open ring (first point not repeated)
export interface Poly {
  outer: Ring; // counter-clockwise
  holes: Ring[]; // clockwise
}

export function toPath(r: Ring): Path64 {
  const p = new Path64();
  for (const [x, y] of r) p.push(new Point64(Math.round(x * SCALE), Math.round(y * SCALE)));
  return p;
}

export function toPaths(rs: Ring[]): Paths64 {
  const ps = new Paths64();
  for (const r of rs) ps.push(toPath(r));
  return ps;
}

export function fromPath(p: Path64): Ring {
  return p.map((pt) => [pt.x / SCALE, pt.y / SCALE] as Vec2);
}

/** Signed area in m²; positive for counter-clockwise rings. */
export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function ensureCCW(r: Ring): Ring {
  return ringArea(r) < 0 ? [...r].reverse() : r;
}

export function pathsArea(ps: Paths64): number {
  return Clipper.areaPaths(ps) / (SCALE * SCALE);
}

export function union(ps: Paths64): Paths64 {
  return Clipper.Union(ps, undefined, FillRule.NonZero);
}

export function difference(subject: Paths64, clip: Paths64): Paths64 {
  return Clipper.Difference(subject, clip, FillRule.NonZero);
}

export function intersect(subject: Paths64, clip: Paths64): Paths64 {
  return Clipper.Intersect(subject, clip, FillRule.NonZero);
}

/**
 * Region within distance r of segment a-b: a capsule (rectangle plus round ends).
 * Round ends are what make reflex corners correct: a point near an inward corner
 * is measured to the nearest boundary point, not to an extended edge line.
 */
export function segmentBuffer(a: Vec2, b: Vec2, r: number): Paths64 {
  if (r <= 0) return new Paths64();
  const open = new Paths64();
  open.push(toPath([a, b]));
  // Clipper2 treats delta on open paths as the full stroke width, so pass 2r.
  return Clipper.InflatePaths(open, 2 * r * SCALE, JoinType.Round, EndType.Round, 2);
}

/**
 * Band of depth d on the inner (left) side of directed edge a->b, extended by
 * `ext` beyond each end, plus a 1 m sliver outside the edge so no hairline
 * survives along the boundary. Used for setbacks that are measured
 * perpendicular to a road line (D-015).
 */
export function edgeBand(a: Vec2, b: Vec2, d: number, ext: number): Paths64 {
  if (d <= 0) return new Paths64();
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return new Paths64();
  const ux = dx / len, uy = dy / len;
  const nx = -uy, ny = ux; // left normal = inward for a CCW ring
  const a0: Vec2 = [a[0] - ux * ext, a[1] - uy * ext];
  const b0: Vec2 = [b[0] + ux * ext, b[1] + uy * ext];
  const out = 1;
  const ring: Ring = [
    [a0[0] - nx * out, a0[1] - ny * out],
    [b0[0] - nx * out, b0[1] - ny * out],
    [b0[0] + nx * d, b0[1] + ny * d],
    [a0[0] + nx * d, a0[1] + ny * d],
  ];
  const ps = new Paths64();
  ps.push(toPath(ring));
  return ps;
}

/** Group Clipper output into polygons with holes (outer = positive area). */
export function toPolys(ps: Paths64): Poly[] {
  const outers: { path: Path64; poly: Poly }[] = [];
  const holes: Path64[] = [];
  for (const p of ps) {
    if (p.length < 3) continue;
    if (Clipper.isPositive(p)) outers.push({ path: p, poly: { outer: fromPath(p), holes: [] } });
    else holes.push(p);
  }
  for (const h of holes) {
    const probe = h[0];
    // Smallest containing outer wins (handles islands inside holes).
    let best: { path: Path64; poly: Poly } | null = null;
    let bestArea = Infinity;
    for (const o of outers) {
      if (Clipper.pointInPolygon(probe as Point64, o.path) !== 2 /* IsOutside */) {
        const a = Math.abs(Clipper.area(o.path));
        if (a < bestArea) { best = o; bestArea = a; }
      }
    }
    if (best) best.poly.holes.push(fromPath(h));
  }
  return outers.map((o) => o.poly);
}

/** Polygons (with holes) back to Clipper paths. */
export function polysToPaths(polys: Poly[]): Paths64 {
  const ps = new Paths64();
  for (const p of polys) for (const r of toPaths([p.outer, ...p.holes])) ps.push(r);
  return ps;
}

/**
 * Inward offset (erosion) by d: removes every point within d of the boundary.
 * Built from the same round-ended segment buffers as the setbacks, because
 * clipper2-js InflatePaths on closed paths does not offset by the requested delta
 * (measured: -5 m on a 40 x 30 rectangle gave 705 m², not 600 m²).
 */
export function shrink(ps: Paths64, d: number): Paths64 {
  if (d <= 0) return ps;
  // A region can't survive an inset of half its narrower bounding-box side, and very wide
  // buffers can stall the clipper union, so answer that case directly.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const path of ps) for (const [x, y] of fromPath(path)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!(x1 > x0) || d >= Math.min(x1 - x0, y1 - y0) / 2) return new Paths64();
  // One union of hundreds of overlapping round buffers (rounded corners from an earlier
  // inset) can stall Clipper; merging them in a balanced tree keeps every edge and stays fast.
  let parts: Paths64[] = [];
  for (const path of ps) {
    const r = fromPath(path);
    for (let i = 0; i < r.length; i++) { const c = new Paths64(); for (const b of segmentBuffer(r[i], r[(i + 1) % r.length], d)) c.push(b); parts.push(c); }
  }
  while (parts.length > 1) {
    const next: Paths64[] = [];
    for (let i = 0; i < parts.length; i += 8) {
      const c = new Paths64();
      for (const q of parts.slice(i, i + 8)) for (const x of q) c.push(x);
      next.push(union(c));
    }
    parts = next;
  }
  const cut = parts[0] ?? new Paths64();
  return difference(ps, cut);
}

/**
 * Shrinks a region uniformly until its area is at most `maxArea`.
 * Binary search on the inward offset; returns the region unchanged if it already fits.
 */
export function shrinkToArea(ps: Paths64, maxArea: number): Paths64 {
  if (pathsArea(ps) <= maxArea) return ps;
  let lo = 0, hi = 200;
  let best = new Paths64();
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const s = shrink(ps, mid);
    if (pathsArea(s) <= maxArea) { best = s; hi = mid; } else lo = mid;
  }
  return best;
}
