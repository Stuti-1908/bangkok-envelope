# Thonglor Site Envelope

A browser tool for a Bangkok developer: draw a plot in zone ย.9-19 (Thonglor), set the roads it faces and the building type, and see the rules that apply and the allowed 3D building envelope, live, among the real surrounding buildings.

- Rules, sources and every judgment call: [DECISIONS.md](DECISIONS.md)
- Engine (pure, unit-tested): `src/engine/`
- Map and 3D: `src/map/` (MapLibre for the city, one Three.js layer for all plot geometry)

```
npm install
npm run dev      # local
npm test         # engine tests
npm run build    # static build in dist/
npm run bake     # re-pull OSM buildings and roads into public/site/
```

Site data © OpenStreetMap contributors (ODbL). Basemap © OpenFreeMap / OpenMapTiles.
Illustrative tool, not a substitute for a licensed architect's check.
