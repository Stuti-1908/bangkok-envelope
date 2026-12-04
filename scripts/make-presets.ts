/**
 * Builds the three preset plots from real baked road geometry (D-020).
 * Plots are illustrative (not cadastral parcels): each is placed against the
 * real road line, offset by half the assumed right-of-way, and rejected if any
 * other baked road crosses it.
 *
 * Run: npx tsx scripts/make-presets.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { makeFrame, type Vec2 } from "../src/engine/projection";
import { ORIGIN } from "../src/site/bbox";

type RoadF = { properties: { id: string; nameEn: string | null; name: string | null; w: number }; geometry: { coordinates: [number, number][] } };
const roads = (JSON.parse(readFileSync("public/site/roads.geojson", "utf8")).features as RoadF[]);
const frame = makeFrame([ORIGIN.lng, ORIGIN.lat]);
const local = roads.map((r) => ({ ...r.properties, pts: r.geometry.coordinates.map((c) => frame.toLocal(c)) }));

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const norm = (a: Vec2): Vec2 => { const l = Math.hypot(a[0], a[1]); return [a[0] / l, a[1] / l]; };
const left = (a: Vec2): Vec2 => [-a[1], a[0]];

function segX(p: Vec2, p2: Vec2, q: Vec2, q2: Vec2): boolean {
  const d = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return d(p, p2, q) * d(p, p2, q2) < 0 && d(q, q2, p) * d(q, q2, p2) < 0;
}
function inside(pt: Vec2, ring: Vec2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** True if any baked road (other than allowed ids) crosses or lies inside the ring. */
function crossed(ring: Vec2[], allow: Set<string>): boolean {
  for (const r of local) {
    if (allow.has(r.id)) continue;
    for (let k = 0; k < r.pts.length; k++) {
      if (inside(r.pts[k], ring)) return true;
      if (k === 0) continue;
      for (let i = 0; i < ring.length; i++) if (segX(r.pts[k - 1], r.pts[k], ring[i], ring[(i + 1) % ring.length])) return true;
    }
  }
  return false;
}

const byName = (en: string) => local.filter((r) => r.nameEn === en);

/** Point at distance s along a polyline, with its unit direction. */
function along(pts: Vec2[], s: number): { p: Vec2; u: Vec2 } {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + seg >= s) {
      const u = norm(sub(pts[i], pts[i - 1]));
      return { p: add(pts[i - 1], mul(u, s - acc)), u };
    }
    acc += seg;
  }
  const n = pts.length;
  return { p: pts[n - 1], u: norm(sub(pts[n - 1], pts[n - 2])) };
}
const length = (pts: Vec2[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

/** Frontage-plot generator: polygon shape given in (along, depth) coords off the road edge. */
function plotOff(roadPts: Vec2[], s: number, side: 1 | -1, W: number, shape: [number, number][]): Vec2[] {
  const { p, u } = along(roadPts, s);
  const n = mul(left(u), side);
  const edge = add(p, mul(n, W / 2));
  return shape.map(([a, d]) => add(add(edge, mul(u, a)), mul(n, d)));
}

function ccwWidths(ring: Vec2[], widths: (number | null)[]): { ring: Vec2[]; widths: (number | null)[] } {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  if (a > 0) return { ring, widths };
  const n = ring.length;
  return { ring: [...ring].reverse(), widths: ring.map((_, i) => widths[(((n - 2 - i) % n) + n) % n]) };
}

const presets: unknown[] = [];

function search(label: string, desc: string, roadName: string, W: number, shape: [number, number][], widths: (number | null)[]) {
  for (const r of byName(roadName)) {
    const L = length(r.pts);
    for (let s = 20; s < L - 60; s += 5) {
      for (const side of [1, -1] as const) {
        const ring = plotOff(r.pts, s, side, W, shape);
        if (crossed(ring, new Set([r.id]))) continue;
        const c = ccwWidths(ring, widths);
        presets.push({ id: label, label: desc, road: roadName, ring: c.ring.map((p) => frame.toLngLat(p).map((v) => +v.toFixed(7))), roadWidths: c.widths });
        console.log(`${label}: ${roadName} at ${s} m, side ${side}`);
        return;
      }
    }
  }
  throw new Error(`no clean spot for ${label}`);
}

// 1. Corner plot on Thonglor main road (Soi Sukhumvit 55) at a 10 m side soi.
function corner() {
  const main = byName("Soi Sukhumvit 55");
  const Wm = 18, Ws = 10;
  for (const sideName of ["Soi Thong Lo 13", "Soi Thong Lo 15", "Soi Thong Lo 10", "Soi Thong Lo 20", "Soi Thong Lo 11", "Soi Thong Lo 9"]) {
    for (const s of byName(sideName)) {
      const end = s.pts[0];
      for (const m of main) {
        // closest main-road vertex to the side soi's start
        let bi = -1, bd = Infinity;
        m.pts.forEach((p, i) => { const d = Math.hypot(p[0] - end[0], p[1] - end[1]); if (d < bd) { bd = d; bi = i; } });
        if (bd > 25 || bi < 1 || bi >= m.pts.length - 1) continue;
        const I = m.pts[bi];
        const uSide = norm(sub(s.pts[Math.min(3, s.pts.length - 1)], s.pts[0]));
        for (const dir of [1, -1]) {
          const uMain = norm(sub(m.pts[bi + dir], I));
          // plot sits in the quadrant between uMain and uSide
          const C = add(add(I, mul(uMain, Ws / 2 + 0.5)), mul(uSide, Wm / 2 + 0.5));
          const ring: Vec2[] = [C, add(C, mul(uMain, 48)), add(add(C, mul(uMain, 48)), mul(uSide, 55)), add(C, mul(uSide, 55))];
          if (crossed(ring, new Set([m.id, s.id]))) continue;
          const c = ccwWidths(ring, [Wm, null, null, Ws]);
          presets.push({ id: "corner", label: `Thonglor corner, ${Wm} m main road × ${Ws} m soi`, road: `Soi Sukhumvit 55 × ${sideName}`, ring: c.ring.map((p) => frame.toLngLat(p).map((v) => +v.toFixed(7))), roadWidths: c.widths });
          console.log(`corner: Sukhumvit 55 × ${sideName}`);
          return;
        }
      }
    }
  }
  throw new Error("no clean corner");
}

corner();
// 2. L-shaped concave plot on a 10 m sub-soi.
search("lshape", "L-shaped plot on a 10 m sub-soi", "Soi Thong Lo 25", 10,
  [[0, 0.5], [42, 0.5], [42, 24], [22, 24], [22, 46], [0, 46]], [10, null, null, null, null, null]);
// 3. Narrow 7 m soi.
search("narrow", "Plot on a 7 m narrow soi", "Soi Thong Lo 17", 7,
  [[0, 0.5], [32, 0.5], [32, 38], [0, 38]], [7, null, null, null]);

writeFileSync("src/site/presets.json", JSON.stringify(presets, null, 1));
console.log(`wrote ${presets.length} presets`);
