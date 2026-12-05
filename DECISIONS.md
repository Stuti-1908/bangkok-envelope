# DECISIONS.md

The brief says questions won't be answered, so every judgment call is logged here: what was unclear, what I picked, and why.
Times are IST, with hours since the clock started.

Clock started: Fri 4 Dec 2026, 21:19:35 IST  ·  Deadline: Sun 6 Dec 2026, 21:19:35 IST

Legal sources used throughout:
- **PLAN**: Ministerial Regulation enforcing the Bangkok Comprehensive Plan B.E. 2556, Royal Gazette vol. 130 part 41 ก, 16 May 2556 (text extracted from the gazette PDF)
- **BMA**: Bangkok Metropolitan Administration Building Control Ordinance B.E. 2544 (ASA consolidated text)
- **MR55**: Ministerial Regulation No. 55 (B.E. 2543) under the Building Control Act (ASA consolidated text, cross-checked with the OCS transcription)
- **MR33**: Ministerial Regulation No. 33 (B.E. 2535) on high-rise and extra-large buildings (ASA consolidated text, OCS transcription for ข้อ 2)

---

## D-001 · Use the 2013 plan, not the draft 4th revision
- **When:** 4 Dec, ~23:00 · hour 2
- **Context:** The draft 4th revision was on public display Aug to Nov 2026 and is expected to take effect in 2027. The brief says "real", so which law?
- **Options:** 2013 plan (in force) / draft 4th revision / both
- **Decision:** PLAN B.E. 2556 is the law the tool applies. The draft is mentioned in the write-up, not computed.
- **Why:** A developer buying land today is bound by the plan in force. Draft numbers can still change after the hearing.
- **Trade-off / risk:** Results may be out of date within a year.
- **Revisit if:** The 4th revision is published in the Royal Gazette.

## D-002 · One zone: ย.9, sub-zone ย.9-19, Thonglor
- **When:** 5 Dec, ~00:00 · hour 3
- **Context:** The brief asks for one zone done properly. The plan text only names areas ย.9-1 to ย.9-30; the boundaries are on the annexed map.
- **Options:** ย.8 / ย.9 / ย.10 / a commercial zone
- **Decision:** ย.9 (high-density residential, brown): FAR 7 : 1, OSR ≥ 4.5%, permeable ground ≥ 50% of open space, all from PLAN ข้อ 16. Site box lat 13.7265 to 13.7420, lon 100.5740 to 100.5920 (mid-Thonglor to Ekkamai, north of the Sukhumvit commercial strip).
- **Why:** Condo-heavy, and it has wide, medium and narrow roads side by side, so every road rule shows up. I confirmed the ย.9-19 block myself on the official zoning map; the AI could not find a published GIS layer and said so instead of guessing.
- **Trade-off / risk:** Any plot drawn outside ย.9-19 is still computed with ย.9 rules.
- **Revisit if:** A machine-readable zoning layer becomes available; then zone lookup per plot.

## D-003 · Apply BMA 2544 and MR 55 together, stricter value wins; MR 33 always applies
- **When:** 4 Dec, ~23:30 · hour 2
- **Context:** Inside Bangkok both the BMA ordinance and MR 55 regulate setbacks and open space, and they differ (e.g. open space 30% of land in BMA ข้อ 52 vs 30% of the largest floor in MR 55 ข้อ 33). None of the texts I read says which prevails.
- **Decision:** Take the stricter value per rule and cite both. MR 33 always applies to high-rise or extra-large buildings.
- **Why:** A developer's question is "what is safe to plan for". Stricter is safe.
- **Trade-off / risk:** Can understate what a permit office would actually allow.
- **Revisit if:** A BMA permit officer or Thai counsel confirms which text governs.

## D-004 · Corner plots: every fronting road applies its own 2 : 1 plane
- **When:** 4 Dec, ~23:30 · hour 2
- **Context:** MR 55 ข้อ 46 says use the wider road on corners (narrow-road frontage ≤ 60 m); BMA ข้อ 49 only says "nearest road". Both measure from the road nearest the building, not each point.
- **Decision:** Each road edge cuts the envelope with its own plane, so at every point the strictest plane wins.
- **Why:** Conservative, and correct for the narrow side of a corner plot under the BMA reading.
- **Trade-off / risk:** On corner plots this can be lower than the MR 55 ข้อ 46 reading allows.
- **Revisit if:** Permit practice confirms the wider-road reading; then add it as a toggle.

## D-005 · High-rise vs low-rise envelope, chosen by road access
- **When:** 5 Dec, ~00:00 · hour 3
- **Context:** MR 33 is a cliff: at ≥ 23 m or ≥ 10,000 m² the building needs 6 m from every boundary and road (ข้อ 4), a 6 m fire road around it (ข้อ 3), and 12 m frontage on a ≥ 10 m road (ข้อ 2).
- **Decision:** Two envelopes. Low-rise: capped just under 23 m and 10,000 m², no MR 33. High-rise: 6 m all round, no height cap except the planes. "Auto" picks high-rise only when ข้อ 2 access passes. The ข้อ 3 fire road is assumed to fit inside the ข้อ 4 setback.
- **Why:** The two regimes are genuinely different products, and the 7 m soi case must visibly fail high-rise.
- **Trade-off / risk:** The fire road was assumed, not drawn, until Sprint 3; it is now drawn and checked per concept (D-029).
- **Revisit if:** Concepts need a fire-road layout; then check the 6 m clear width explicitly.

## D-006 · FAR bonuses are out of scope
- **When:** 4 Dec, ~23:30 · hour 2
- **Context:** PLAN ข้อ 51 to 57 allow up to +20% FAR for affordable housing, public open space, park-and-ride, water retention and green building.
- **Decision:** Base FAR 7 only; bonuses listed in "what's next".
- **Why:** Each bonus needs design inputs the brief does not give. Base FAR is what a developer underwrites first.

## D-007 · How height and floors are measured
- **When:** 5 Dec, ~00:00 · hour 3
- **Decision:** Height is measured to the roof deck (MR 55 ข้อ 1, MR 33 ข้อ 1; flat roofs assumed). Each floor's allowed plate is tested at the top of that floor, which is conservative because setbacks only grow with height. Floor-to-floor default 3.0 m, editable (2.6 to 6.0 m). The envelope surface is sliced every 1.0 m.
- **Trade-off / risk:** The 1 m slicing makes the 2 : 1 slope a fine staircase rather than a true plane; never on the unsafe side.

## D-008 · Road width
- **When:** 5 Dec, ~00:00 · hour 3
- **Context:** The rules use right-of-way width (เขตทาง). OSM in the box has width tags on 0% of 629 roads and lane counts on 4.3%.
- **Decision:** Width per plot edge is editable. Drawn plots get an estimate from OSM (lanes × 3.25 m + 3 m, or a class default) and the user is told to confirm it. Presets use 18 m for Thonglor main road, 10 m and 7 m for the sois, from the candidate's survey of the area, flagged as assumptions in the UI. The road centreline is assumed to sit W/2 beyond the plot boundary.
- **Revisit if:** BMA road-width data or a cadastral road layer can be baked in.

## D-009 · Pre-baked static site data, no live API at runtime
- **When:** 5 Dec, ~00:00 · hour 3
- **Decision:** `scripts/bake-site.ts` pulls OSM buildings and roads for the box once (via an Overpass mirror; the main endpoint refused scripted use) into `public/site/*.geojson`. No Google 3D tiles.
- **Why:** Zero runtime failure risk and no API key or billing exposed on a public link.
- **Result of first bake (OSM base 2026-12-04):** 3,753 buildings; only 2 (0.1%) have a height tag and 52 (1.4%) a level count; 98.6% use estimated heights. 629 roads.
- **Trade-off / risk:** Surrounding heights are mostly guesses. They are drawn in a lighter grey and the footer says so.
- **Revisit if:** Overture buildings (which carry more heights) can be baked within time; that is the next data step.

## D-010 · Geometry engine
- **When:** 4 Dec, ~23:30 · hour 2
- **Decision:** Pure TypeScript, no DOM. Local east-north-up metres around the plot centroid (WGS84 radii; error far under 1 cm over a plot). Clipper2 on integer millimetres. Allowed plate at height z = plot minus the union of per-edge setback regions.
- **Why:** Uniform polygon offsetting cannot give different setbacks per edge and breaks on concave plots.

## D-011 · Building types: condominium and office
- **When:** 5 Dec, ~00:10 · hour 3
- **Decision:** Two types. They change BMA ข้อ 52 open space (30% vs 10% of land), parking ratios and the PLAN ข้อ 16 use limits (office over 10,000 m² needs a 16 m road or a station within 500 m).
- **Finding:** In ย.9 at full FAR, OSR needs 4.5% × 7 = 31.5% of the land, which is stricter than both 30% and 10%. So at full FAR the footprint cap is the same for both types; the type switch matters below full FAR and through parking and use limits. A unit test pins this.

## D-012 · Condo parking switch on unit size
- **When:** 5 Dec, ~00:10 · hour 3
- **Context:** The BMA ข้อ 84(3) text I read says 1 space per condo unit with no size condition; the candidate's reading of Bangkok practice is 1 per unit only for units ≥ 60 m², otherwise the large-building rule of 1 per 120 m² (ข้อ 84(16)), whichever is higher.
- **Decision:** Implement the candidate's reading, with average unit size exposed in the UI (default 45 m²), and show the source conflict next to the result.
- **Status:** Built in Sprint 2 (5 Dec, ~17:00 · hour 20). Average unit size input under the building type, condo only. The parking row on each concept says which basis won and carries the source-conflict note.
- **Revisit if:** The amending regulation is located and read.

## D-013 · Units
- **Decision:** Plot area in m² and in rai-ngan-wah (1 rai = 4 ngan = 400 sq wah = 1,600 m²).

## D-014 · Unverified items are "info", never pass/fail
- **Decision:** EIA thresholds and parking amendments are shown as information until read in the source text.

## D-015 · Road setbacks as bands, neighbour setbacks as round-ended buffers
- **When:** 5 Dec, ~00:00 · hour 3
- **Decision:** Road edges (R7 setback, R8 plane, R16 6 m) cut a band of the required depth measured perpendicular to the road line, extended by its own depth past each edge end. Neighbour edges (R11, R16) cut a buffer around the boundary segment with round ends.
- **Why:** Road rules are measured perpendicular to the road. Neighbour rules are a distance to the boundary, and round ends are what make reflex corners correct; a unit test on an L-shaped plot checks the exact 4 − π m² corner term.
- **Trade-off / risk:** A road is treated as straight along each edge.

## D-016 · All plot 3D in one Three.js layer
- **When:** 5 Dec, ~00:00 · hour 3
- **Decision:** The envelope, floor-plate outlines and concept massing live in a single Three.js custom layer. MapLibre's fill-extrusion is used only for the surrounding city.
- **Why:** Splitting plot geometry across MapLibre and Three.js depth passes causes z-fighting when orbiting.

## D-017 · Fallback heights for context buildings
- **Decision:** Height tag, else levels × 3.2 m, else a default by building type (house 7 m, apartments 24 m, office 30 m, other 9 m).

## D-018 · Every facade assumed to have openings
- **Decision:** BMA ข้อ 54 distances (2 m up to 9 m, 3 m above) apply on all neighbour edges.
- **Why:** Condos and offices have windows on every face in practice; a blank party wall is a design choice for later.

## D-019 · How "12 m frontage" is measured
- **Decision:** The longest continuous run of road edges whose road is ≥ 10 m wide (≥ 18 m above 30,000 m²), so a frontage drawn with extra vertices still counts as one side.

## D-020 · Preset plots are illustrative
- **Decision:** Three presets placed against real OSM road lines (Soi Sukhumvit 55 × Soi Thong Lo 13 corner; L-shape on Soi Thong Lo 25; rectangle on Soi Thong Lo 17), rejected automatically if any other road crosses them. Existing buildings that touch the plot are hidden (full polygon test since Sprint 2, see D-026).
- **Trade-off / risk:** They are not cadastral parcels. The UI says so.

## D-021 · Stack
- **Decision:** Vite + React + TypeScript, MapLibre GL JS 6 with the OpenFreeMap Positron basemap (no key), Three.js, clipper2-js, Vitest. Static deploy on Vercel.
- **Why:** No server is needed, so nothing to break at runtime and no secrets.

## D-022 · Concept A and B: how they are generated
- **When:** 5 Dec, ~16:00 · hour 19
- **Decision:**
  - **A, podium + tower.** Podium is the high-rise plate shrunk until it fits the open-space footprint cap, 3 floors. Tower is the podium set in 3 m, then shrunk to at most 1,000 m² a floor. Every floor is clipped by the plate allowed at its own top, so the 2 : 1 planes step the tower back. Stop when the FAR is used up, a floor drops below 80 m², or a tower floor is cut below half the typical tower plate.
  - **B, low-rise block.** The low-rise plate shrunk so every floor that fits under 23 m also fits under min(FAR, 9,999 m²). It never triggers MR 33.
- **Why:** These are the two moves a Thonglor developer actually weighs: go tall and pay for MR 33 (access, 6 m setbacks, fire road), or stay under 23 m / 10,000 m² and avoid it. On a 7 m soi the tower fails road access and the block passes, which a unit test pins.
- **Trade-off / risk:** They are massing studies, not designs. Cores, ramps and the fire road are not drawn. The tuning numbers (3 floors, 3 m, 1,000 m², 0.5, 80 m²) are my assumptions, not rules.

## D-023 · Concepts are checked independently of how they were made
- **When:** 5 Dec, ~16:00 · hour 19
- **Decision:** `checkConcept` re-tests every floor against the plate allowed at its top under the regime its own size triggers, plus FAR, open space, OSR, road access, the office use limit and parking. Pass means no row fails.
- **Why:** A generator that grades its own work hides bugs. If the generator is wrong, the checklist shows it.

## D-024 · Unit count: 75% of floor area is sellable
- **When:** 5 Dec, ~16:00 · hour 19
- **Decision:** units = floor(GFA × 0.75 ÷ average unit size). Feeds parking and the EIA note.
- **Trade-off / risk:** 0.75 is a typical net-to-gross for Bangkok condos, not a rule. It is shown in the parking note.

## D-025 · Engine runs in a Web Worker
- **When:** 5 Dec, ~17:00 · hour 20
- **Decision:** The full analysis (envelope, floor stack, two concepts, checks) runs in a worker. Each request carries a sequence number and only the newest result is drawn.
- **Why:** On large plots the concepts take up to ~400 ms. In the worker, dragging a corner never freezes the map.

## D-026 · Hide context buildings that touch the plot
- **When:** 5 Dec, ~17:00 · hour 20
- **Decision:** A building is hidden if any corner of it is inside the plot, any plot corner is inside it, or any edges cross (after a bounding-box prefilter).
- **Why:** The Sprint 1 centroid test left half-overlapping buildings standing inside the envelope.

## D-027 · Offsets by erosion, not Clipper's polygon offset
- **When:** 5 Dec, ~15:00 · hour 18
- **Finding:** clipper2-js `InflatePaths` on closed polygons gave wrong areas for a negative delta (a 5 m inset of a 40 × 30 m rectangle gave 705 m², not 600). On open paths it treats the delta as the full width, not the radius.
- **Decision:** Inset = the polygon minus round-ended buffers around every edge. A unit test checks the exact 600 m².

## D-028 · Camera opens from the widest road
- **When:** 5 Dec, ~17:20 · hour 20
- **Decision:** Choosing a preset moves the camera to stand on the widest fronting road, 30° off square, looking across the plot.
- **Why:** That is the view a client recognises, and on the corner preset it keeps the 105 m tower next door from hiding the massing.

## D-029 · Fire-truck road drawn and checked
- **When:** 5 Dec, ~17:40 · hour 20
- **Source:** MR33 ข้อ ๓: a road with at least 6.00 m of driving surface, uncovered, all round the building, so fire trucks can get in and out. ข้อ ๒: the 12 m strip from the frontage to the building must stay clear for fire trucks.
- **Decision:** For any concept that triggers MR 33, the footprint is grown by 6 m with round corners and the building is cut out; that band is the fire road and is drawn in red on the ground. The part that lands on the plot or on the public road beyond a road edge is fine; any part on a neighbour's land fails the check, with the area shown. A 12 m × 6 m strip on the longest frontage is drawn stronger as the truck entry.
- **Why:** In the high-rise regime the 6 m setback from neighbours (ข้อ 4) usually makes room for the road, so the check mostly passes, but a hand-drawn concept or a future design could break it, and a client wants to see where the trucks go.
- **Trade-off / risk:** Turning circles, the truck route outside the plot and ramp clearances are not modelled. Low-rise concept B needs no fire road and none is drawn.

## D-030 · Camera controls for inspecting one building
- **When:** 5 Dec, ~17:50 · hour 20
- **Context:** MapLibre's defaults are built for maps: a trackpad two-finger swipe zooms, orbiting needs a right-drag that most laptop users never find, and rotation swings round the middle of the screen, so the building slides away.
- **Decision:**
  - Mouse: drag pans, right-drag (or middle-drag, or Ctrl/Alt + drag) orbits, wheel zooms to the cursor.
  - Trackpad: two-finger swipe orbits, pinch zooms, Shift + swipe pans.
  - Orbit pivots on the plot: the plot stays exactly where it is on screen while the view turns (corrected iteratively, because perspective makes the correction non-linear).
  - Keys Q/E turn, W/S tilt, F fits. Toolbar: Fit, ±45°, Top, 3D, Street, Spin (a slow turntable for presenting that stops on any input), and a help card.
  - Pitch up to 85° so the massing can be seen from street level.
- **Trade-off / risk:** Telling a mouse wheel from a trackpad is a heuristic (notched wheel deltas vs small pixel deltas), decided once per gesture so a swipe never switches mode halfway. A smooth-scrolling mouse may be read as a trackpad; then the swipe orbits, and pinch or +/- still zoom.

## D-031 · Cores, basement parking and ramps
- **When:** 5 Dec, ~18:10 · hour 21
- **Context:** A massing without cores and parking overstates what a plot can hold. I have not read the regulations on fire stairs, lifts or parking ramps, so the sizes below are typical Bangkok practice, written down as assumptions and shown as such in the checklist ("Design assumption (D-031)"). The one rule used is MR33 ข้อ 4, which keeps a high-rise 6 m from the boundary below ground too.
- **Decision:**
  - **Core:** 2 fire stairs (2.8 m each) plus lifts (2.6 m each) in a 6 m deep block. Lifts: 1 per 70 condo units or 1 per 4,000 m² of office, at least 2. One row of lifts; if that is too long for the floor, two facing banks. The core must fit inside every floor it serves, so it is placed in their common area, nearest its centre, aligned with the main frontage. It runs from the lowest basement to 3 m above the roof.
  - **Basement:** 30 m² per parking space (bays plus aisles), 3 m a level, at most 6 levels. High-rise: plot set in 6 m (MR33 ข้อ 4). Low-rise: under the ground floor, since I have no verified basement setback for it. Parking is kept out of the floor area here; whether it counts toward FAR is not verified.
  - **Ramp:** straight, 6 m two-way, 15% slope (20 m a level), under the ground floor so it does not use up the open space or the fire road, clear of the core by 1 m, as near the main frontage as it fits. Levels alternate direction.
  - **Generator respects the core:** concept A drops top floors that cannot hold the core, because lifts and stairs have to run the full height. If the core blocks the ramp, the core slides away from the frontage.
  - **Checks:** "core fits every floor" and "ramp fits" are pass/fail geometry checks on my own layout. Basement size is a note.
- **View:** "Show inside" (on by default with a concept) turns floors to outlines so the core, basement levels and ramps read through them. Off gives a solid massing for presenting, with only the lift overrun on the roof.
- **Trade-off / risk:** No travel distance to stairs, no turning radius, no ramp transitions. Every one of these numbers should be confirmed against the regulations or by an architect before they mean anything. Parking layout, ramp slope and what the texts say about FAR were checked later, see D-032.

## D-032 · Parking layout, and what the texts say about ramps and FAR
- **When:** 5 Dec, ~19:00 · hour 22
- **Context:** The basement was sized at 30 m² a car. Before freezing the code I went back to the two texts already in hand (PLAN B.E. 2556 from the gazette, BMA 2544 consolidated text) to check ramps, bays and whether basements count toward FAR.
- **What BMA 2544 says (verified):**
  - ข้อ 86: a bay at 90° to the aisle is at least 2.40 × 5 m (parallel 2.40 × 6 m, angled 2.40 × 5.50 m).
  - ข้อ 88: a vehicle entrance is at least 6 m two-way (3.50 m one-way); the aisle is at least 6 m when bays are at more than 60°.
  - ข้อ 99: a car ramp between floors is at most 15% steep, and a flight rising more than 5 m needs a 6 m landing. A curved ramp needs a 6 m inner radius and at most 12%.
  - ข้อ 94: a basement car park needs ventilation that changes the air in 15 minutes (not modelled).
- **What the texts do not say:** a width for the ramp itself. The 6 m two-way ramp stays an assumption, matched to the ข้อ 88 entrance width.
- **FAR (PLAN ข้อ 3, ข้อ 54):** FAR is the floor area of every floor of every building over the land. The plan exempts only extra public parking near listed rail stations (ข้อ 54, a bonus). Neither text says whether basements or required parking are left out of "floor area"; that definition sits in the Building Control Act or a ministerial regulation I have not read. Not verified.
- **Decision:**
  - Parking is laid out, not estimated: 2.40 × 5 m bays either side of 6 m aisles, along the main frontage, clear of the core (plus 1 m) and the ramp. A bay counts only if the aisle in front of it is clear. A few grid offsets are tried and the best count wins. The same layout repeats on every level; levels = spaces needed / bays a level, at most 6.
  - The basement row is now pass/fail on that count (BMA ข้อ 86, 88). The ramp row cites ข้อ 99 for slope and rise; width is marked as an assumption.
  - The concepts still keep basements out of FAR, but a new note row, "Floor area if basements count", shows the total and the FAR with them, so a reader can see the risk.
- **Finding:** at 50 bays on the 60 × 50 m corner basement (about 36 m² a bay with aisles), the old 30 m² guess was optimistic. Small plots now fail honestly: on 40 × 30 m, concept A fits 4 bays a level and cannot park its units in 6 levels.
- **Trade-off / risk:** no aisle connections between modules, no turning space at aisle ends, no columns, no ramp transitions. The layout shows capacity, not a design.

## D-033 · Layout for a first look, and the break-it pass
- **When:** 5 Dec, ~19:10 · hour 22
- **Context:** On a 1366 × 768 laptop the concepts and checks sat below the fold, and the legend could run into the attribution.
- **Decision:** concepts and checks move to a collapsible right-hand panel over the map; only the selected concept shows its full checklist, the other shows its pass/fail and any failing rows. Floor-to-floor and unit size fold into an "Assumptions" row. Fit frames the building in the part of the map the panel leaves visible. On narrow screens everything stacks: map, concepts, then the inputs.
- **Break-it tests added:** a 10 × 10 m plot (envelope exists but no concept fits, both fail with a "Buildable floors" row and a warning), a 4 × 4 m plot, a bow-tie outline (warning: the outline crosses itself), collinear and repeated corners, frontage at 12 m vs 11.9 m (MR33 access flips from pass to fail), an office over 10,000 m² on a 10 m road (R5 fails, passes on 16 m), and bay geometry. Every analysis result is checked to hold only finite numbers.
- **Bug found by the pass:** the L-shape preset hung the engine (it did in the previous build too; the page kept showing the last result, which is how it went unnoticed). Cause: an inset of a plate with rounded corners unions hundreds of overlapping round buffers in one Clipper call, which stalls. Fix: merge the buffers in a balanced tree of small unions, keeping every edge, and return empty at once when the inset is at least half the plate's narrower side. A test now runs all three presets with a time limit and pins their verdicts.

---

## Assumptions about the domain

| # | Assumption | Why I think it holds | How I'd check it |
|---|---|---|---|
| A-1 | The plot boundary on a road edge is the road's right-of-way line | Normal for titled land on a public road | Title deed survey |
| A-2 | Roads are straight along each plot edge | True for the preset sois | Use real road geometry for the plane |
| A-3 | A building side on a public road can use that road as its fire-truck road | Common reading; the text only says "around the building" | Ask the BMA fire department or a local architect |

## Cut from scope

| Item | Why cut | Would add next with |
|---|---|---|
| FAR bonuses (PLAN ข้อ 51 to 57) | Need design inputs | A bonus panel per clause |
| Zone lookup per plot | No published GIS layer | Digitise the ย.9-19 boundary |
| Overture heights | Time | DuckDB bake of Overture buildings |
