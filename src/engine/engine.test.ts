import { describe, expect, it } from "vitest";
import { formatRaiNganWah, toRaiNganWah } from "./units";
import { makeFrame } from "./projection";
import { heightPlaneSetback, neighbourSetback, roadSetbackFromBoundary } from "./rules/ya9";
import { computeEnvelope, plateAt, type PlotInput } from "./envelope";
import { analyze, longestFrontage } from "./analyze";
import { difference, intersect, pathsArea, polysToPaths, shrink, shrinkToArea, toPaths } from "./geometry/poly";

// 40 m wide (x) by 30 m deep (y); edge 0 is the south edge.
const rect = (south: number | null): PlotInput => ({
  ring: [[0, 0], [40, 0], [40, 30], [0, 30]],
  roadWidths: [south, null, null, null],
});

describe("units", () => {
  it("converts m² to rai-ngan-wah", () => {
    expect(toRaiNganWah(1600)).toEqual({ rai: 1, ngan: 0, wah: 0 });
    expect(toRaiNganWah(2000)).toEqual({ rai: 1, ngan: 1, wah: 0 });
    expect(formatRaiNganWah(1604)).toBe("1-0-1.0");
    expect(formatRaiNganWah(1199.99999)).toBe("0-3-0.0");
  });
});

describe("projection", () => {
  it("round-trips and has metre scale near Bangkok", () => {
    const f = makeFrame([100.583, 13.734]);
    const p = f.toLocal([100.584, 13.735]);
    expect(p[0]).toBeCloseTo(108.2, 0); // 0.001° lng ≈ 108 m at 13.7° N
    expect(p[1]).toBeCloseTo(110.6, 0); // 0.001° lat ≈ 110.6 m
    const back = f.toLngLat(p);
    expect(back[0]).toBeCloseTo(100.584, 9);
    expect(back[1]).toBeCloseTo(13.735, 9);
  });
});

describe("R7 road setback (BMA ข้อ 50)", () => {
  it("measures from centreline under 10 m, from boundary at 10 m and above", () => {
    expect(roadSetbackFromBoundary(5, true)).toBe(3.5); // 6 from centre on a 5 m road
    expect(roadSetbackFromBoundary(6, true)).toBe(3);
    expect(roadSetbackFromBoundary(8, true)).toBe(2);
    expect(roadSetbackFromBoundary(10, true)).toBe(1);
    expect(roadSetbackFromBoundary(20, true)).toBe(2);
    expect(roadSetbackFromBoundary(24, true)).toBe(2);
    expect(roadSetbackFromBoundary(4, false)).toBe(1); // small house: 3 m from centre
    expect(roadSetbackFromBoundary(8, false)).toBe(0);
  });
});

describe("R8 height plane and R11", () => {
  it("adds max(0, z/2 - W)", () => {
    expect(heightPlaneSetback(16, 8)).toBe(0);
    expect(heightPlaneSetback(30, 8)).toBe(7);
    expect(neighbourSetback(9)).toBe(2);
    expect(neighbourSetback(9.01)).toBe(3);
  });
});

describe("plates", () => {
  it("low-rise plate on a 10 m road is the exact offset rectangle", () => {
    // road edge: 1 m (W/10); other edges: 2 m openings rule at z = 3
    const p = plateAt(rect(10), 3, "low");
    expect(p.area).toBeCloseTo(36 * 27, 0);
  });

  it("each rule visibly changes the plate", () => {
    const base = plateAt(rect(10), 9, "low").area; // 2 m sides
    const above9 = plateAt(rect(10), 10, "low").area; // 3 m sides
    expect(above9).toBeLessThan(base);
    const narrow = plateAt(rect(8), 3, "low").area; // 8 m road: 2 m from boundary
    expect(narrow).toBeCloseTo(36 * 26, 0);
  });

  it("high-rise plate uses 6 m everywhere and the 2:1 plane cuts the road side", () => {
    expect(plateAt(rect(10), 30, "high").area).toBeCloseTo(28 * 18, 0); // plane 5 < 6
    expect(plateAt(rect(10), 50, "high").area).toBeCloseTo(28 * 9, 0); // plane 15
  });

  it("envelope closes where the plane meets the back setback", () => {
    // z/2 - 10 = 24 at z = 68
    const env = computeEnvelope(rect(10), { regime: "high", step: 1, maxHeight: 400 });
    expect(env.height).toBe(67);
  });

  it("low-rise envelope never reaches 23 m", () => {
    const env = computeEnvelope(rect(10), { regime: "low", step: 1, maxHeight: 400 });
    expect(env.height).toBeLessThan(23);
    expect(env.height).toBeGreaterThan(22.9);
  });

  it("handles a concave L-shaped plot", () => {
    const L: PlotInput = {
      ring: [[0, 0], [30, 0], [30, 15], [15, 15], [15, 30], [0, 30]],
      roadWidths: [null, null, null, null, null, null],
    };
    // Sharp inner L is 26 × 11 + 11 × 15 = 451. The true set of points >= 2 m
    // from the boundary also keeps the 2 × 2 corner square minus the quarter
    // circle around the reflex vertex: + (4 - π).
    expect(plateAt(L, 3, "low").area).toBeCloseTo(451 + 4 - Math.PI, 1);
  });

  it("keeps edge attributes when the ring is drawn clockwise", () => {
    const cw: PlotInput = { ring: [[0, 0], [0, 30], [40, 30], [40, 0]], roadWidths: [null, null, null, 10] };
    expect(plateAt(cw, 3, "low").area).toBeCloseTo(36 * 27, 0);
  });
});

describe("analysis", () => {
  it("floor areas add up", () => {
    const a = analyze({ plot: rect(10), buildingType: "condo", floorHeight: 3, regime: "high" });
    const sum = a.floors.floors.reduce((s, f) => s + f.area, 0);
    expect(a.floors.gfa).toBeCloseTo(sum, 6);
    expect(a.maxGfaByFar).toBeCloseTo(7 * 1200, 6);
  });

  it("a 7 m soi cannot take a high-rise, so the regime drops to low", () => {
    const a = analyze({ plot: rect(7), buildingType: "condo", floorHeight: 3, regime: "auto" });
    expect(a.access.ok).toBe(false);
    expect(a.regime).toBe("low");
    expect(a.envelope.height).toBeLessThan(23);
  });

  it("condo vs office changes the BMA open-space rule, but OSR at full FAR binds both in ย.9", () => {
    const c = analyze({ plot: rect(10), buildingType: "condo", floorHeight: 3, regime: "high" });
    const o = analyze({ plot: rect(10), buildingType: "office", floorHeight: 3, regime: "high" });
    expect(c.minOpenSpaceLand).toBeCloseTo(0.3 * 1200, 6);
    expect(o.minOpenSpaceLand).toBeCloseTo(0.1 * 1200, 6);
    // 4.5% × 7 = 31.5% of land > 30% > 10%
    expect(c.minOpenSpaceAtMaxGfa).toBeCloseTo(0.315 * 1200, 6);
    expect(c.maxFootprint).toBeCloseTo(o.maxFootprint, 6);
  });

  it("frontage adds up collinear edges on the same road", () => {
    const plot: PlotInput = { ring: [[0, 0], [6, 0], [13, 0], [13, 20], [0, 20]], roadWidths: [10, 10, null, null, null] };
    expect(longestFrontage(plot, 10).length).toBeCloseTo(13, 6);
  });
});

describe("offset helpers", () => {
  it("shrinks a rectangle by exactly d on every side", () => {
    const r = toPaths([[[0, 0], [40, 0], [40, 30], [0, 30]]]);
    expect(pathsArea(shrink(r, 5))).toBeCloseTo(30 * 20, 3);
    expect(pathsArea(shrinkToArea(r, 600))).toBeCloseTo(600, 0);
  });
});

describe("concepts", () => {
  const big = (w: number): PlotInput => ({ ring: [[0, 0], [60, 0], [60, 50], [0, 50]], roadWidths: [w, null, null, null] });

  it("on a 7 m soi the tower fails road access and the low-rise block passes", () => {
    const a = analyze({ plot: big(7), buildingType: "condo", floorHeight: 3, regime: "auto" });
    const [A, B] = a.concepts;
    expect(A.isHighRise).toBe(true);
    expect(A.rows.find((r) => r.id === "R14")?.status).toBe("fail");
    expect(A.passes).toBe(false);
    expect(B.isHighRise).toBe(false);
    expect(B.passes).toBe(true);
    expect(B.concept.height).toBeLessThan(23);
    expect(B.concept.gfa).toBeLessThan(10000);
  });

  it("on an 18 m road the tower passes every hard rule and stays within FAR", () => {
    const a = analyze({ plot: big(18), buildingType: "condo", floorHeight: 3, regime: "auto" });
    const A = a.concepts[0];
    expect(A.passes).toBe(true);
    expect(A.concept.gfa).toBeLessThanOrEqual(7 * 3000 + 1e-6);
    expect(A.concept.gfa).toBeGreaterThan(B_MIN);
    // floor areas add up
    expect(A.concept.floors.reduce((s, f) => s + f.area, 0)).toBeCloseTo(A.concept.gfa, 6);
  });

  it("office over 10,000 m² on a 10 m road fails the PLAN use limit", () => {
    const a = analyze({ plot: big(10), buildingType: "office", floorHeight: 3.6, regime: "auto" });
    const A = a.concepts[0];
    expect(A.concept.gfa).toBeGreaterThan(10000);
    expect(A.rows.find((r) => r.id === "R5")?.status).toBe("fail");
  });

  it("condo parking switches basis at 60 m² units", () => {
    const small = analyze({ plot: big(18), buildingType: "condo", floorHeight: 3, regime: "auto", avgUnitSqm: 45 }).concepts[0];
    const large = analyze({ plot: big(18), buildingType: "condo", floorHeight: 3, regime: "auto", avgUnitSqm: 80 }).concepts[0];
    expect(small.parking.basis).toContain("120");
    expect(large.parking.spaces).toBe(Math.max(large.units, Math.ceil(large.concept.gfa / 120)));
  });
});

const B_MIN = 10000;

describe("fire road (MR33 ข้อ 3)", () => {
  it("a 6 m band round a high-rise fits inside the 6 m setbacks and is drawn", () => {
    const a = analyze({ plot: { ring: [[0, 0], [60, 0], [60, 50], [0, 50]], roadWidths: [18, null, null, null] }, buildingType: "condo", floorHeight: 3, regime: "auto" });
    const A = a.concepts[0];
    expect(A.fire).not.toBeNull();
    expect(A.fire!.outside).toBeLessThan(0.5);
    expect(A.rows.find((r) => r.id === "R15")?.status).toBe("pass");
    // band area is at least perimeter × 6 of the footprint (plus round corners, clipped to the plot)
    const ringArea = A.fire!.ring.reduce((s, p) => s + Math.abs(pathsArea(toPaths([p.outer]))), 0);
    expect(ringArea).toBeGreaterThan(200);
    expect(A.fire!.access.length).toBeGreaterThan(0);
  });

  it("flags a building too close to a neighbour for the truck road", async () => {
    const { fireRoad } = await import("./concepts");
    const plot: PlotInput = { ring: [[0, 0], [40, 0], [40, 30], [0, 30]], roadWidths: [10, null, null, null] };
    // footprint 2 m off the east neighbour: 4 m of the band is on the neighbour's land
    const fp = toPaths([[[6, 6], [38, 6], [38, 24], [6, 24]]]);
    const f = fireRoad(plot, fp);
    expect(f.outside).toBeGreaterThan(4 * 18);
  });

  it("low-rise concept B needs no fire road", () => {
    const a = analyze({ plot: { ring: [[0, 0], [60, 0], [60, 50], [0, 50]], roadWidths: [7, null, null, null] }, buildingType: "condo", floorHeight: 3, regime: "auto" });
    expect(a.concepts[1].fire).toBeNull();
    expect(a.concepts[1].rows.find((r) => r.id === "R15")?.status).toBe("pass");
  });
});

describe("cores, basements and ramps (D-031)", () => {
  const plot = (w: number): PlotInput => ({ ring: [[0, 0], [60, 0], [60, 50], [0, 50]], roadWidths: [w, null, null, null] });

  it("puts a core inside every floor of the tower and a ramp under the ground floor", () => {
    const A = analyze({ plot: plot(18), buildingType: "condo", floorHeight: 3, regime: "auto" }).concepts[0];
    const s = A.services;
    expect(s.core?.fits).toBe(true);
    for (const f of A.concept.floors) {
      const out = pathsArea(difference(toPaths([s.core!.ring]), polysToPaths(f.polys)));
      expect(out).toBeLessThan(0.05);
    }
    expect(s.core!.z1).toBeGreaterThan(A.concept.height);
    expect(s.basement.levels).toBeGreaterThan(0);
    expect(s.basement.levels * s.basement.area).toBeGreaterThanOrEqual(s.basement.needed);
    expect(s.rampFits).toBe(true);
    expect(s.ramps).toHaveLength(s.basement.levels);
    // ramp sits under the ground floor and clear of the core
    const ramp = toPaths([s.ramps[0].quad]);
    expect(pathsArea(difference(ramp, polysToPaths(A.concept.floors[0].polys)))).toBeLessThan(0.05);
    expect(pathsArea(intersect(ramp, toPaths([s.core!.ring])))).toBeLessThan(0.05);
  });

  it("keeps a high-rise basement 6 m from the boundary (MR33 ข้อ 4)", () => {
    const A = analyze({ plot: plot(18), buildingType: "condo", floorHeight: 3, regime: "auto" }).concepts[0];
    expect(A.services.basement.area).toBeCloseTo(48 * 38, 0);
  });

  it("the 7 m soi results still hold with services added", () => {
    const [A, B] = analyze({ plot: plot(7), buildingType: "condo", floorHeight: 3, regime: "auto" }).concepts;
    expect(A.passes).toBe(false);
    expect(B.passes).toBe(true);
    expect(B.services.core?.fits).toBe(true);
  });

  it("stays fast on a big plot", () => {
    const big: PlotInput = { ring: [[0, 0], [150, 0], [150, 120], [0, 120]], roadWidths: [30, null, null, null] };
    const t0 = performance.now();
    analyze({ plot: big, buildingType: "condo", floorHeight: 3, regime: "auto" });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe("generator respects the core", () => {
  it("drops top floors too thin for the core, and slides the core so the ramp fits", () => {
    const A = analyze({ plot: rect(18), buildingType: "condo", floorHeight: 3, regime: "auto" }).concepts[0];
    expect(A.services.core?.fits).toBe(true);
    expect(A.services.rampFits).toBe(true);
    expect(A.rows.find((r) => r.id === "CORE")?.status).toBe("pass");
  });
});

describe("try to break it", () => {
  const run = (ring: [number, number][], roadWidths: (number | null)[], buildingType: "condo" | "office" = "condo") =>
    analyze({ plot: { ring, roadWidths }, buildingType, floorHeight: 3, regime: "auto" });
  const finite = (a: unknown) => !JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? "BAD" : v)).includes("BAD");

  it("a 10 × 10 m plot: setbacks leave nothing, no NaN, concepts fail cleanly", () => {
    const a = run([[0, 0], [10, 0], [10, 10], [0, 10]], [10, null, null, null]);
    expect(finite(a)).toBe(true);
    expect(a.achievableGfa).toBeGreaterThanOrEqual(0);
    for (const c of a.concepts) { expect(c.passes).toBe(false); expect(c.rows[0].id).toBe("NONE"); }
    expect(a.warnings.join(" ")).toMatch(/No concept fits|Nothing can be built/);
  });

  it("a self-intersecting bow-tie does not throw and returns finite numbers", () => {
    const a = run([[0, 0], [40, 30], [40, 0], [0, 30]], [10, null, null, null]);
    expect(finite(a)).toBe(true);
    expect(a.warnings.join(" ")).toMatch(/crosses itself/);
  });

  it("a 4 × 4 m plot leaves no plate at all and says so", () => {
    const a = run([[0, 0], [4, 0], [4, 4], [0, 4]], [10, null, null, null]);
    expect(finite(a)).toBe(true);
    expect(a.concepts.every((c) => !c.passes)).toBe(true);
    expect(a.warnings.length).toBeGreaterThan(0);
  });

  it("degenerate input: three points on a line, and repeated corners", () => {
    expect(finite(run([[0, 0], [20, 0], [40, 0]], [10, null, null]))).toBe(true);
    expect(finite(run([[0, 0], [0, 0], [40, 0], [40, 30], [0, 30]], [10, null, 10, null, null]))).toBe(true);
  });

  it("MR33 frontage flips from pass to fail just under 12 m", () => {
    // Corner plot: 12 m (then 11.9 m) on a 10 m road, the long side on a 6 m soi.
    const plot = (f: number) => run([[0, 0], [f, 0], [f, 60], [0, 60]], [10, null, null, 6]);
    expect(plot(12).access.ok).toBe(true);
    expect(plot(11.9).access.ok).toBe(false);
    const hi = (f: number) => plot(f).concepts.find((c) => c.isHighRise)?.rows.find((r) => r.id === "R14")?.status;
    expect(hi(11.9) ?? "fail").not.toBe("pass");
  });

  it("an office over 10,000 m² on a 10 m road fails R5 (needs 16 m)", () => {
    const a = run([[0, 0], [60, 0], [60, 50], [0, 50]], [10, null, null, null], "office");
    const big = a.concepts.find((c) => c.concept.gfa > 10000)!;
    expect(big.rows.find((r) => r.id === "R5")!.status).toBe("fail");
    const ok = run([[0, 0], [60, 0], [60, 50], [0, 50]], [16, null, null, null], "office").concepts.find((c) => c.concept.gfa > 10000)!;
    expect(ok.rows.find((r) => r.id === "R5")!.status).toBe("pass");
  });

  it("parking bays are 2.4 × 5 m, inside the basement, clear of the core and ramp", () => {
    const c = run([[0, 0], [60, 0], [60, 50], [0, 50]], [18, null, null, null]).concepts[0];
    const p = c.services.parking;
    expect(p.perLevel).toBeGreaterThan(30);
    expect(p.capacity).toBeGreaterThanOrEqual(c.parking.spaces);
    const plate = polysToPaths(c.services.basement.plate);
    for (const b of p.bays) {
      const ab = Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1]), bc = Math.hypot(b[2][0] - b[1][0], b[2][1] - b[1][1]);
      expect([ab, bc].sort((x, y) => x - y)).toEqual([expect.closeTo(2.4, 6), expect.closeTo(5, 6)]);
      expect(pathsArea(difference(toPaths([b]), plate))).toBeLessThan(0.05);
      expect(pathsArea(intersect(toPaths([b]), toPaths([c.services.core!.ring])))).toBeLessThan(0.05);
    }
  });
});

describe("presets", () => {
  it("every preset finishes quickly (the L-shape used to hang in the inset) and gives the expected verdicts", async () => {
    const presets = (await import("../site/presets.json")).default as unknown as { id: string; ring: [number, number][]; roadWidths: (number | null)[] }[];
    const verdict: Record<string, string> = {};
    for (const p of presets) {
      const f = makeFrame(p.ring[0]);
      const t0 = performance.now();
      const a = analyze({ plot: { ring: p.ring.map((c) => f.toLocal(c) as [number, number]), roadWidths: p.roadWidths }, buildingType: "condo", floorHeight: 3, regime: "auto" });
      expect(performance.now() - t0).toBeLessThan(5000);
      verdict[p.id] = a.concepts.map((c) => (c.passes ? "pass" : "fail")).join("/");
    }
    expect(verdict).toEqual({ corner: "pass/pass", lshape: "pass/pass", narrow: "fail/pass" });
  }, 30000);
});
