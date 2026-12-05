/**
 * Single Three.js custom layer for ALL plot geometry (D-016): the translucent
 * envelope, floor-plate outlines and the concept massing. MapLibre's own
 * fill-extrusion is used only for the surrounding city, so the plot geometry
 * shares one depth pass and does not z-fight with itself.
 *
 * Scene units: local metres, x east, y north, z up, origin at `origin`.
 */
import * as THREE from "three";
import * as maplibregl from "maplibre-gl";
import { type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from "maplibre-gl";
import type { Analysis } from "../engine/analyze";
import type { Concept, FireRoad } from "../engine/concepts";
import { STAIR_W, type Services } from "../engine/services";
import type { Poly, Ring } from "../engine/geometry/poly";
import { difference, polysToPaths, toPolys } from "../engine/geometry/poly";

export type View = "envelope" | "A" | "B";

const ENVELOPE_COLOR = 0x2f6fb0;
const CAP_COLOR = 0x5a8fc8;
const FLOOR_LINE = 0x1d3f63;
const CONCEPT_COLORS: Record<string, number> = { podium: 0xcdbfa9, tower: 0xd9875a, block: 0x7f9c78 };
const SLAB_GAP = 0.25; // visible gap between floors, m
const FIRE_COLOR = 0xc8453a;
const CORE_COLOR = 0x46505c;
const STAIR_COLOR = 0x6f7b88;
const RAMP_COLOR = 0xe2b842;
const BASEMENT_COLOR = 0x7d8a99;
const PARK_BAY_COLOR = 0xffffff;
const PARK_AISLE_COLOR = 0x3a4250;

/** A closed prism: walls plus top and bottom caps. */
function prism(ring: Ring, z0: number, z1: number, pos: number[]) {
  wallsFor(ring, z0, z1, pos);
  capFor({ outer: ring, holes: [] }, z1, pos);
  capFor({ outer: ring, holes: [] }, z0, pos);
}

/** Point at fraction t along a→b. */
const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/**
 * Core as stairs at both ends and the lift block between; basement levels as
 * translucent slabs; ramps as sloped yellow slabs, one per level.
 */
function serviceMeshes(sv: Services, inside: boolean): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const lines: number[] = [];
  if (sv.core) {
    const c = sv.core;
    const [r0, r1, r2, r3] = c.ring;
    const L = Math.hypot(r1[0] - r0[0], r1[1] - r0[1]);
    const t = Math.min(0.45, STAIR_W / L);
    const z0 = inside ? c.z0 : 0;
    const stairs: number[] = [], lifts: number[] = [];
    prism([r0, lerp(r0, r1, t), lerp(r3, r2, t), r3], z0, c.z1, stairs);
    prism([lerp(r0, r1, 1 - t), r1, r2, lerp(r3, r2, 1 - t)], z0, c.z1, stairs);
    prism([lerp(r0, r1, t), lerp(r0, r1, 1 - t), lerp(r3, r2, 1 - t), lerp(r3, r2, t)], z0, c.z1, lifts);
    out.push(new THREE.Mesh(geom(stairs), new THREE.MeshLambertMaterial({ color: STAIR_COLOR })));
    out.push(new THREE.Mesh(geom(lifts), new THREE.MeshLambertMaterial({ color: CORE_COLOR })));
    ringLines(c.ring, c.z1 + 0.02, lines);
  }
  if (inside) {
    const slabs: number[] = [];
    for (let k = 1; k <= sv.basement.levels; k++) {
      const z = -k * 3;
      for (const p of sv.basement.plate) { capFor(p, z, slabs); ringLines(p.outer, z, lines); }
    }
    for (const p of sv.basement.plate) ringLines(p.outer, 0.05, lines);
    out.push(new THREE.Mesh(geom(slabs), new THREE.MeshLambertMaterial({ color: BASEMENT_COLOR, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })));
    // Parking: the same bay layout on every level, bays as outlines, aisles as a light strip.
    const bayLines: number[] = [], aisle: number[] = [];
    for (let k = 1; k <= sv.basement.levels; k++) {
      const z = -k * 3 + 0.04;
      for (const b of sv.parking.bays) ringLines(b, z, bayLines);
      for (const a of sv.parking.aisles) capFor({ outer: a, holes: [] }, z, aisle);
    }
    if (aisle.length) out.push(new THREE.Mesh(geom(aisle), new THREE.MeshBasicMaterial({ color: PARK_AISLE_COLOR, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
    if (bayLines.length) out.push(new THREE.LineSegments(geom(bayLines), new THREE.LineBasicMaterial({ color: PARK_BAY_COLOR, transparent: true, opacity: 0.9 })));
    const ramp: number[] = [];
    for (const r of sv.ramps) {
      const [a, b, c, d] = r.quad; // a, b at the top; c, d at the bottom
      const T = 0.3;
      const P = (p: [number, number], z: number) => ramp.push(p[0], p[1], z);
      // deck
      P(a, r.zTop); P(b, r.zTop); P(c, r.zBottom); P(a, r.zTop); P(c, r.zBottom); P(d, r.zBottom);
      // underside
      P(a, r.zTop - T); P(c, r.zBottom - T); P(b, r.zTop - T); P(a, r.zTop - T); P(d, r.zBottom - T); P(c, r.zBottom - T);
      // long sides
      for (const [p, q] of [[b, c], [d, a]] as [[number, number], [number, number]][]) {
        const zp = p === b || p === a ? r.zTop : r.zBottom, zq = q === b || q === a ? r.zTop : r.zBottom;
        P(p, zp); P(q, zq); P(q, zq - T); P(p, zp); P(q, zq - T); P(p, zp - T);
      }
      lines.push(a[0], a[1], r.zTop + 0.02, b[0], b[1], r.zTop + 0.02);
    }
    out.push(new THREE.Mesh(geom(ramp), new THREE.MeshLambertMaterial({ color: RAMP_COLOR, side: THREE.DoubleSide })));
  }
  out.push(new THREE.LineSegments(geom(lines), new THREE.LineBasicMaterial({ color: 0x2b2f35, transparent: true, opacity: 0.6 })));
  return out;
}

function wallsFor(ring: Ring, z0: number, z1: number, pos: number[]) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % n];
    pos.push(ax, ay, z0, bx, by, z0, bx, by, z1, ax, ay, z0, bx, by, z1, ax, ay, z1);
  }
}

function capFor(poly: Poly, z: number, pos: number[]) {
  const contour = poly.outer.map(([x, y]) => new THREE.Vector2(x, y));
  const holes = poly.holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
  const all = [...contour, ...holes.flat()];
  for (const t of tris) for (const idx of t) pos.push(all[idx].x, all[idx].y, z);
}

function ringLines(ring: Ring, z: number, pos: number[]) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % n];
    pos.push(ax, ay, z, bx, by, z);
  }
}

function geom(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Solid floors: walls plus top and bottom caps, grouped by part for colour. */
function conceptMeshes(c: Concept, inside: boolean): THREE.Object3D[] {
  const byPart = new Map<string, number[]>();
  const lines: number[] = [];
  for (const f of c.floors) {
    const pos = byPart.get(f.part) ?? [];
    const top = f.z1 - SLAB_GAP;
    for (const p of f.polys) {
      wallsFor(p.outer, f.z0, top, pos);
      for (const h of p.holes) wallsFor(h, f.z0, top, pos);
      capFor(p, top, pos);
      capFor(p, f.z0, pos);
      ringLines(p.outer, top, lines);
    }
    byPart.set(f.part, pos);
  }
  const out: THREE.Object3D[] = [];
  for (const [part, pos] of byPart) {
    // "Show inside" turns the floors to glass so the core and ramps read through them.
    out.push(new THREE.Mesh(geom(pos), new THREE.MeshLambertMaterial({ color: CONCEPT_COLORS[part], side: THREE.DoubleSide,
      ...(inside ? { transparent: true, opacity: 0.07, depthWrite: false } : {}) })));
  }
  // In the inside view the floor outlines carry the massing, so they get stronger and take the part colour.
  out.push(new THREE.LineSegments(geom(lines), new THREE.LineBasicMaterial({ color: inside ? 0xa0522d : 0x3d3a36, transparent: true, opacity: inside ? 0.8 : 0.55 })));
  return out;
}

/** Fire-truck road as a flat red band just above the ground, the access gate stronger. */
function fireMeshes(f: FireRoad): THREE.Object3D[] {
  const band: number[] = [], gate: number[] = [], lines: number[] = [];
  for (const p of f.ring) {
    capFor(p, 0.12, band);
    ringLines(p.outer, 0.14, lines);
    for (const h of p.holes) ringLines(h, 0.14, lines);
  }
  for (const p of f.access) capFor(p, 0.16, gate);
  const mat = (opacity: number) => new THREE.MeshBasicMaterial({ color: FIRE_COLOR, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
  return [
    new THREE.Mesh(geom(band), mat(0.28)),
    new THREE.Mesh(geom(gate), mat(0.55)),
    new THREE.LineSegments(geom(lines), new THREE.LineBasicMaterial({ color: FIRE_COLOR, transparent: true, opacity: 0.9 })),
  ];
}

export class EnvelopeLayer implements CustomLayerInterface {
  id = "plot-3d";
  type = "custom" as const;
  renderingMode = "3d" as const;
  private map?: MLMap;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private content = new THREE.Group();
  private origin: [number, number] = [0, 0];

  constructor() {
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-0.5, -0.8, 1.2);
    this.scene.add(sun);
    this.scene.add(this.content);
  }

  onAdd(map: MLMap, gl: WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
  }

  onRemove() {
    this.renderer?.dispose();
  }

  /** Replace all plot geometry. `origin` is the lng/lat of the analysis frame origin. */
  setData(origin: [number, number], analysis: Analysis | null, view: View = "envelope", inside = false) {
    this.origin = origin;
    for (const c of [...this.content.children]) {
      this.content.remove(c);
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    }
    if (!analysis) { this.map?.triggerRepaint(); return; }
    const check = view === "envelope" ? null : analysis.concepts.find((c) => c.concept.id === view) ?? null;
    const concept = check?.concept ?? null;

    const plates = analysis.envelope.plates;
    const walls: number[] = [];
    const caps: number[] = [];
    const edges: number[] = [];
    for (let k = 0; k < plates.length; k++) {
      const z0 = k === 0 ? 0 : plates[k - 1].z;
      const z1 = plates[k].z;
      for (const p of plates[k].polys) {
        wallsFor(p.outer, z0, z1, walls);
        for (const h of p.holes) wallsFor(h, z0, z1, walls);
      }
      // Exposed roof of this slab: this plate minus the one above it.
      const above = plates[k + 1];
      const exposed = above ? toPolys(difference(polysToPaths(plates[k].polys), polysToPaths(above.polys))) : plates[k].polys;
      for (const p of exposed) if (p.outer.length >= 3) capFor(p, z1, caps);
    }
    for (const pl of plates) {
      if (Math.abs(pl.z / 5 - Math.round(pl.z / 5)) > 1e-6) continue;
      for (const p of pl.polys) ringLines(p.outer, pl.z, edges);
    }

    // With a concept shown, the envelope fades to a ghost so the massing reads first.
    const ghost = concept != null;
    const wallMat = new THREE.MeshLambertMaterial({ color: ENVELOPE_COLOR, transparent: true, opacity: ghost ? 0.1 : 0.22, side: THREE.DoubleSide, depthWrite: false });
    const capMat = new THREE.MeshLambertMaterial({ color: CAP_COLOR, transparent: true, opacity: ghost ? 0.14 : 0.35, side: THREE.DoubleSide, depthWrite: false });
    this.content.add(new THREE.Mesh(geom(walls), wallMat));
    this.content.add(new THREE.Mesh(geom(caps), capMat));
    this.content.add(new THREE.LineSegments(geom(edges), new THREE.LineBasicMaterial({ color: ENVELOPE_COLOR, transparent: true, opacity: ghost ? 0.3 : 0.6 })));

    if (concept) {
      for (const o of serviceMeshes(check!.services, inside)) this.content.add(o);
      for (const o of conceptMeshes(concept, inside)) this.content.add(o);
      if (check?.fire) for (const o of fireMeshes(check.fire)) this.content.add(o);
    } else {
      const floorLines: number[] = [];
      for (const f of analysis.floors.floors) for (const p of f.polys) {
        ringLines(p.outer, f.z, floorLines);
        for (const h of p.holes) ringLines(h, f.z, floorLines);
      }
      this.content.add(new THREE.LineSegments(geom(floorLines), new THREE.LineBasicMaterial({ color: FLOOR_LINE, transparent: true, opacity: 0.85 })));
    }
    this.map?.triggerRepaint();
  }

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
    if (!this.renderer || !this.map) return;
    const mc = maplibregl.MercatorCoordinate.fromLngLat(this.origin, 0);
    const s = mc.meterInMercatorCoordinateUnits();
    const model = new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z).scale(new THREE.Vector3(s, -s, s));
    const m = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix as unknown as number[]);
    this.camera.projectionMatrix = m.multiply(model);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
