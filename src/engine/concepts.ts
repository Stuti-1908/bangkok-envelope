/**
 * Two concept massings that fit the rules (D-012 in the plan, D-022 here):
 *  A. Podium + tower: high-rise envelope, aims for the full FAR.
 *  B. Low-rise block: stays under 23 m and 10,000 m² so MR 33 never applies.
 *
 * Generators only propose geometry. Whether a concept passes is decided by
 * `checkConcept`, which re-tests every floor against the rules independently.
 */
import { Paths64 } from "clipper2-js";
import { plateAt, type PlotInput, type Regime } from "./envelope";
import { type Poly, fromPath, edgeBand, segmentBuffer, intersect, pathsArea, polysToPaths, shrink, shrinkToArea, toPolys, union, difference, ringArea } from "./geometry/poly";
import { longestFrontage } from "./access";
import { layoutServices, RAMP_SLOPE, RAMP_W, MAX_BASEMENT_LEVELS, BASEMENT_LEVEL_M, type Services } from "./services";
import {
  ACCESS_LARGE_GFA_SQM, ACCESS_LARGE_MIN_ROAD_M, ACCESS_MIN_FRONTAGE_M, ACCESS_MIN_ROAD_M, CITE,
  EXTRA_LARGE_AREA_SQM, FAR_MAX, HIGH_RISE_HEIGHT_M, NET_TO_GROSS, OFFICE_LARGE_MIN_ROAD_M, OFFICE_LARGE_SQM,
  OSR_MIN, PERMEABLE_SHARE_OF_OPEN_SPACE, type BuildingType, openSpaceShareOfLand, parkingRequired,
} from "./rules/ya9";

export interface ConceptFloor {
  k: number; // 1-based floor number
  z0: number;
  z1: number;
  polys: Poly[];
  area: number;
  part: "podium" | "tower" | "block";
}

export interface Concept {
  id: "A" | "B";
  name: string;
  summary: string;
  floors: ConceptFloor[];
  gfa: number;
  height: number;
}

export interface ConceptContext {
  plot: PlotInput;
  buildingType: BuildingType;
  floorHeight: number;
  maxFootprint: number; // from open-space rules at full FAR (conservative)
}

/** Concept tuning (assumptions, D-022). */
export const PODIUM_FLOORS = 3;
export const TOWER_INSET_M = 3;
export const TOWER_MAX_PLATE_SQM = 1000;
export const TOWER_MIN_SHARE = 0.5;
const MIN_FLOOR_SQM = 80;

function floorFrom(region: Paths64, plot: PlotInput, k: number, fh: number, regime: Regime) {
  const plate = plateAt(plot, k * fh, regime);
  const cut = intersect(region, polysToPaths(plate.polys));
  return { polys: toPolys(cut), area: pathsArea(cut) };
}

export function conceptA(ctx: ConceptContext): Concept {
  const { plot, floorHeight: fh } = ctx;
  const A = Math.abs(ringArea(plot.ring));
  const gfaCap = FAR_MAX * A;
  const ground = polysToPaths(plateAt(plot, fh, "high").polys);
  const podium = shrinkToArea(ground, ctx.maxFootprint);
  let tower = shrinkToArea(shrink(podium, TOWER_INSET_M), TOWER_MAX_PLATE_SQM);
  if (pathsArea(tower) < MIN_FLOOR_SQM) tower = podium;
  const towerArea = pathsArea(tower);

  const floors: ConceptFloor[] = [];
  let gfa = 0;
  for (let k = 1; k <= 200; k++) {
    const part = k <= PODIUM_FLOORS ? "podium" : "tower";
    const f = floorFrom(part === "podium" ? podium : tower, plot, k, fh, "high");
    if (f.area < MIN_FLOOR_SQM || gfa + f.area > gfaCap) break;
    // Stop when the planes have cut a tower floor below half its typical plate: not a usable floor.
    if (part === "tower" && f.area < TOWER_MIN_SHARE * towerArea) break;
    floors.push({ k, z0: (k - 1) * fh, z1: k * fh, polys: f.polys, area: f.area, part });
    gfa += f.area;
  }
  const towerFloors = floors.filter((f) => f.part === "tower").length;
  return {
    id: "A", name: "Podium + tower",
    summary: `${Math.min(PODIUM_FLOORS, floors.length)}-floor podium, ${towerFloors}-floor tower set ${TOWER_INSET_M} m in from the podium edge`,
    floors, gfa, height: floors.length ? floors[floors.length - 1].z1 : 0,
  };
}

export function conceptB(ctx: ConceptContext): Concept {
  const { plot, floorHeight: fh } = ctx;
  const A = Math.abs(ringArea(plot.ring));
  const gfaCap = Math.min(FAR_MAX * A, EXTRA_LARGE_AREA_SQM - 1);
  const ground = polysToPaths(plateAt(plot, fh, "low").polys);
  // Size the block so every floor that fits under 23 m also fits under the GFA cap.
  const maxFloors = Math.floor((HIGH_RISE_HEIGHT_M - 0.01) / fh);
  const block = shrinkToArea(ground, Math.min(ctx.maxFootprint, gfaCap / maxFloors));
  const floors: ConceptFloor[] = [];
  let gfa = 0;
  for (let k = 1; k * fh < HIGH_RISE_HEIGHT_M; k++) {
    const f = floorFrom(block, plot, k, fh, "low");
    if (f.area < MIN_FLOOR_SQM || gfa + f.area > gfaCap) break;
    floors.push({ k, z0: (k - 1) * fh, z1: k * fh, polys: f.polys, area: f.area, part: "block" });
    gfa += f.area;
  }
  return {
    id: "B", name: "Low-rise block",
    summary: `${floors.length} floors under 23 m and under 10,000 m², so MR 33 does not apply`,
    floors, gfa, height: floors.length ? floors[floors.length - 1].z1 : 0,
  };
}

/** MR 33 ข้อ 3: an uncovered road at least 6 m wide around a high-rise, for fire trucks. */
export const FIRE_ROAD_M = 6;
/** MR 33 ข้อ 2: the 12 m access strip from the frontage to the building, kept clear for fire trucks. */
export const FIRE_ACCESS_M = 12;

export interface FireRoad {
  ring: Poly[]; // the 6 m band around the footprint that sits on the plot
  access: Poly[]; // the 12 m clear strip from the best frontage
  outside: number; // m² of the band that falls on neighbouring land
}

/**
 * Lay out the fire road: the footprint grown by 6 m with round corners (every
 * point within 6 m of the building), minus the building itself. Where that band
 * crosses a road edge, the public road carries the trucks; where it crosses a
 * neighbour edge it does not fit, and that area is reported (D-029).
 */
export function fireRoad(plot: PlotInput, footprint: Paths64): FireRoad {
  const grow = new Paths64();
  for (const p of footprint) grow.push(p);
  for (const path of footprint) {
    const r = fromPath(path);
    for (let i = 0; i < r.length; i++) for (const b of segmentBuffer(r[i], r[(i + 1) % r.length], FIRE_ROAD_M)) grow.push(b);
  }
  const band = difference(union(grow), footprint);
  const plotPaths = polysToPaths([{ outer: plot.ring, holes: [] }]);
  // Land the trucks may use: the plot, plus the public road beyond each road edge.
  const usable = new Paths64();
  for (const p of plotPaths) usable.push(p);
  const n = plot.ring.length;
  for (let i = 0; i < n; i++) {
    if (plot.roadWidths[i] == null) continue;
    for (const p of edgeBand(plot.ring[(i + 1) % n], plot.ring[i], Math.max(FIRE_ROAD_M, plot.roadWidths[i] as number), FIRE_ROAD_M)) usable.push(p);
  }
  const outside = pathsArea(difference(band, union(usable)));
  const ring = toPolys(intersect(band, plotPaths));

  // Access strip: 12 m centred on the longest road edge, running in to the building.
  let best = -1, bestLen = 0;
  for (let i = 0; i < n; i++) {
    if (plot.roadWidths[i] == null) continue;
    const a = plot.ring[i], b = plot.ring[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > bestLen) { bestLen = L; best = i; }
  }
  let access: Poly[] = [];
  if (best >= 0) {
    const a = plot.ring[best], b = plot.ring[(best + 1) % n];
    const ux = (b[0] - a[0]) / bestLen, uy = (b[1] - a[1]) / bestLen;
    const half = Math.min(FIRE_ACCESS_M, bestLen) / 2;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const strip = edgeBand([mx - ux * half, my - uy * half], [mx + ux * half, my + uy * half], FIRE_ROAD_M, 0);
    access = toPolys(difference(intersect(strip, plotPaths), footprint));
  }
  return { ring, access, outside };
}

/**
 * Generator side: drop top floors that are too small or too thin to hold the
 * core (lifts and stairs must run the full height). The checker re-tests the
 * result on its own.
 */
export function trimForCore(c: Concept, ctx: ConceptContext, avgUnitSqm: number): Concept {
  let floors = c.floors;
  for (let guard = 0; guard < 80 && floors.length > 1; guard++) {
    const gfa = floors.reduce((t, f) => t + f.area, 0);
    const units = ctx.buildingType === "condo" ? Math.floor((gfa * NET_TO_GROSS) / avgUnitSqm) : 0;
    const height = floors[floors.length - 1].z1;
    const isHigh = height >= HIGH_RISE_HEIGHT_M || gfa >= EXTRA_LARGE_AREA_SQM;
    const sv = layoutServices({ plot: ctx.plot, floors, isHighRise: isHigh, buildingType: ctx.buildingType, units, gfa,
      parkingSpaces: parkingRequired(ctx.buildingType, gfa, units, avgUnitSqm).spaces, skipBays: true });
    if (!sv.core || sv.core.fits) break;
    floors = floors.slice(0, -1);
  }
  if (floors === c.floors) return c;
  const gfa = floors.reduce((t, f) => t + f.area, 0);
  const towerFloors = floors.filter((f) => f.part === "tower").length;
  return {
    ...c, floors, gfa, height: floors[floors.length - 1].z1,
    summary: c.id === "A" ? `${Math.min(PODIUM_FLOORS, floors.length)}-floor podium, ${towerFloors}-floor tower set ${TOWER_INSET_M} m in from the podium edge` : c.summary,
  };
}

export type Status = "pass" | "fail" | "info";
export interface CheckRow { id: string; title: string; source: string; status: Status; value: string; note?: string }

export interface ConceptCheck {
  concept: Concept;
  rows: CheckRow[];
  passes: boolean;
  isHighRise: boolean;
  footprint: number;
  openSpace: number;
  units: number;
  parking: { spaces: number; basis: string };
  fire: FireRoad | null; // laid out only when MR 33 applies
  services: Services;
}

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

/** Independent rule check of a concept (never trusts the generator). */
export function checkConcept(c: Concept, ctx: ConceptContext, avgUnitSqm: number): ConceptCheck {
  const { plot, buildingType } = ctx;
  const A = Math.abs(ringArea(plot.ring));
  const gfa = c.floors.reduce((s, f) => s + f.area, 0);
  const height = c.height;
  const maxFloor = Math.max(0, ...c.floors.map((f) => f.area));
  const isHighRise = height >= HIGH_RISE_HEIGHT_M || gfa >= EXTRA_LARGE_AREA_SQM || maxFloor >= EXTRA_LARGE_AREA_SQM;

  const all = new Paths64();
  for (const f of c.floors) for (const p of polysToPaths(f.polys)) all.push(p);
  const fpPaths = all.length ? union(all) : new Paths64();
  const footprint = pathsArea(fpPaths);
  const openSpace = A - footprint;

  // Every floor must sit inside the plate allowed at its top, under the regime its own size triggers.
  let worst = 0, worstFloor = 0;
  for (const f of c.floors) {
    const plate = plateAt(plot, f.z1, isHighRise ? "high" : "low");
    const out = pathsArea(difference(polysToPaths(f.polys), polysToPaths(plate.polys)));
    if (out > worst) { worst = out; worstFloor = f.k; }
  }

  const share = openSpaceShareOfLand(buildingType);
  const f10 = longestFrontage(plot, ACCESS_MIN_ROAD_M);
  const f18 = longestFrontage(plot, ACCESS_LARGE_MIN_ROAD_M);
  const needsLarge = gfa > ACCESS_LARGE_GFA_SQM;
  const access = needsLarge ? f18 : f10;
  const accessOk = access.length >= ACCESS_MIN_FRONTAGE_M;
  const widest = Math.max(0, ...plot.roadWidths.map((w) => w ?? 0));
  const units = buildingType === "condo" ? Math.floor((gfa * NET_TO_GROSS) / avgUnitSqm) : 0;
  const parking = parkingRequired(buildingType, gfa, units, avgUnitSqm);

  const rows: CheckRow[] = [];
  if (!c.floors.length) rows.push({ id: "NONE", title: "Buildable floors", source: "Envelope", status: "fail", value: "no usable floor fits inside the setbacks on this plot" });
  rows.push(
    { ...CITE.R1, status: gfa <= FAR_MAX * A + 1e-6 ? "pass" : "fail", value: `${fmt(gfa)} of ${fmt(FAR_MAX * A)} m² (FAR ${fmt(gfa / A, 2)})` },
    { ...CITE.ENV, status: worst <= 0.5 ? "pass" : "fail", value: worst <= 0.5 ? `all ${c.floors.length} floors inside their allowed plate` : `floor ${worstFloor} is ${fmt(worst, 1)} m² outside` },
    { ...CITE.R6, status: openSpace + 1e-6 >= share * A ? "pass" : "fail", value: `${fmt(openSpace)} m² uncovered, needs ${fmt(share * A)} m² (${share * 100}%)` },
    { ...CITE.R2, status: openSpace + 1e-6 >= OSR_MIN * gfa ? "pass" : "fail", value: `${fmt((100 * openSpace) / Math.max(gfa, 1), 1)}% of GFA, needs 4.5%` },
    { ...CITE.R3, status: "info", value: `landscape ≥ ${fmt(PERMEABLE_SHARE_OF_OPEN_SPACE * Math.max(share * A, OSR_MIN * gfa))} m² as permeable ground` },
    { ...CITE.R13, status: "info", value: isHighRise ? `high-rise / extra-large (${fmt(height, 1)} m, ${fmt(gfa)} m²): MR 33 applies` : `${fmt(height, 1)} m and ${fmt(gfa)} m²: below MR 33 thresholds` },
    { ...CITE.R14, status: !isHighRise ? "pass" : accessOk ? "pass" : "fail",
      value: !isHighRise ? "not required below MR 33 thresholds" : `${fmt(access.length, 1)} m frontage on roads ≥ ${needsLarge ? 18 : 10} m, needs 12 m`,
      note: isHighRise && !accessOk ? `This plot's widest road is ${widest} m` : undefined },
  );
  const fire = isHighRise && fpPaths.length ? fireRoad(plot, fpPaths) : null;
  rows.push(fire
    ? { ...CITE.R15, status: fire.outside <= 0.5 ? "pass" : "fail",
        value: fire.outside <= 0.5 ? "6 m clear road fits all round, on the plot or the public road" : `${fmt(fire.outside)} m² of the 6 m road falls on neighbouring land`,
        note: "Drawn on the map. Assumes the building sides on a public road can use that road" }
    : { ...CITE.R15, status: "pass", value: "not required below MR 33 thresholds" });
  if (buildingType === "office") {
    const limited = gfa > OFFICE_LARGE_SQM;
    rows.push({ ...CITE.R5, status: !limited || widest >= OFFICE_LARGE_MIN_ROAD_M ? "pass" : "fail",
      value: limited ? `office over 10,000 m² needs a road ≥ 16 m (widest here ${widest} m)` : "office under 10,000 m², no road limit",
      note: limited && widest < OFFICE_LARGE_MIN_ROAD_M ? "Allowed anyway if within 500 m of a rail station; not checked" : undefined });
  }
  rows.push({ ...CITE.R18, status: "info", value: `${fmt(parking.spaces)} spaces (${parking.basis})${buildingType === "condo" ? `, about ${fmt(units)} units` : ""}`,
    note: buildingType === "condo" ? "Unit count assumes 75% of GFA is sellable. Source conflict on the 60 m² condition, see D-012" : undefined });
  const services = layoutServices({ plot, floors: c.floors, isHighRise, buildingType, units, gfa, parkingSpaces: parking.spaces });
  const sv = services;
  const ASSUMED = "Design assumption (D-031)";
  if (sv.core) rows.push({ id: "CORE", title: "Core: lifts and fire stairs", source: ASSUMED, status: sv.core.fits ? "pass" : "fail",
    value: `${sv.core.lifts} lifts + ${sv.core.stairs} stairs, ${fmt(sv.core.area)} m² a floor (${fmt((100 * sv.core.area) / Math.max(1, Math.min(...c.floors.map((f) => f.area))), 0)}% of the smallest floor)${sv.core.fits ? ", fits every floor" : ", does not fit the upper floors"}`,
    note: "Sizes are typical practice, not a regulation: lift count and stair rules not verified" });
  const pk = sv.parking;
  const bLevels = sv.basement.levels;
  const bArea = bLevels * sv.basement.area;
  rows.push({ id: "BSMT", title: "Basement parking", source: "BMA 2544 ข้อ 86, 88" + (isHighRise ? " + MR33 ข้อ 4" : ""), status: !bLevels && parking.spaces ? "fail" : pk.fits ? "pass" : "fail",
    value: !parking.spaces ? "none needed"
      : pk.perLevel ? `${fmt(pk.perLevel)} bays a level × ${bLevels} level${bLevels > 1 ? "s" : ""} = ${fmt(pk.capacity)}, needs ${fmt(parking.spaces)}` : "no room for a 2.4 × 5 m bay off a 6 m aisle",
    note: (pk.perLevel && !pk.fits ? `Would need more than ${MAX_BASEMENT_LEVELS} levels. ` : "") + "Bays 2.4 × 5 m at 90° to 6 m aisles, drawn on the map. " + (isHighRise ? "Kept 6 m from the boundary below ground (MR33 ข้อ 4). " : "Kept under the ground floor (assumption). ") + "Aisle links, turning and columns not checked" });
  if (parking.spaces) rows.push({ id: "FARB", title: "Floor area if basements count", source: "PLAN ข้อ 3, ข้อ 54", status: "info",
    value: `${fmt(gfa + bArea)} m² (FAR ${fmt((gfa + bArea) / A, 2)}) with ${fmt(bArea)} m² of basement`,
    note: "PLAN counts the floor area of every floor and only exempts extra public parking near rail stations (ข้อ 54). Whether basements or required parking count is not settled by the texts I read; not verified" });
  if (bLevels) rows.push({ id: "RAMP", title: "Car ramp", source: "BMA 2544 ข้อ 99 + D-031", status: sv.rampFits ? "pass" : "fail",
    value: sv.rampFits ? `${RAMP_W} m two-way, straight at ${RAMP_SLOPE * 100}% (max 15%), ${BASEMENT_LEVEL_M} m rise a flight (max 5 m), inside the ground floor clear of the core` : "no room for a straight ramp under the ground floor",
    note: "Slope and rise per flight from BMA ข้อ 99. Ramp width is not stated there; 6 m matches the two-way entrance width in ข้อ 88 (assumption)" });
  if (buildingType === "condo") rows.push({ ...CITE.EIA, status: "info", value: units >= 80 || gfa >= 4000 ? "likely required (80+ units or 4,000+ m²)" : "likely not required", note: "Threshold not verified against the notification" });

  return { concept: c, rows, passes: rows.every((r) => r.status !== "fail"), isHighRise, footprint, openSpace, units, parking, fire, services };
}
