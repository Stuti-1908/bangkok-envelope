import { useEffect, useMemo, useRef, useState } from "react";
import presetsJson from "./site/presets.json";
import { MapView, type Mode } from "./map/MapView";
import { makeFrame, type LngLat, type Vec2 } from "./engine/projection";
import { analyze, type Analysis, type AnalyzeInput } from "./engine/analyze";
import type { View } from "./map/envelopeLayer";
import type { BuildingType } from "./engine/rules/ya9";
import type { Regime } from "./engine/envelope";
import { formatRaiNganWah } from "./engine/units";
import { matchRoadEdges, type LocalRoad } from "./site/roadMatch";

interface Preset { id: string; label: string; road: string; ring: LngLat[]; roadWidths: (number | null)[] }
const PRESETS = presetsJson as unknown as Preset[];

interface SiteData {
  roads: { id: string; name: string | null; nameEn: string | null; w: number; coords: LngLat[] }[];
  buildings: { id: string; ring: LngLat[]; bb: [number, number, number, number] }[];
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

function bbox(ring: LngLat[]): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [w, s, e, n];
}

function segmentsCross(a: LngLat, b: LngLat, c: LngLat, d: LngLat): boolean {
  const o = (p: LngLat, q: LngLat, r: LngLat) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** True when two simple polygons overlap at all: a corner inside the other, or edges crossing. */
function ringsOverlap(p: LngLat[], q: LngLat[]): boolean {
  if (p.some((v) => pointInRing(v, q)) || q.some((v) => pointInRing(v, p))) return true;
  for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) {
    if (segmentsCross(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length])) return true;
  }
  return false;
}

/** Runs the engine in a worker; the newest request always wins. Falls back to the main thread. */
function useAnalysis(input: (AnalyzeInput & { origin: LngLat }) | null) {
  const [state, setState] = useState<{ analysis: Analysis | null; origin: LngLat; ms: number }>({ analysis: null, origin: [0, 0], ms: 0 });
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);
  const pending = useRef(new Map<number, LngLat>());
  useEffect(() => {
    try {
      const w = new Worker(new URL("./engine/worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<{ seq: number; analysis?: Analysis; error?: string; ms: number }>) => {
        const origin = pending.current.get(e.data.seq);
        pending.current.delete(e.data.seq);
        if (e.data.seq !== seqRef.current || !origin) return; // stale
        if (e.data.analysis) setState({ analysis: e.data.analysis, origin, ms: e.data.ms });
        else console.error(e.data.error);
      };
      workerRef.current = w;
      return () => w.terminate();
    } catch { workerRef.current = null; }
  }, []);
  useEffect(() => {
    if (!input) { setState((s) => ({ ...s, analysis: null })); return; }
    const { origin, ...rest } = input;
    const seq = ++seqRef.current;
    if (workerRef.current) {
      pending.current.set(seq, origin);
      workerRef.current.postMessage({ seq, input: rest });
    } else {
      const t0 = performance.now();
      setState({ analysis: analyze(rest), origin, ms: performance.now() - t0 });
    }
  }, [input]);
  return state;
}

function useSiteData(): SiteData | null {
  const [data, setData] = useState<SiteData | null>(null);
  useEffect(() => {
    Promise.all([fetch("/site/roads.geojson").then((r) => r.json()), fetch("/site/buildings.geojson").then((r) => r.json())]).then(([r, b]) => {
      const buildings = (b.features as { properties: { id: string; src: string }; geometry: { coordinates: LngLat[][] } }[]);
      setData({
        roads: r.features.map((f: { properties: { id: string; name: string | null; nameEn: string | null; w: number }; geometry: { coordinates: LngLat[] } }) => ({ ...f.properties, coords: f.geometry.coordinates })),
        buildings: buildings.map((f) => { const ring = f.geometry.coordinates[0].slice(0, -1); return { id: f.properties.id, ring, bb: bbox(ring) }; }),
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
  const [view, setView] = useState<View>("envelope");
  const [avgUnit, setAvgUnit] = useState(45);
  const [inside, setInside] = useState(true);
  const [conceptsOpen, setConceptsOpen] = useState(true);

  const origin = useMemo(() => centroid(ring), [ring]);
  const input = useMemo(() => {
    if (ring.length < 3) return null;
    const frame = makeFrame(origin);
    return { origin, plot: { ring: ring.map((p) => frame.toLocal(p)), roadWidths }, buildingType, floorHeight, regime, avgUnitSqm: avgUnit };
  }, [ring, roadWidths, buildingType, floorHeight, regime, origin, avgUnit]);
  const { analysis, origin: analysisOrigin, ms } = useAnalysis(input);

  // Hide every existing building that touches the plot, not just ones whose centre is inside.
  const hiddenBuildingIds = useMemo(() => {
    if (!site || ring.length < 3) return [];
    const [w, s, e, n] = bbox(ring);
    return site.buildings.filter((b) => b.bb[0] <= e && b.bb[2] >= w && b.bb[1] <= n && b.bb[3] >= s && ringsOverlap(b.ring, ring)).map((b) => b.id);
  }, [site, ring]);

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
          <details className="assume">
            <summary>Assumptions <span>{floorHeight} m floor to floor{buildingType === "condo" ? `, ${avgUnit} m² units` : ""}</span></summary>
          <label className="field">Floor to floor (m)
              <input type="number" min={2.6} max={6} step={0.1} value={floorHeight} onChange={(e) => setFloorHeight(Math.min(6, Math.max(2.6, Number(e.target.value) || 3)))} />
            </label>
            {buildingType === "condo" && (
              <label className="field">Average unit size (m²)
                <input type="number" min={20} max={300} step={1} value={avgUnit} onChange={(e) => setAvgUnit(Math.min(300, Math.max(20, Number(e.target.value) || 45)))} />
              </label>
            )}
            {buildingType === "condo" && <p className="hint">Sets the unit count, and so the parking rule: 60 m² and up is one space per unit, smaller units park at one space per 120 m².</p>}
          </details>
        </section>

        {a && a.warnings.length > 0 && <div className="warn">{a.warnings.map((w) => <p key={w}>{w}</p>)}</div>}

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
          analysisOrigin={analysisOrigin}
          view={view}
          inside={inside}
          mode={mode}
          focusKey={focusKey}
          onRingChange={(r, w) => { setRing(r); setRoadWidths(w); setPresetId("custom"); }}
          onDrawComplete={onDrawComplete}
          onSelectEdge={setSelectedEdge}
        />
        <div className="legend">
          <span><i className="sw env" />Allowed envelope</span>
          {view === "envelope" && <span><i className="sw floor" />Floor plates</span>}
          {view === "A" && <><span><i className="sw podium" />Podium</span><span><i className="sw tower" />Tower</span>{analysis?.concepts[0].fire && <span><i className="sw fire" />6 m fire road</span>}</>}
          {view === "B" && <span><i className="sw block" />Low-rise block</span>}
          {view !== "envelope" && <span><i className="sw core" />Lifts</span>}
          {view !== "envelope" && <span><i className="sw stair" />Stairs</span>}
          {view !== "envelope" && inside && <span><i className="sw ramp" />Ramp</span>}
          {view !== "envelope" && inside && <span><i className="sw bsmt" />Basement</span>}
          {view !== "envelope" && inside && <span><i className="sw bay" />Parking bay</span>}
          <span><i className="sw road" />Road edge</span>
          <span><i className="sw ctx" />Existing buildings</span>
        </div>
      </main>
      {a && (
        <aside className={`cpanel${conceptsOpen ? "" : " shut"}`}>
          <button className="cphead" onClick={() => setConceptsOpen(!conceptsOpen)} aria-expanded={conceptsOpen}>
            <h2>Concepts and checks</h2>
            <span className="cpsum">{a.concepts.map((c) => <span key={c.concept.id} className={`pill ${c.passes ? "pass" : "fail"}`}>{c.concept.id} {c.passes ? "pass" : "fail"}</span>)}</span>
            <span className="chev">{conceptsOpen ? "–" : "+"}</span>
          </button>
          {conceptsOpen && <div className="cpbody">
            <div className="seg">
              {(["envelope", "A", "B"] as const).map((v) => (
                <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{v === "envelope" ? "Envelope" : `Concept ${v}`}</button>
              ))}
            </div>
            {view !== "envelope" && (
              <label className="check"><input type="checkbox" checked={inside} onChange={(e) => setInside(e.target.checked)} /> Show inside: core, basement parking and ramps</label>
            )}
            {a.concepts.map((c) => (
              <div key={c.concept.id} className={`concept${view === c.concept.id ? " on" : ""}`} onClick={() => setView(c.concept.id)}>
                <div className="ch">
                  <b>{c.concept.id}. {c.concept.name}</b>
                  <span className={`pill ${c.passes ? "pass" : "fail"}`}>{c.passes ? "passes" : "fails"}</span>
                </div>
                <p className="cs">{c.concept.summary}</p>
                <div className="cm">
                  <span><label>Floors</label>{c.concept.floors.length}</span>
                  <span><label>Height</label>{fmt(c.concept.height, 1)} m</span>
                  <span><label>Floor area</label>{fmt(c.concept.gfa)} m²</span>
                  <span><label>FAR</label>{fmt(c.concept.gfa / a.plotArea, 2)}</span>
                  <span><label>Footprint</label>{fmt((100 * c.footprint) / a.plotArea, 0)}%</span>
                  <span><label>Parking</label>{fmt(c.parking.spaces)}</span>
                </div>
                {view === c.concept.id ? <ul className="checks">
                  {c.rows.map((r) => (
                    <li key={r.id} className={r.status}>
                      <span className={`pill ${r.status}`}>{r.status === "info" ? "note" : r.status}</span>
                      <div><b>{r.title}</b> <span className="rv">{r.value}</span>{r.note && <div className="rn">{r.note}</div>}<div className="rs">{r.source}</div></div>
                    </li>
                  ))}
                </ul> : <p className="more">{c.rows.filter((r) => r.status === "fail").length ? `Fails: ${c.rows.filter((r) => r.status === "fail").map((r) => r.title).join(", ")}. ` : ""}Click to see all {c.rows.length} checks</p>}
              </div>
            ))}
          </div>}
        </aside>
      )}
    </div>
  );
}
