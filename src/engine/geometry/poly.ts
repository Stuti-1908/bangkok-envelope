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
