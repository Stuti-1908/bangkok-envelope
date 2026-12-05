import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { type GeoJSONSource, type Map as MLMap, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

// Vite rewrites dependency paths, so point MapLibre at a Vite-bundled worker.
maplibregl.setWorkerUrl(workerUrl);
import type { LngLat } from "../engine/projection";
import type { Analysis } from "../engine/analyze";
import { EnvelopeLayer, type View } from "./envelopeLayer";
import { SITE_BBOX } from "../site/bbox";
import { installCamera, type CameraApi } from "./camera";

export type Mode = "edit" | "draw";

export interface MapViewProps {
  ring: LngLat[];
  roadWidths: (number | null)[];
  selectedEdge: number | null;
  hiddenBuildingIds: string[];
  analysis: Analysis | null;
  analysisOrigin: LngLat;
  view: View;
  inside: boolean;
  mode: Mode;
  focusKey: string; // fly to the plot whenever this changes
  onRingChange: (ring: LngLat[], roadWidths: (number | null)[], done: boolean) => void;
  onDrawComplete: (ring: LngLat[]) => void;
  onSelectEdge: (i: number | null) => void;
}

const BASE_STYLE = "https://tiles.openfreemap.org/styles/positron";

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

/** Camera bearing that stands on the widest road and looks across the plot (the street view a client knows). */
function roadsideBearing(ring: LngLat[], widths: (number | null)[]): number {
  let best = -1, w = 0;
  widths.forEach((v, i) => { if (v != null && v > w) { w = v; best = i; } });
  if (best < 0) return -28;
  const n = ring.length;
  const cx = ring.reduce((s, p) => s + p[0], 0) / n, cy = ring.reduce((s, p) => s + p[1], 0) / n;
  const a = ring[best], b = ring[(best + 1) % n];
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const k = Math.cos((cy * Math.PI) / 180);
  // Offset 30° so the view shows two faces of the massing, not a flat elevation.
  return (Math.atan2((cx - mx) * k, cy - my) * 180) / Math.PI - 30;
}

function plotFeatures(ring: LngLat[], widths: (number | null)[], selected: number | null) {
  const n = ring.length;
  const closed = [...ring, ring[0]];
  const fill = n >= 3 ? [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [closed] } } as GeoJSON.Feature] : [];
  const edges = ring.map((a, i) => ({
    type: "Feature", properties: { i, road: widths[i] != null, sel: i === selected, label: widths[i] != null ? `${widths[i]} m road` : "" },
    geometry: { type: "LineString", coordinates: [a, ring[(i + 1) % n]] },
  }) as GeoJSON.Feature);
  const verts = ring.map((p, i) => ({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: p } }) as GeoJSON.Feature);
  const mids = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    return { type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } } as GeoJSON.Feature;
  });
  return { fill: fc(fill), edges: fc(edges), verts: fc(verts), mids: fc(mids) };
}

export function MapView(props: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const layerRef = useRef<EnvelopeLayer | null>(null);
  const readyRef = useRef(false);
  const propsRef = useRef(props);
  propsRef.current = props;
  const draftRef = useRef<LngLat[]>([]);
  const camRef = useRef<CameraApi | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // --- create the map once
  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style: BASE_STYLE,
      center: props.ring[0] ?? [(SITE_BBOX.west + SITE_BBOX.east) / 2, (SITE_BBOX.south + SITE_BBOX.north) / 2],
      zoom: 17.2,
      pitch: 58,
      bearing: roadsideBearing(props.ring, props.roadWidths),
      maxPitch: 80,
      canvasContextAttributes: { antialias: true },
      maxBounds: [[SITE_BBOX.west - 0.01, SITE_BBOX.south - 0.01], [SITE_BBOX.east + 0.01, SITE_BBOX.north + 0.01]],
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: MLMap }).__map = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    map.doubleClickZoom.disable();
    const cam = installCamera(map, () => {
      const r = propsRef.current.ring;
      return r.length ? [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length] : null;
    }, setSpinning, () => subjectHeight());
    camRef.current = cam;

    map.on("load", () => {
      // Basemap buildings are replaced by our baked, height-attributed set (D-009).
      for (const l of map.getStyle().layers) {
        if ((l as { "source-layer"?: string })["source-layer"] === "building") map.removeLayer(l.id);
      }
      map.addSource("site-buildings", { type: "geojson", data: "/site/buildings.geojson" });
      map.addSource("site-roads", { type: "geojson", data: "/site/roads.geojson" });
      map.addSource("plot-fill", { type: "geojson", data: fc([]) });
      map.addSource("plot-edges", { type: "geojson", data: fc([]) });
      map.addSource("plot-verts", { type: "geojson", data: fc([]) });
      map.addSource("plot-mids", { type: "geojson", data: fc([]) });
      map.addSource("draft", { type: "geojson", data: fc([]) });

      map.addLayer({ id: "plot-fill", type: "fill", source: "plot-fill", paint: { "fill-color": "#efe4cf", "fill-opacity": 0.85 } });
      map.addLayer({
        id: "site-buildings", type: "fill-extrusion", source: "site-buildings",
        paint: {
          "fill-extrusion-color": ["match", ["get", "src"], "fallback", "#dcd7cf", "#cfc8bd"],
          "fill-extrusion-height": ["get", "h"],
          "fill-extrusion-opacity": 0.92,
          "fill-extrusion-vertical-gradient": true,
        },
      });
      const layer = new EnvelopeLayer();
      map.addLayer(layer);
      layerRef.current = layer;
      layer.setData(propsRef.current.analysisOrigin, propsRef.current.analysis, propsRef.current.view, propsRef.current.inside);
      map.addLayer({ id: "plot-edges", type: "line", source: "plot-edges",
        paint: { "line-color": ["case", ["get", "sel"], "#111", ["get", "road"], "#d9622b", "#3d3a36"], "line-width": ["case", ["get", "sel"], 5, ["get", "road"], 4, 2] } });
      map.addLayer({ id: "plot-edge-labels", type: "symbol", source: "plot-edges",
        layout: { "symbol-placement": "line-center", "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, -0.9], "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": "#a9461a", "text-halo-color": "#fff", "text-halo-width": 1.5 } });
      map.addLayer({ id: "plot-mids", type: "circle", source: "plot-mids", paint: { "circle-radius": 4, "circle-color": "#fff", "circle-stroke-color": "#3d3a36", "circle-stroke-width": 1.2, "circle-opacity": 0.85 } });
      map.addLayer({ id: "plot-verts", type: "circle", source: "plot-verts", paint: { "circle-radius": 6, "circle-color": "#3d3a36", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      map.addLayer({ id: "draft-line", type: "line", source: "draft", paint: { "line-color": "#d9622b", "line-width": 2, "line-dasharray": [2, 1] } });
      map.addLayer({ id: "draft-pts", type: "circle", source: "draft", filter: ["==", "$type", "Point"], paint: { "circle-radius": 5, "circle-color": "#d9622b" } });
      readyRef.current = true;
      sync();
    });

    // --- vertex / midpoint dragging
    let drag: { kind: "vert" | "mid"; i: number } | null = null;
    const startDrag = (kind: "vert" | "mid") => (e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
      if (propsRef.current.mode !== "edit" || !e.features?.length) return;
      e.preventDefault();
      const i = e.features[0].properties.i as number;
      if (kind === "mid") {
        const { ring, roadWidths } = propsRef.current;
        const nr = [...ring.slice(0, i + 1), [e.lngLat.lng, e.lngLat.lat] as LngLat, ...ring.slice(i + 1)];
        const nw = [...roadWidths.slice(0, i + 1), roadWidths[i], ...roadWidths.slice(i + 1)];
        propsRef.current.onRingChange(nr, nw, false);
        drag = { kind: "vert", i: i + 1 };
      } else drag = { kind, i };
      map.dragPan.disable();
      map.getCanvas().style.cursor = "grabbing";
    };
    map.on("mousedown", "plot-verts", startDrag("vert"));
    map.on("mousedown", "plot-mids", startDrag("mid"));
    map.on("mousemove", (e) => {
      if (!drag) return;
      const { ring, roadWidths } = propsRef.current;
      const nr = ring.map((p, k) => (k === drag!.i ? ([e.lngLat.lng, e.lngLat.lat] as LngLat) : p));
      propsRef.current.onRingChange(nr, roadWidths, false);
    });
    map.on("mouseup", () => {
      if (!drag) return;
      drag = null;
      map.dragPan.enable();
      map.getCanvas().style.cursor = "";
      const { ring, roadWidths } = propsRef.current;
      propsRef.current.onRingChange(ring, roadWidths, true);
    });
    // delete a vertex with right-click
    map.on("contextmenu", "plot-verts", (e) => {
      const { ring, roadWidths, mode } = propsRef.current;
      if (mode !== "edit" || ring.length <= 3 || !e.features?.length) return;
      const i = e.features[0].properties.i as number;
      propsRef.current.onRingChange(ring.filter((_, k) => k !== i), roadWidths.filter((_, k) => k !== i), true);
    });
    for (const id of ["plot-verts", "plot-mids", "plot-edges"]) {
      map.on("mouseenter", id, () => { if (!drag) map.getCanvas().style.cursor = id === "plot-edges" ? "pointer" : "grab"; });
      map.on("mouseleave", id, () => { if (!drag) map.getCanvas().style.cursor = ""; });
    }
    map.on("click", "plot-edges", (e) => {
      if (propsRef.current.mode !== "edit" || !e.features?.length) return;
      propsRef.current.onSelectEdge(e.features[0].properties.i as number);
    });

    // --- drawing a new plot
    const drawDraft = (cursor?: LngLat) => {
      const pts = draftRef.current;
      const line = cursor ? [...pts, cursor] : pts;
      const feats: GeoJSON.Feature[] = pts.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } }));
      if (line.length >= 2) feats.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } });
      (map.getSource("draft") as GeoJSONSource | undefined)?.setData(fc(feats));
    };
    const finishDraw = () => {
      const pts = draftRef.current;
      draftRef.current = [];
      drawDraft();
      if (pts.length >= 3) propsRef.current.onDrawComplete(pts);
    };
    map.on("click", (e) => {
      if (propsRef.current.mode !== "draw") return;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const pts = draftRef.current;
      if (pts.length >= 3) {
        const first = map.project(pts[0]);
        if (Math.hypot(first.x - e.point.x, first.y - e.point.y) < 12) return finishDraw();
      }
      draftRef.current = [...pts, p];
      drawDraft();
    });
    map.on("dblclick", () => { if (propsRef.current.mode === "draw") finishDraw(); });
    map.on("mousemove", (e) => { if (propsRef.current.mode === "draw" && draftRef.current.length) drawDraft([e.lngLat.lng, e.lngLat.lat]); });

    return () => { cam.dispose(); map.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- push state into the map
  const sync = () => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const p = propsRef.current;
    const f = plotFeatures(p.ring, p.roadWidths, p.selectedEdge);
    (map.getSource("plot-fill") as GeoJSONSource).setData(f.fill);
    (map.getSource("plot-edges") as GeoJSONSource).setData(f.edges);
    (map.getSource("plot-verts") as GeoJSONSource).setData(p.mode === "edit" ? f.verts : fc([]));
    (map.getSource("plot-mids") as GeoJSONSource).setData(p.mode === "edit" ? f.mids : fc([]));
    map.setFilter("site-buildings", ["!", ["in", ["get", "id"], ["literal", p.hiddenBuildingIds]]]);
  };
  useEffect(sync, [props.ring, props.roadWidths, props.selectedEdge, props.hiddenBuildingIds, props.mode]);
  // Plot 3D is rebuilt only when the result or the view changes, not on every edge click.
  useEffect(() => { layerRef.current?.setData(props.analysisOrigin, props.analysis, props.view, props.inside); }, [props.analysis, props.analysisOrigin, props.view, props.inside]);

  useEffect(() => {
    if (props.mode === "draw") {
      draftRef.current = [];
      mapRef.current?.getCanvas().style.setProperty("cursor", "crosshair");
    } else mapRef.current?.getCanvas().style.setProperty("cursor", "");
  }, [props.mode]);

  useEffect(() => {
    if (!mapRef.current || !props.ring.length) return;
    camRef.current?.fit(subjectHeight(), { pitch: 60, bearing: roadsideBearing(props.ring, props.roadWidths) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusKey]);

  /** Height worth framing: the concept on show, else the envelope. */
  function subjectHeight(): number {
    const a = propsRef.current.analysis;
    if (!a) return 60;
    const c = a.concepts.find((k) => k.concept.id === propsRef.current.view);
    return c ? c.concept.height : a.envelope.height;
  }
  const cam = () => camRef.current;
  const fitAt = (pitch?: number, bearing?: number) => cam()?.fit(subjectHeight(), { pitch, bearing });

  return (
    <>
      <div ref={el} className="map" />
      <div className="camtools" role="toolbar" aria-label="Camera">
        <button title="Frame the building (F)" onClick={() => fitAt()}>Fit</button>
        <span className="sep" />
        <button title="Turn left 45° (Q)" onClick={() => cam()?.rotateBy(-45)}>⟲</button>
        <button title="Turn right 45° (E)" onClick={() => cam()?.rotateBy(45)}>⟳</button>
        <span className="sep" />
        <button title="Plan view" onClick={() => fitAt(0)}>Top</button>
        <button title="Bird's-eye 3D" onClick={() => fitAt(60)}>3D</button>
        <button title="Street level, looking up" onClick={() => fitAt(80)}>Street</button>
        <span className="sep" />
        <button className={spinning ? "on" : ""} title="Slow turntable for presenting; any input stops it" onClick={() => cam()?.setSpin(!spinning)}>{spinning ? "Stop" : "Spin"}</button>
        <button className={showHelp ? "on" : ""} title="Camera controls" onClick={() => setShowHelp(!showHelp)}>?</button>
      </div>
      {showHelp && (
        <div className="camhelp" onClick={() => setShowHelp(false)}>
          <b>Mouse</b>
          <span>Drag</span><span>pan</span>
          <span>Right-drag, or Ctrl + drag</span><span>orbit around the plot</span>
          <span>Wheel</span><span>zoom to the cursor</span>
          <b>Trackpad</b>
          <span>Two-finger swipe</span><span>orbit</span>
          <span>Pinch</span><span>zoom</span>
          <span>Shift + swipe</span><span>pan</span>
          <b>Keys</b>
          <span>Q / E</span><span>turn 15°</span>
          <span>W / S</span><span>tilt</span>
          <span>F</span><span>fit the building</span>
        </div>
      )}
    </>
  );
}
