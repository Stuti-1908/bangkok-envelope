import { useEffect, useMemo, useState } from "react";
import presetsJson from "./site/presets.json";
import { MapView, type Mode } from "./map/MapView";
import { makeFrame, type LngLat, type Vec2 } from "./engine/projection";
import { analyze, type Analysis } from "./engine/analyze";
import type { BuildingType } from "./engine/rules/ya9";
import type { Regime } from "./engine/envelope";
import { formatRaiNganWah } from "./engine/units";
import { matchRoadEdges, type LocalRoad } from "./site/roadMatch";

interface Preset { id: string; label: string; road: string; ring: LngLat[]; roadWidths: (number | null)[] }
const PRESETS = presetsJson as unknown as Preset[];

interface SiteData {
  roads: { id: string; name: string | null; nameEn: string | null; w: number; coords: LngLat[] }[];
  buildings: { id: string; c: LngLat }[];
  stats: { buildings: number; heightTagged: number; roads: number; osmBase: string | null };
}

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

function centroid(ring: LngLat[]): LngLat {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
}

function pointInRing(p: LngLat, ring: LngLat[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function useSiteData(): SiteData | null {
  const [data, setData] = useState<SiteData | null>(null);
  useEffect(() => {
    Promise.all([fetch("/site/roads.geojson").then((r) => r.json()), fetch("/site/buildings.geojson").then((r) => r.json())]).then(([r, b]) => {
      const buildings = (b.features as { properties: { id: string; src: string }; geometry: { coordinates: LngLat[][] } }[]);
      setData({
        roads: r.features.map((f: { properties: { id: string; name: string | null; nameEn: string | null; w: number }; geometry: { coordinates: LngLat[] } }) => ({ ...f.properties, coords: f.geometry.coordinates })),
        buildings: buildings.map((f) => ({ id: f.properties.id, c: centroid(f.geometry.coordinates[0].slice(0, -1)) })),
        stats: { buildings: buildings.length, heightTagged: buildings.filter((f) => f.properties.src !== "fallback").length, roads: r.features.length, osmBase: b.meta?.osmBase ?? null },
      });
    });
  }, []);
  return data;
}

export default function App() {
  const site = useSiteData();
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const [ring, setRing] = useState<LngLat[]>(PRESETS[0].ring);
  const [roadWidths, setRoadWidths] = useState<(number | null)[]>(PRESETS[0].roadWidths);
  const [buildingType, setBuildingType] = useState<BuildingType>("condo");
  const [regime, setRegime] = useState<Regime | "auto">("auto");
  const [floorHeight, setFloorHeight] = useState(3.0);
  const [mode, setMode] = useState<Mode>("edit");
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [focusKey, setFocusKey] = useState(PRESETS[0].id);

  const origin = useMemo(() => centroid(ring), [ring]);
  const { analysis, ms } = useMemo(() => {
    if (ring.length < 3) return { analysis: null as Analysis | null, ms: 0 };
    const frame = makeFrame(origin);
    const t0 = performance.now();
    const a = analyze({ plot: { ring: ring.map((p) => frame.toLocal(p)), roadWidths }, buildingType, floorHeight, regime });
    return { analysis: a, ms: performance.now() - t0 };
  }, [ring, roadWidths, buildingType, floorHeight, regime, origin]);

  const hiddenBuildingIds = useMemo(
    () => (site ? site.buildings.filter((b) => pointInRing(b.c, ring)).map((b) => b.id) : []),
    [site, ring],
  );

  const loadPreset = (p: Preset) => {
    setPresetId(p.id);
    setRing(p.ring);
    setRoadWidths(p.roadWidths);
    setSelectedEdge(null);
    setMode("edit");
    setFocusKey(p.id + Date.now());
  };

  const onDrawComplete = (pts: LngLat[]) => {
    let widths: (number | null)[] = pts.map(() => null);
    if (site) {
      const frame = makeFrame(centroid(pts));
      const roads: LocalRoad[] = site.roads.map((r) => ({ id: r.id, name: r.nameEn ?? r.name, width: r.w, pts: r.coords.map((c) => frame.toLocal(c) as Vec2) }));
      widths = matchRoadEdges(pts.map((p) => frame.toLocal(p)), roads).map((m) => m.width);
    }
    setRing(pts);
    setRoadWidths(widths);
    setPresetId("custom");
    setSelectedEdge(null);
    setMode("edit");
  };

  const edgeLen = (i: number) => {
    const f = makeFrame(origin);
    const a = f.toLocal(ring[i]), b = f.toLocal(ring[(i + 1) % ring.length]);
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  };
  const setEdgeWidth = (i: number, w: number | null) => setRoadWidths(roadWidths.map((v, k) => (k === i ? w : v)));

  const a = analysis;
  return (
    <div className="app">
      <aside className="panel">
        <header>
          <div className="eyebrow">Bangkok · Watthana · Zone ย.9-19</div>
          <h1>Thonglor Site Envelope</h1>
          <p className="sub">What the 2013 Bangkok Comprehensive Plan and the Building Control rules allow on a plot. Drag the corners, add points on the edges, or draw a new plot.</p>
        </header>

        <section>
          <h2>Plot</h2>
          <div className="presets">
            {PRESETS.map((p) => (
              <button key={p.id} className={presetId === p.id ? "preset on" : "preset"} onClick={() => loadPreset(p)}>
                <span>{p.label}</span>
                <small>{p.road}</small>
              </button>
            ))}
          </div>
          <div className="row">
            {mode === "draw" ? (
              <button className="btn" onClick={() => setMode("edit")}>Cancel drawing</button>
            ) : (
              <button className="btn primary" onClick={() => { setMode("draw"); setSelectedEdge(null); }}>Draw a new plot</button>
            )}
          </div>
          {mode === "draw" && <p className="hint">Click to place corners. Click the first corner or double-click to finish. Edges next to a road are detected automatically; check them below.</p>}
          {mode === "edit" && <p className="hint">Drag a corner to move it, drag a white dot to add a corner, right-click a corner to remove it. Click an edge to edit it.</p>}
        </section>

        <section>
          <h2>Building</h2>
          <div className="seg">
            {(["condo", "office"] as const).map((t) => (
              <button key={t} className={buildingType === t ? "on" : ""} onClick={() => setBuildingType(t)}>{t === "condo" ? "Condominium" : "Office"}</button>
            ))}
          </div>
          <div className="seg">
            {(["auto", "low", "high"] as const).map((r) => (
              <button key={r} className={regime === r ? "on" : ""} onClick={() => setRegime(r)}>{r === "auto" ? "Auto" : r === "low" ? "Low-rise < 23 m" : "High-rise"}</button>
            ))}
          </div>
          <label className="field">Floor to floor (m)
            <input type="number" min={2.6} max={6} step={0.1} value={floorHeight} onChange={(e) => setFloorHeight(Math.min(6, Math.max(2.6, Number(e.target.value) || 3)))} />
          </label>
        </section>

        {a && (
          <section>
            <h2>Result</h2>
            <div className="metrics">
              <div><label>Plot area</label><b>{fmt(a.plotArea)} m²</b><small>{formatRaiNganWah(a.plotArea)} rai-ngan-wah</small></div>
              <div><label>Max floor area (FAR 7)</label><b>{fmt(a.maxGfaByFar)} m²</b></div>
              <div><label>Envelope height</label><b>{fmt(a.envelope.height, a.regime === "low" ? 2 : 1)} m</b><small>{a.regime === "high" ? "high-rise envelope" : "low-rise envelope"}</small></div>
              <div><label>Floors in envelope</label><b>{a.floors.floors.length}</b><small>{fmt(a.envelopeGfa)} m² if every floor filled</small></div>
              <div><label>Footprint cap</label><b>{fmt(a.maxFootprint)} m²</b><small>{fmt((100 * a.maxFootprint) / a.plotArea, 1)}% of plot</small></div>
              <div className="wide"><label>Buildable floor area</label><b>{fmt(a.achievableGfa)} m²</b><small>limited by {a.bindingConstraint}</small></div>
            </div>
          </section>
        )}

        <section>
          <h2>Edges</h2>
          <table className="edges">
            <tbody>
              {ring.map((_, i) => (
                <tr key={i} className={selectedEdge === i ? "sel" : ""} onClick={() => setSelectedEdge(i)}>
                  <td>{i + 1}</td>
                  <td>{fmt(edgeLen(i), 1)} m</td>
                  <td>
                    <select value={roadWidths[i] == null ? "n" : "r"} onChange={(e) => setEdgeWidth(i, e.target.value === "n" ? null : 10)}>
                      <option value="n">Neighbour</option>
                      <option value="r">Public road</option>
                    </select>
                  </td>
                  <td>{roadWidths[i] != null && (
                    <span className="w"><input type="number" min={2} max={80} step={0.5} value={roadWidths[i] as number} onChange={(e) => setEdgeWidth(i, Math.max(2, Number(e.target.value) || 2))} /> m</span>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">Road width is the right-of-way, wall to wall. Preset widths are assumptions; confirm them on site.</p>
        </section>

        {a && (
          <section>
            <h2>Rules applied</h2>
            <ul className="rules">
              {a.rules.map((r) => (
                <li key={r.id}>
                  <div className="rh"><span className={`pill ${r.status}`}>{r.status}</span><b>{r.id}</b> {r.title}</div>
                  <div className="rv">{r.value}</div>
                  {r.note && <div className="rn">{r.note}</div>}
                  <div className="rs">{r.source}</div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer>
          {site && <p>Context: {fmt(site.stats.buildings)} OSM buildings, {fmt(site.stats.heightTagged)} with a height or level tag; the rest use estimated heights (lighter grey). OSM data as of {site.stats.osmBase?.slice(0, 10)}. © OpenStreetMap contributors, basemap © OpenFreeMap.</p>}
          <p>Recomputed in {fmt(ms, 0)} ms. Illustrative plots, not cadastral parcels. Not a substitute for a licensed architect's check.</p>
        </footer>
      </aside>
      <main>
        <MapView
          ring={ring}
          roadWidths={roadWidths}
          selectedEdge={selectedEdge}
          hiddenBuildingIds={hiddenBuildingIds}
          analysis={analysis}
          analysisOrigin={origin}
          mode={mode}
          focusKey={focusKey}
          onRingChange={(r, w) => { setRing(r); setRoadWidths(w); setPresetId("custom"); }}
          onDrawComplete={onDrawComplete}
          onSelectEdge={setSelectedEdge}
        />
        <div className="legend">
          <span><i className="sw env" />Allowed envelope</span>
          <span><i className="sw floor" />Floor plates</span>
          <span><i className="sw road" />Road edge</span>
          <span><i className="sw ctx" />Existing buildings</span>
        </div>
      </main>
    </div>
  );
}
