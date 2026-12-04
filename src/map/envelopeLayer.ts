/**
 * Single Three.js custom layer for ALL plot geometry (D-016): the translucent
 * envelope, floor-plate outlines and, later, concept massing. MapLibre's own
 * fill-extrusion is used only for the surrounding city, so the plot geometry
 * shares one depth pass and does not z-fight with itself.
 *
 * Scene units: local metres, x east, y north, z up, origin at `origin`.
 */
import * as THREE from "three";
import * as maplibregl from "maplibre-gl";
import { type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from "maplibre-gl";
import type { Analysis } from "../engine/analyze";
import type { Poly, Ring } from "../engine/geometry/poly";
import { difference, toPaths, toPolys } from "../engine/geometry/poly";
import { Paths64 } from "clipper2-js";

const ENVELOPE_COLOR = 0x2f6fb0;
const CAP_COLOR = 0x5a8fc8;
const FLOOR_LINE = 0x1d3f63;

function polysToPaths(polys: Poly[]): Paths64 {
  const ps = new Paths64();
  for (const p of polys) {
    for (const r of toPaths([p.outer, ...p.holes])) ps.push(r);
  }
  return ps;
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
  setData(origin: [number, number], analysis: Analysis | null) {
    this.origin = origin;
    for (const c of [...this.content.children]) {
      this.content.remove(c);
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    }
    if (!analysis) { this.map?.triggerRepaint(); return; }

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
      for (const p of exposed) {
        if (p.outer.length >= 3) capFor(p, z1, caps);
      }
    }
    // Outline the envelope silhouette every 5 m so the slope reads clearly.
    for (const pl of plates) {
      if (Math.abs(pl.z / 5 - Math.round(pl.z / 5)) > 1e-6) continue;
      for (const p of pl.polys) ringLines(p.outer, pl.z, edges);
    }
    // Floor plates: outline of each floor at its top elevation.
    const floorLines: number[] = [];
    for (const f of analysis.floors.floors) for (const p of f.polys) {
      ringLines(p.outer, f.z, floorLines);
      for (const h of p.holes) ringLines(h, f.z, floorLines);
    }

    const wallMat = new THREE.MeshLambertMaterial({ color: ENVELOPE_COLOR, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const capMat = new THREE.MeshLambertMaterial({ color: CAP_COLOR, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    this.content.add(new THREE.Mesh(geom(walls), wallMat));
    this.content.add(new THREE.Mesh(geom(caps), capMat));
    this.content.add(new THREE.LineSegments(geom(edges), new THREE.LineBasicMaterial({ color: ENVELOPE_COLOR, transparent: true, opacity: 0.6 })));
    this.content.add(new THREE.LineSegments(geom(floorLines), new THREE.LineBasicMaterial({ color: FLOOR_LINE, transparent: true, opacity: 0.85 })));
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
