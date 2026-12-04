/**
 * Allowed building envelope: plot polygon minus per-edge setback regions,
 * evaluated as horizontal plates at increasing elevation (D-010, D-015).
 */
import type { Vec2 } from "./projection";
import {
  type Poly, type Ring, difference, edgeBand, ensureCCW, pathsArea, segmentBuffer,
  toPaths, toPolys, union,
} from "./geometry/poly";
import { Paths64 } from "clipper2-js";
import {
  HIGH_RISE_HEIGHT_M, HIGH_RISE_SETBACK_M, heightPlaneSetback, neighbourSetback,
  roadSetbackFromBoundary,
} from "./rules/ya9";

export interface PlotInput {
  /** Plot outline in local metres, any winding, first point not repeated. */
  ring: Ring;
  /** Per edge i (ring[i] -> ring[i+1]): road right-of-way width in m, or null for a neighbour boundary. */
  roadWidths: (number | null)[];
}

/** "low": stays under 23 m and 10,000 m² so MR33 does not apply. "high": MR33 applies. */
export type Regime = "low" | "high";

export interface Plate {
  z: number; // top elevation of the slice, m
  polys: Poly[];
  area: number; // m²
}

export interface EnvelopeOptions {
  regime: Regime;
  /** Vertical step for the envelope surface, m. */
  step: number;
  /** Hard stop for the search, m. */
  maxHeight: number;
}

/** Extra length a road band runs past the edge ends (D-015). */
function bandExtension(depth: number): number {
  return depth;
}

/**
 * Plate at elevation z: points of the plot that every rule allows at height z.
 * Rules applied: R7 road setback, R8 height plane, R11 neighbour openings,
 * R16 (high regime) 6 m from neighbours and roads.
 */
export function plateAt(plot: PlotInput, z: number, regime: Regime): Plate {
  const ring = ensureCCWWithWidths(plot);
  const n = ring.ring.length;
  const cut = new Paths64();
  for (let i = 0; i < n; i++) {
    const a: Vec2 = ring.ring[i];
    const b: Vec2 = ring.ring[(i + 1) % n];
    const W = ring.roadWidths[i];
    if (W != null) {
      const d = Math.max(
        roadSetbackFromBoundary(W, true),
        heightPlaneSetback(z, W),
        regime === "high" ? HIGH_RISE_SETBACK_M : 0,
      );
      for (const p of edgeBand(a, b, d, bandExtension(d))) cut.push(p);
    } else {
      const r = regime === "high" ? Math.max(HIGH_RISE_SETBACK_M, neighbourSetback(z)) : neighbourSetback(z);
      for (const p of segmentBuffer(a, b, r)) cut.push(p);
    }
  }
  const subject = toPaths([ring.ring]);
  const result = cut.length ? difference(subject, union(cut)) : subject;
  return { z, polys: toPolys(result), area: pathsArea(result) };
}

/** Reorders the ring to CCW and keeps edge attributes attached to the same edges. */
export function ensureCCWWithWidths(plot: PlotInput): PlotInput {
  const ccw = ensureCCW(plot.ring);
  if (ccw === plot.ring) return plot;
  // Reversed ring: edge i of the new ring (r'[i] -> r'[i+1]) is old edge n-2-i (mod n).
  const n = plot.ring.length;
  const widths = ccw.map((_, i) => plot.roadWidths[(((n - 2 - i) % n) + n) % n]);
  return { ring: ccw, roadWidths: widths };
}

export interface Envelope {
  regime: Regime;
  plates: Plate[]; // ascending z, only non-empty plates
  height: number; // top of the highest non-empty plate
}

export function computeEnvelope(plot: PlotInput, opts: EnvelopeOptions): Envelope {
  const cap = opts.regime === "low" ? Math.min(opts.maxHeight, HIGH_RISE_HEIGHT_M - 0.01) : opts.maxHeight;
  const plates: Plate[] = [];
  for (let z = opts.step; z <= cap + 1e-9; z += opts.step) {
    const p = plateAt(plot, Math.min(z, cap), opts.regime);
    if (p.area < 1) break; // envelope closed
    plates.push(p);
  }
  // Low regime: add an exact plate at the 23 m cap if the step grid stopped short.
  if (opts.regime === "low" && plates.length && plates[plates.length - 1].z < cap - 1e-6) {
    const p = plateAt(plot, cap, "low");
    if (p.area >= 1) plates.push(p);
  }
  return { regime: opts.regime, plates, height: plates.length ? plates[plates.length - 1].z : 0 };
}

export interface FloorStack {
  floorHeight: number;
  floors: Plate[]; // floor k occupies [(k-1)fh, k fh], plate evaluated at its top (D-007)
  gfa: number;
}

/** Floor-by-floor allowed plates, each tested at the top of the floor (conservative). */
export function floorStack(plot: PlotInput, regime: Regime, floorHeight: number, maxHeight = 400): FloorStack {
  const cap = regime === "low" ? HIGH_RISE_HEIGHT_M - 0.01 : maxHeight;
  const floors: Plate[] = [];
  for (let k = 1; k * floorHeight <= cap + 1e-9; k++) {
    const p = plateAt(plot, k * floorHeight, regime);
    if (p.area < 1) break;
    floors.push(p);
  }
  return { floorHeight, floors, gfa: floors.reduce((s, f) => s + f.area, 0) };
}
