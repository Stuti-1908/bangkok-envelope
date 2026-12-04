/**
 * One-off site bake: pulls OSM buildings and roads for the ย.9-19 Thonglor box
 * from the Overpass API and writes static GeoJSON into public/site/.
 * The app never calls a live API at runtime (D-009).
 *
 * Run: npm run bake
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { SITE_BBOX } from "../src/site/bbox";

const ENDPOINTS = (process.env.OVERPASS_URL ?? "https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter").split(",");
const { south, west, north, east } = SITE_BBOX;
const bbox = `${south},${west},${north},${east}`;

const query = `
[out:json][timeout:120];
(
  way["building"](${bbox});
  relation["building"]["type"="multipolygon"](${bbox});
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)$"](${bbox});
);
out geom tags;
`;

type OsmGeom = { lat: number; lon: number };
type OsmEl = {
  type: "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  geometry?: OsmGeom[];
  members?: { role: string; geometry?: OsmGeom[] }[];
};

// Storey height used to turn building:levels into metres (D-017).
const LEVEL_HEIGHT_M = 3.2;
// Fallback heights when OSM has neither height nor levels (D-017).
const FALLBACK_HEIGHT_M: Record<string, number> = {
  house: 7, detached: 7, residential: 12, apartments: 24, commercial: 14,
  retail: 8, office: 30, hotel: 30, school: 12, temple: 10, garage: 4,
  roof: 4, shed: 3, construction: 6,
};
const DEFAULT_FALLBACK_M = 9;

// Right-of-way width estimate by highway class when no width tag (D-008).
const ROAD_WIDTH_BY_CLASS: Record<string, number> = {
  motorway: 30, trunk: 30, primary: 24, secondary: 20, tertiary: 16,
  unclassified: 10, residential: 8, living_street: 6, service: 6,
};

function parseMetres(v?: string): number | null {
  if (!v) return null;
  const m = v.replace(",", ".").match(/^\s*([0-9]+(\.[0-9]+)?)\s*(m)?\s*$/i);
  return m ? Number(m[1]) : null;
}

function ring(g: OsmGeom[]): [number, number][] {
  const r = g.map((p) => [p.lon, p.lat] as [number, number]);
  const a = r[0], b = r[r.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) r.push(a);
  return r;
}

async function main() {
  let data: { elements: OsmEl[]; osm3s?: { timestamp_osm_base?: string } } | null = null;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "site-envelope-bake/0.1" },
        body: "data=" + encodeURIComponent(query),
      });
      if (!res.ok) { console.warn(`${url} -> ${res.status}`); continue; }
      data = await res.json();
      console.log(`Fetched from ${url}`);
      break;
    } catch (e) { console.warn(`${url} -> ${(e as Error).message}`); }
  }
  if (!data) throw new Error("All Overpass endpoints failed");

  const buildings: unknown[] = [];
  const roads: unknown[] = [];
  let tagHeight = 0, tagLevels = 0, fallback = 0;
  let roadWidthTag = 0, roadLanes = 0, roadClass = 0;

  for (const el of data.elements) {
    const t = el.tags ?? {};
    if (t.building) {
      let rings: [number, number][][] = [];
      if (el.type === "way" && el.geometry && el.geometry.length >= 3) rings = [ring(el.geometry)];
      else if (el.type === "relation" && el.members) {
        rings = el.members.filter((m) => m.role === "outer" && m.geometry && m.geometry.length >= 3).map((m) => ring(m.geometry!));
      }
      if (!rings.length) continue;
      let height = parseMetres(t.height);
      let source: "height" | "levels" | "fallback";
      if (height !== null) { source = "height"; tagHeight++; }
      else if (t["building:levels"] && !isNaN(Number(t["building:levels"]))) {
        height = Number(t["building:levels"]) * LEVEL_HEIGHT_M; source = "levels"; tagLevels++;
      } else {
        height = FALLBACK_HEIGHT_M[t.building] ?? DEFAULT_FALLBACK_M; source = "fallback"; fallback++;
      }
      for (const r of rings) {
        buildings.push({
          type: "Feature",
          properties: { id: `${el.type}/${el.id}`, h: Math.round(height * 10) / 10, src: source, kind: t.building, name: t.name ?? null },
          geometry: { type: "Polygon", coordinates: [r] },
        });
      }
    } else if (t.highway && el.type === "way" && el.geometry) {
      let width = parseMetres(t.width);
      let source: "width" | "lanes" | "class";
      if (width !== null) { source = "width"; roadWidthTag++; }
      else if (t.lanes && !isNaN(Number(t.lanes))) { width = Number(t.lanes) * 3.25 + 3; source = "lanes"; roadLanes++; }
      else { width = ROAD_WIDTH_BY_CLASS[t.highway] ?? 8; source = "class"; roadClass++; }
      roads.push({
        type: "Feature",
        properties: { id: `way/${el.id}`, highway: t.highway, name: t.name ?? null, nameEn: t["name:en"] ?? null, w: width, src: source },
        geometry: { type: "LineString", coordinates: el.geometry.map((p) => [p.lon, p.lat]) },
      });
    }
  }

  mkdirSync("public/site", { recursive: true });
  const meta = { bbox: SITE_BBOX, osmBase: data.osm3s?.timestamp_osm_base ?? null, bakedAt: new Date().toISOString(), source: "OpenStreetMap contributors (ODbL), via Overpass API" };
  writeFileSync("public/site/buildings.geojson", JSON.stringify({ type: "FeatureCollection", meta, features: buildings }));
  writeFileSync("public/site/roads.geojson", JSON.stringify({ type: "FeatureCollection", meta, features: roads }));

  const nb = buildings.length, nr = roads.length;
  const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) : "0") + "%";
  console.log(`OSM base: ${meta.osmBase}`);
  console.log(`Buildings: ${nb}  height tag ${tagHeight} (${pct(tagHeight, nb)})  levels tag ${tagLevels} (${pct(tagLevels, nb)})  fallback ${fallback} (${pct(fallback, nb)})`);
  console.log(`Roads: ${nr}  width tag ${roadWidthTag} (${pct(roadWidthTag, nr)})  lanes ${roadLanes} (${pct(roadLanes, nr)})  class estimate ${roadClass} (${pct(roadClass, nr)})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
