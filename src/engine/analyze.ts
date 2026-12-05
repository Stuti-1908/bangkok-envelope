/**
 * One call that turns (plot, roads, building type) into everything the UI shows.
 * Pure and synchronous so it can move into a Web Worker unchanged.
 */
import { computeEnvelope, ensureCCWWithWidths, floorStack, type Envelope, type FloorStack, type PlotInput, type Regime } from "./envelope";
import { ringArea } from "./geometry/poly";
import { longestFrontage } from "./access";
import { checkConcept, conceptA, conceptB, trimForCore, type ConceptCheck } from "./concepts";
import {
  ACCESS_LARGE_GFA_SQM, ACCESS_LARGE_MIN_ROAD_M, ACCESS_MIN_FRONTAGE_M, ACCESS_MIN_ROAD_M, CITE,
  EXTRA_LARGE_AREA_SQM, FAR_MAX, HIGH_RISE_HEIGHT_M, OSR_MIN, PERMEABLE_SHARE_OF_OPEN_SPACE,
  type BuildingType, openSpaceShareOfLand, roadSetbackFromBoundary,
} from "./rules/ya9";

export type Status = "pass" | "fail" | "info";

export interface RuleRow {
  id: string;
  title: string;
  source: string;
  value: string; // what the rule allows or requires for this plot
  status: Status;
  note?: string;
}

export interface AnalyzeInput {
  plot: PlotInput;
  buildingType: BuildingType;
  floorHeight: number;
  regime: Regime | "auto";
  envelopeStep?: number;
  /** Average condo unit size for parking and unit count, m² (D-012). */
  avgUnitSqm?: number;
}

export interface Analysis {
  plotArea: number;
  regime: Regime;
  access: { frontage: number; roadWidth: number; ok: boolean; okLarge: boolean };
  maxGfaByFar: number;
  minOpenSpaceLand: number; // R6
  minOpenSpaceAtMaxGfa: number; // R2 at full FAR
  maxFootprint: number;
  envelope: Envelope;
  floors: FloorStack;
  envelopeGfa: number; // sum of floor plates (geometric capacity)
  achievableGfa: number; // capped by FAR, coverage and regime
  bindingConstraint: string;
  rules: RuleRow[];
  concepts: ConceptCheck[];
  /** Plain-language problems with the drawn plot itself. */
  warnings: string[];
}

function segsCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o = (p: [number, number], q: [number, number], r: [number, number]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
/** True when two edges that do not share a corner cross each other. */
export function selfIntersects(ring: [number, number][]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segsCross(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return true;
  }
  return false;
}

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

export { longestFrontage };

export function analyze(input: AnalyzeInput): Analysis {
  const plot = ensureCCWWithWidths(input.plot);
  const A = Math.abs(ringArea(plot.ring));
  const maxGfaByFar = FAR_MAX * A;

  const f10 = longestFrontage(plot, ACCESS_MIN_ROAD_M);
  const f18 = longestFrontage(plot, ACCESS_LARGE_MIN_ROAD_M);
  const accessOk = f10.length >= ACCESS_MIN_FRONTAGE_M;
  const accessOkLarge = f18.length >= ACCESS_MIN_FRONTAGE_M;

  const regime: Regime = input.regime === "auto" ? (accessOk ? "high" : "low") : input.regime;

  const share = openSpaceShareOfLand(input.buildingType);
  const minOpenSpaceLand = share * A;
  const minOpenSpaceAtMaxGfa = OSR_MIN * maxGfaByFar;
  const maxFootprint = A - Math.max(minOpenSpaceLand, minOpenSpaceAtMaxGfa);

  const envelope = computeEnvelope(plot, { regime, step: input.envelopeStep ?? 1, maxHeight: 400 });
  const floors = floorStack(plot, regime, input.floorHeight);
  const envelopeGfa = floors.gfa;

  // Capacity: each floor can use at most its plate and at most the footprint cap
  // (open space must stay uncovered all the way up, so no floor may exceed it).
  const coverageCapped = floors.floors.reduce((s, f) => s + Math.min(f.area, maxFootprint), 0);
  const caps: [string, number][] = [
    ["FAR 7 : 1 (R1)", maxGfaByFar],
    ["Envelope and open space (R6/R7/R8/R11)", coverageCapped],
  ];
  if (regime === "low") caps.push(["Under 10,000 m² to stay below MR33 (R13)", EXTRA_LARGE_AREA_SQM - 1]);
  if (regime === "high" && !accessOkLarge) caps.push(["30,000 m² limit without an 18 m road (R14)", ACCESS_LARGE_GFA_SQM]);
  const [bindingConstraint, achievableGfa] = caps.reduce((m, c) => (c[1] < m[1] ? c : m));

  const roadWs = plot.roadWidths.filter((w): w is number => w != null);
  const rules: RuleRow[] = [
    { ...CITE.R1, value: `max ${fmt(maxGfaByFar)} m² GFA (7 × ${fmt(A)} m²)`, status: achievableGfa <= maxGfaByFar + 1e-6 ? "pass" : "fail" },
    { ...CITE.R2, value: `open space ≥ 4.5% of GFA = ${fmt(minOpenSpaceAtMaxGfa)} m² at full FAR`, status: "info" },
    { ...CITE.R3, value: `≥ ${fmt(PERMEABLE_SHARE_OF_OPEN_SPACE * Math.max(minOpenSpaceLand, minOpenSpaceAtMaxGfa))} m² permeable (50% of open space)`, status: "info" },
    { ...CITE.R6, value: `${share * 100}% of land uncovered = ${fmt(minOpenSpaceLand)} m², footprint ≤ ${fmt(maxFootprint)} m²`, status: "info",
      note: minOpenSpaceAtMaxGfa > minOpenSpaceLand ? "OSR at full FAR is the stricter open-space rule" : "BMA 30%/10% of land is the stricter open-space rule" },
    { ...CITE.R7, value: roadWs.length ? roadWs.map((w) => `${w} m road → ${fmt(roadSetbackFromBoundary(w, true), 1)} m`).join("; ") : "no road edge marked", status: roadWs.length ? "info" : "fail",
      note: roadWs.length ? undefined : "A plot needs at least one edge on a public road" },
    { ...CITE.R8, value: roadWs.length ? roadWs.map((w) => `${w} m road → h ≤ 2 × (${w} m + d)`).join("; ") : "n/a", status: "info" },
    { ...CITE.R11, value: "2 m up to 9 m height, 3 m above", status: "info" },
    { ...CITE.R13, value: `${regime === "high" ? "High-rise envelope (≥ 23 m or ≥ 10,000 m²)" : "Low-rise envelope (< 23 m and < 10,000 m²)"}`, status: "info",
      note: input.regime === "auto" ? (accessOk ? "Road access allows high-rise" : "Road access too narrow for high-rise, capped at 23 m") : "Set manually" },
    { ...CITE.R14, value: `${fmt(f10.length, 1)} m continuous frontage on roads ≥ 10 m (needs 12 m)`, status: regime === "low" ? "info" : accessOk ? "pass" : "fail",
      note: accessOkLarge ? "Also qualifies above 30,000 m² (18 m road)" : "Above 30,000 m² needs 12 m frontage on an 18 m road" },
    { ...CITE.R16, value: regime === "high" ? "6 m from every boundary, above and below ground" : "not triggered in low-rise envelope", status: "info" },
  ];

  const ctx = { plot, buildingType: input.buildingType, floorHeight: input.floorHeight, maxFootprint };
  const unit = input.avgUnitSqm ?? 45;
  const concepts = [conceptA(ctx), conceptB(ctx)].map((c) => checkConcept(trimForCore(c, ctx, unit), ctx, unit));

  const warnings: string[] = [];
  if (selfIntersects(input.plot.ring as [number, number][])) warnings.push("The plot outline crosses itself, so its area and setbacks are not meaningful. Drag a corner to untangle it, or draw the plot again.");
  if (A < 1) warnings.push("The plot has almost no area. Draw at least three corners that are not in a line.");
  else if (!floors.floors.length) warnings.push(`Nothing can be built: after the road and boundary setbacks this ${fmt(A)} m² plot has no floor plate left. Try a larger plot or check the road edges.`);
  else if (concepts.every((c) => !c.concept.floors.length)) warnings.push(`No concept fits: the largest floor plate left after setbacks is ${fmt(Math.max(...floors.floors.map((f) => f.area)))} m², too small for a usable floor with a core. Try a larger plot.`);
  if (!roadWs.length) warnings.push("No edge is marked as a public road. Mark the road edge in the Edges table.");

  return {
    plotArea: A, regime, concepts, warnings,
    access: { frontage: f10.length, roadWidth: f10.width, ok: accessOk, okLarge: accessOkLarge },
    maxGfaByFar, minOpenSpaceLand, minOpenSpaceAtMaxGfa, maxFootprint,
    envelope, floors, envelopeGfa, achievableGfa, bindingConstraint, rules,
  };
}

export { HIGH_RISE_HEIGHT_M };
