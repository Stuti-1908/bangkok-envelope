/**
 * Zone ย.9 (sub-zone ย.9-19, Thonglor) rule constants with their legal sources.
 * Every number here was read from the source text, see DECISIONS.md D-002, D-003.
 *
 * Sources
 *  PLAN  : Ministerial Regulation enforcing the Bangkok Comprehensive Plan B.E. 2556,
 *          Royal Gazette vol. 130 part 41 ก, 16 May 2556
 *  BMA   : Bangkok Metropolitan Administration Building Control Ordinance B.E. 2544
 *  MR55  : Ministerial Regulation No. 55 (B.E. 2543), Building Control Act
 *  MR33  : Ministerial Regulation No. 33 (B.E. 2535), Building Control Act
 */

export type BuildingType = "condo" | "office";

export interface Citation {
  id: string;
  title: string;
  source: string;
}

export const CITE = {
  R1: { id: "R1", title: "Floor area ratio (FAR)", source: "PLAN ข้อ 16(1)" },
  R2: { id: "R2", title: "Open space ratio (OSR)", source: "PLAN ข้อ 16(2)" },
  R3: { id: "R3", title: "Permeable ground", source: "PLAN ข้อ 16(2)" },
  R6: { id: "R6", title: "Uncovered open space (share of land)", source: "BMA ข้อ 52" },
  R7: { id: "R7", title: "Setback from public road", source: "BMA ข้อ 50 / MR55 ข้อ 41" },
  R8: { id: "R8", title: "Height plane: 2 × distance to far side of road", source: "BMA ข้อ 49 / MR55 ข้อ 44" },
  R11: { id: "R11", title: "Openings from neighbour boundary", source: "BMA ข้อ 54 / MR55 ข้อ 50" },
  R13: { id: "R13", title: "High-rise / extra-large thresholds", source: "MR33 ข้อ 1" },
  R14: { id: "R14", title: "Road access for high-rise / extra-large", source: "MR33 ข้อ 2" },
  R16: { id: "R16", title: "High-rise 6 m from neighbours and road", source: "MR33 ข้อ 4" },
} as const satisfies Record<string, Citation>;

/** PLAN ข้อ 16(1): FAR not more than 7 : 1. */
export const FAR_MAX = 7;
/** PLAN ข้อ 16(2): OSR not less than 4.5% of total floor area. */
export const OSR_MIN = 0.045;
/** PLAN ข้อ 16(2): permeable ground for trees >= 50% of the open space. */
export const PERMEABLE_SHARE_OF_OPEN_SPACE = 0.5;

/** BMA ข้อ 52: residential 30/100 of land; non-residential 10/100 of land. */
export function openSpaceShareOfLand(type: BuildingType): number {
  return type === "condo" ? 0.3 : 0.1;
}

/** MR33 ข้อ 1. */
export const HIGH_RISE_HEIGHT_M = 23;
export const EXTRA_LARGE_AREA_SQM = 10000;

/** MR33 ข้อ 2 site access. */
export const ACCESS_MIN_FRONTAGE_M = 12;
export const ACCESS_MIN_ROAD_M = 10;
export const ACCESS_LARGE_GFA_SQM = 30000;
export const ACCESS_LARGE_MIN_ROAD_M = 18;

/** MR33 ข้อ 4: outermost part of a high-rise/extra-large building >= 6 m from others' land and public roads. */
export const HIGH_RISE_SETBACK_M = 6;

/**
 * R7, BMA ข้อ 50 (mirrors MR55 ข้อ 41). Returns the setback measured from the
 * plot's road boundary, assuming the boundary is the road edge and the
 * centreline lies W/2 beyond it (D-008).
 *
 * `listed` = building over 2 storeys or 8 m, large, commercial or public building,
 * i.e. every condo or office we model. Not listed = residential up to 3 storeys
 * or 10 m and up to 1,000 m², which only has the < 6 m road rule.
 */
export function roadSetbackFromBoundary(roadWidthM: number, listed: boolean): number {
  const W = roadWidthM;
  const fromCentre = (d: number) => Math.max(0, d - W / 2);
  if (!listed) return W < 6 ? fromCentre(3) : 0;
  if (W < 10) return fromCentre(6); // also covers the < 6 m case (6 > 3)
  if (W <= 20) return W / 10;
  return 2;
}

/**
 * R8, BMA ข้อ 49 / MR55 ข้อ 44: height at a point <= 2 × horizontal distance to
 * the opposite boundary of the road. At elevation z this is an extra setback from
 * the plot's road boundary of max(0, z/2 - W).
 */
export function heightPlaneSetback(z: number, roadWidthM: number): number {
  return Math.max(0, z / 2 - roadWidthM);
}

/**
 * R11, BMA ข้อ 54: openings, doors, windows, vents or balconies on floors up to 2
 * or up to 9 m must be >= 2 m from the boundary; floor 3 up or over 9 m >= 3 m.
 * We assume every facade has openings (D-018).
 */
export function neighbourSetback(z: number): number {
  return z <= 9 ? 2 : 3;
}
