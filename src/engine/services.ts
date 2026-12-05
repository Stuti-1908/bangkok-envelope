/**
 * Cores, basement parking and ramps for a concept (D-031).
 *
 * None of the sizes here are read from a regulation: they are typical Bangkok
 * practice, stated as assumptions. The one rule used is MR 33 ข้อ 4, which keeps
 * a high-rise 6 m from the boundary below ground as well as above. What the
 * engine does check is geometry: the core has to fit inside every floor it
 * serves, and the ramp has to fit inside the ground floor and the basement,
 * clear of the core.
 */
import { Paths64 } from "clipper2-js";
import type { Vec2 } from "./projection";
import type { PlotInput } from "./envelope";
import { type Poly, type Ring, difference, intersect, pathsArea, polysToPaths, shrink, toPaths, toPolys } from "./geometry/poly";

/** Assumptions (D-031). */
export const STAIR_W = 2.8; // one fire stair, plan width along the core, m
export const LIFT_W = 2.6; // one lift shaft, m
export const CORE_DEPTH = 6; // stair run / lift + lobby + risers, m
export const LIFT_OVERRUN_M = 3; // core above the roof
export const UNITS_PER_LIFT = 70; // condo
export const SQM_PER_LIFT_OFFICE = 4000;
export const SQM_PER_CAR = 30; // first guess only; the drawn layout below sets the real count
export const BAY_W = 2.4; // BMA 2544 ข้อ 86(1), perpendicular bay
export const BAY_L = 5; // BMA 2544 ข้อ 86(1)
export const AISLE_W = 6; // BMA 2544 ข้อ 88(3), bays at more than 60°
export const BASEMENT_LEVEL_M = 3.0;
export const MAX_BASEMENT_LEVELS = 6;
export const RAMP_W = 6; // two-way; matches the 6 m two-way entrance in BMA 2544 ข้อ 88, ramp width itself not stated
export const RAMP_SLOPE = 0.15; // BMA 2544 ข้อ 99 maximum for a straight ramp
export const RAMP_MAX_RISE_M = 5; // BMA 2544 ข้อ 99: a flight rising more than 5 m needs a 6 m landing
export const BASEMENT_SETBACK_HIGH_M = 6; // MR 33 ข้อ 4, applies below ground

export interface Core {
  ring: Ring;
  area: number;
  lifts: number;
  stairs: number;
  z0: number; // bottom of the lowest basement
  z1: number; // top including the lift overrun
  fits: boolean;
}

export interface Ramp {
  level: number; // 1 = ground to B1
  quad: [Vec2, Vec2, Vec2, Vec2]; // top-left, top-right, bottom-right, bottom-left in plan
  zTop: number;
  zBottom: number;
  topEnd: [Vec2, Vec2]; // the two corners at zTop
}

export interface Services {
  core: Core | null;
  basement: { levels: number; plate: Poly[]; area: number; needed: number; depth: number };
  ramps: Ramp[];
  rampFits: boolean;
  /** Drawn layout, the same on every level: 2.4 × 5 m bays off 6 m aisles. */
  parking: { bays: Ring[]; aisles: Ring[]; perLevel: number; capacity: number; needed: number; fits: boolean };
}

function rect(c: Vec2, u: Vec2, len: number, wid: number): Ring {
  const n: Vec2 = [-u[1], u[0]];
  const hl = len / 2, hw = wid / 2;
  return [
    [c[0] - u[0] * hl - n[0] * hw, c[1] - u[1] * hl - n[1] * hw],
    [c[0] + u[0] * hl - n[0] * hw, c[1] + u[1] * hl - n[1] * hw],
    [c[0] + u[0] * hl + n[0] * hw, c[1] + u[1] * hl + n[1] * hw],
    [c[0] - u[0] * hl + n[0] * hw, c[1] - u[1] * hl + n[1] * hw],
  ];
}

function pointIn(p: Vec2, ring: Ring): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Cheap pre-test (every corner inside), then the exact one. */
function inside(r: Ring, region: Paths64, polys: Poly[]): boolean {
  const inPoly = (q: Vec2) => polys.some((p) => pointIn(q, p.outer) && !p.holes.some((h) => pointIn(q, h)));
  if (!r.every(inPoly)) return false;
  return pathsArea(difference(toPaths([r]), region)) < 0.05;
}

function bbox(ps: Paths64): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of toPolys(ps)) for (const [x, y] of p.outer) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x0 < x1 ? [x0, y0, x1, y1] : null;
}

function centroidOf(ps: Paths64): Vec2 {
  let a = 0, cx = 0, cy = 0;
  for (const p of toPolys(ps)) {
    const r = p.outer;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length];
      const k = x0 * y1 - x1 * y0;
      a += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k;
    }
  }
  return a ? [cx / (3 * a), cy / (3 * a)] : [0, 0];
}

/** Nearest point to `target` where a len × wid rectangle (axis u, or turned 90°) fits inside `region`. */
function place(region: Paths64, target: Vec2, u: Vec2, len: number, wid: number, avoid?: Paths64): Ring | null {
  const bb = bbox(region);
  if (!bb) return null;
  const cands: { p: Vec2; d: number }[] = [];
  for (let x = bb[0]; x <= bb[2]; x += 1) for (let y = bb[1]; y <= bb[3]; y += 1) cands.push({ p: [x, y], d: Math.hypot(x - target[0], y - target[1]) });
  cands.push({ p: target, d: -1 });
  cands.sort((a, b) => a.d - b.d);
  const axes: Vec2[] = [u, [-u[1], u[0]]];
  const polys = toPolys(region);
  for (const { p } of cands.slice(0, 4000)) {
    for (const ax of axes) {
      const r = rect(p, ax, len, wid);
      if (!inside(r, region, polys)) continue;
      if (avoid && avoid.length && pathsArea(intersect(toPaths([r]), avoid)) > 0.05) continue;
      return r;
    }
  }
  return null;
}

export interface ServicesInput {
  plot: PlotInput;
  floors: { polys: Poly[]; z1: number }[];
  isHighRise: boolean;
  buildingType: "condo" | "office";
  units: number;
  gfa: number;
  parkingSpaces: number;
  /** Skip the bay layout (the generator only needs to know whether the core fits). */
  skipBays?: boolean;
}

export function layoutServices(s: ServicesInput): Services {
  const { plot, floors } = s;
  // Orientation: along the longest road edge, else the longest edge.
  const n = plot.ring.length;
  let bi = 0, bl = -1, road = false;
  for (let i = 0; i < n; i++) {
    const a = plot.ring[i], b = plot.ring[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const isRoad = plot.roadWidths[i] != null;
    if ((isRoad && !road) || (isRoad === road && L > bl)) { bi = i; bl = L; road = isRoad; }
  }
  const fa = plot.ring[bi], fb = plot.ring[(bi + 1) % n];
  const u: Vec2 = [(fb[0] - fa[0]) / bl, (fb[1] - fa[1]) / bl];
  const gate: Vec2 = [(fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2];

  // --- basement
  const plotPaths = toPaths([plot.ring]);
  const ground = floors.length ? polysToPaths(floors[0].polys) : new Paths64();
  // High-rise: 6 m from the boundary below ground (MR 33 ข้อ 4). Low-rise: no verified basement
  // setback, so the basement stays under the ground floor (assumption).
  const basePaths = s.isHighRise ? shrink(plotPaths, BASEMENT_SETBACK_HIGH_M) : ground;
  const baseArea = pathsArea(basePaths);
  const needed = s.parkingSpaces * SQM_PER_CAR;
  const levels = baseArea > 0 ? Math.min(MAX_BASEMENT_LEVELS, Math.ceil(needed / baseArea)) : 0;
  const depth = levels * BASEMENT_LEVEL_M;

  const run = BASEMENT_LEVEL_M / RAMP_SLOPE;
  const rampRegion = levels > 0 ? intersect(ground, basePaths) : new Paths64();
  // Try the core in the middle first; if that blocks the ramp, slide it away from the frontage.
  let best: { core: Core | null; ramp: Ring | null } = { core: null, ramp: null };
  for (const push of [0, 0.5, 1, 2, 3]) {
    const core = placeCore(push);
    const ramp = levels > 0 ? placeRamp(core) : null;
    if (push === 0) best = { core, ramp };
    if (levels === 0 || (ramp && core?.fits !== false)) { best = { core, ramp }; break; }
  }
  const core = best.core;

  // --- core: has to fit inside every floor, so it lives in their common area
  function placeCore(push: number): Core | null {
  if (!floors.length) return null;
  {
    let common = polysToPaths(floors[0].polys);
    for (const f of floors.slice(1)) common = intersect(common, polysToPaths(f.polys));
    const lifts = Math.max(2, s.buildingType === "condo" ? Math.ceil(s.units / UNITS_PER_LIFT) : Math.ceil(s.gfa / SQM_PER_LIFT_OFFICE));
    // Lifts in one row; if that is too long for the floor, two facing banks (shorter, deeper).
    const c0 = centroidOf(common);
    const target: Vec2 = [c0[0] + (c0[0] - gate[0]) * push * 0.25, c0[1] + (c0[1] - gate[1]) * push * 0.25];
    let len = 2 * STAIR_W + lifts * LIFT_W, dep = CORE_DEPTH;
    let r = place(common, target, u, len, dep);
    if (!r && lifts > 2) {
      len = 2 * STAIR_W + Math.ceil(lifts / 2) * LIFT_W;
      dep = CORE_DEPTH + LIFT_W;
      r = place(common, target, u, len, dep);
    }
    const top = floors[floors.length - 1].z1;
    return {
      ring: r ?? rect(centroidOf(polysToPaths(floors[0].polys)), u, len, dep),
      area: len * dep, lifts, stairs: 2,
      z0: -depth, z1: top + LIFT_OVERRUN_M, fits: r != null,
    };
  }
  }

  function placeRamp(core: Core | null): Ring | null {
    const avoid = core ? toPaths([core.ring]) : undefined;
    // Keep a 1 m clearance round the core.
    const grown = avoid && core ? toPaths([rect(centroidOf(avoid), dirOf(core.ring), sideLen(core.ring, 0) + 2, sideLen(core.ring, 1) + 2)]) : undefined;
    return place(rampRegion, gate, u, run, RAMP_W, grown);
  }

  // --- ramps: one straight two-way ramp per basement level, under the ground floor,
  // clear of the core, as close to the frontage as fits; levels alternate direction.
  let rampFits = levels === 0 || best.ramp != null;
  const buildRamps = (lv: number): Ramp[] => {
    const r = best.ramp;
    if (!r || lv === 0) return [];
    // Top end is the short side nearer the frontage gate.
    const m01: Vec2 = [(r[0][0] + r[3][0]) / 2, (r[0][1] + r[3][1]) / 2];
    const m12: Vec2 = [(r[1][0] + r[2][0]) / 2, (r[1][1] + r[2][1]) / 2];
    const startA = Math.hypot(m01[0] - gate[0], m01[1] - gate[1]) <= Math.hypot(m12[0] - gate[0], m12[1] - gate[1]);
    const out: Ramp[] = [];
    for (let k = 1; k <= lv; k++) {
      const forward = (k % 2 === 1) === startA;
      const quad: [Vec2, Vec2, Vec2, Vec2] = forward ? [r[0], r[3], r[2], r[1]] : [r[1], r[2], r[3], r[0]];
      out.push({ level: k, quad, zTop: -(k - 1) * BASEMENT_LEVEL_M, zBottom: -k * BASEMENT_LEVEL_M, topEnd: [quad[0], quad[1]] });
    }
    return out;
  };

  // --- parking: double-loaded modules (bay, aisle, bay) along the frontage axis, clear of the
  // core and the ramp. Levels are then set by the bays that actually fit, not the 30 m² guess.
  const blockers: Ring[] = [];
  if (core) blockers.push(rect(centroidOf(toPaths([core.ring])), dirOf(core.ring), sideLen(core.ring, 0) + 2, sideLen(core.ring, 1) + 2));
  if (best.ramp) blockers.push(best.ramp);
  const lay = s.skipBays ? { bays: [], aisles: [], perLevel: 0 } : layoutBays(basePaths, u, blockers);
  let finalLevels = levels;
  if (s.parkingSpaces > 0) finalLevels = lay.perLevel > 0 ? Math.min(MAX_BASEMENT_LEVELS, Math.ceil(s.parkingSpaces / lay.perLevel)) : levels;
  if (finalLevels > 0 && !best.ramp) rampFits = false;
  const finalRamps = buildRamps(finalLevels);
  const finalDepth = finalLevels * BASEMENT_LEVEL_M;
  const capacity = lay.perLevel * finalLevels;
  if (core) core.z0 = -finalDepth;
  return {
    core,
    basement: { levels: finalLevels, plate: toPolys(basePaths), area: baseArea, needed, depth: finalDepth },
    ramps: finalRamps, rampFits,
    parking: { bays: lay.bays, aisles: lay.aisles, perLevel: lay.perLevel, capacity, needed: s.parkingSpaces, fits: capacity >= s.parkingSpaces },
  };
}

/** Separating-axis overlap test for two convex quads. */
function quadsOverlap(a: Ring, b: Ring): boolean {
  for (const r of [a, b]) for (let i = 0; i < 4; i++) {
    const p = r[i], q = r[(i + 1) % 4];
    const nx = -(q[1] - p[1]), ny = q[0] - p[0];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const d = v[0] * nx + v[1] * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of b) { const d = v[0] * nx + v[1] * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
  }
  return true;
}

/** 2.4 × 5 m bays either side of 6 m aisles, tried at a few offsets; the best count wins. */
export function layoutBays(region: Paths64, u: Vec2, blockers: Ring[]): { bays: Ring[]; aisles: Ring[]; perLevel: number } {
  const polys = toPolys(region);
  const empty = { bays: [], aisles: [], perLevel: 0 };
  if (!polys.length) return empty;
  const n: Vec2 = [-u[1], u[0]];
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const p of polys) for (const v of p.outer) {
    const s = v[0] * u[0] + v[1] * u[1], t = v[0] * n[0] + v[1] * n[1];
    s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  if (!(s1 - s0 > BAY_W && t1 - t0 > BAY_L)) return empty;
  const at = (s: number, t: number): Vec2 => [u[0] * s + n[0] * t, u[1] * s + n[1] * t];
  const inPoly = (q: Vec2) => polys.some((p) => pointIn(q, p.outer) && !p.holes.some((h) => pointIn(q, h)));
  const box = (sa: number, sb: number, ta: number, tb: number): Ring => [at(sa, ta), at(sb, ta), at(sb, tb), at(sa, tb)];
  const ok = (r: Ring) => r.every(inPoly) && !blockers.some((b) => quadsOverlap(r, b));
  const MOD = 2 * BAY_L + AISLE_W;
  let best = empty as { bays: Ring[]; aisles: Ring[]; perLevel: number };
  for (const dt of [0, 2, 4]) for (const ds of [0, 1.2]) {
    const bays: Ring[] = [], aisles: Ring[] = [];
    for (let t = t0 + dt; t + BAY_L + AISLE_W <= t1 + 1e-6; t += MOD) {
      const ta = t + BAY_L, tb = ta + AISLE_W;
      let aisleFrom = Infinity, aisleTo = -Infinity;
      for (let s = s0 + ds; s + BAY_W <= s1 + 1e-6; s += BAY_W) {
        const lane = box(s, s + BAY_W, ta, tb);
        if (!ok(lane)) continue; // a bay only counts if the aisle in front of it is clear
        let used = false;
        for (const r of [box(s, s + BAY_W, t, ta), box(s, s + BAY_W, tb, tb + BAY_L)]) if (ok(r)) { bays.push(r); used = true; }
        if (used) { aisleFrom = Math.min(aisleFrom, s); aisleTo = Math.max(aisleTo, s + BAY_W); }
      }
      if (aisleTo > aisleFrom) aisles.push(box(aisleFrom, aisleTo, ta, tb));
    }
    if (bays.length > best.perLevel) best = { bays, aisles, perLevel: bays.length };
  }
  return best;
}

function dirOf(r: Ring): Vec2 {
  const L = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]);
  return [(r[1][0] - r[0][0]) / L, (r[1][1] - r[0][1]) / L];
}
function sideLen(r: Ring, i: number): number {
  return Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]);
}

