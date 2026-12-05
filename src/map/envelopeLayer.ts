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
import type { Poly, Ring } from "../engine/geometry/poly";
import { difference, polysToPaths, toPolys } from "../engine/geometry/poly";

export type View = "envelope" | "A" | "B";

const ENVELOPE_COLOR = 0x2f6fb0;
const CAP_COLOR = 0x5a8fc8;
const FLOOR_LINE = 0x1d3f63;
const CONCEPT_COLORS: Record<string, number> = { podium: 0xcdbfa9, tower: 0xd9875a, block: 0x7f9c78 };
const SLAB_GAP = 0.25; // visible gap between floors, m
const FIRE_COLOR = 0xc8453a;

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
function conceptMeshes(c: Concept): THREE.Object3D[] {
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
    out.push(new THREE.Mesh(geom(pos), new THREE.MeshLambertMaterial({ color: CONCEPT_COLORS[part], side: THREE.DoubleSide })));
  }
  out.push(new THREE.LineSegments(geom(lines), new THREE.LineBasicMaterial({ color: 0x3d3a36, transparent: true, opacity: 0.55 })));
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
  setData(origin: [number, number], analysis: Analysis | null, view: View = "envelope") {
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
      for (const o of conceptMeshes(concept)) this.content.add(o);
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
