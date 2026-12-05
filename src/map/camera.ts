/**
 * Camera controls tuned for inspecting one building from every side (D-030).
 *
 * Mouse:     drag = pan · right-drag / middle-drag / Ctrl or Alt + drag = orbit · wheel = zoom to cursor
 * Trackpad:  two-finger swipe = orbit · pinch = zoom · Shift + swipe = pan
 * Keyboard:  Q / E = turn 15° · W / S = tilt · F = fit the building · arrows and +/- as usual
 *
 * Orbiting pivots on the plot when it is on screen, so the building stays put
 * under the cursor instead of swinging round the middle of the map.
 */
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";

type LngLat = [number, number];

export interface CameraApi {
  fit(height: number, opts?: { pitch?: number; bearing?: number }): void;
  rotateBy(deg: number): void;
  setPitch(p: number): void;
  setSpin(on: boolean): void;
  dispose(): void;
}

const MAX_PITCH = 85;
const ORBIT_DEG_PER_PX = 0.35; // mouse drag
const TRACKPAD_DEG_PER_PX = 0.25; // two-finger swipe

/**
 * Mouse wheels move in notches: wheelDelta is a multiple of 120 (Chrome, Edge, Safari on
 * Windows and macOS), or deltaMode is "lines" (Firefox). Trackpads send small pixel
 * deltas, often with a sideways component. Heuristic, decided once per gesture.
 */
function looksLikeTrackpad(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0 && !e.shiftKey) return true;
  const w = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (w !== undefined && w !== 0) return w === -3 * e.deltaY || w % 120 !== 0;
  return !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 40;
}

export function installCamera(map: MLMap, getPivot: () => LngLat | null, onSpinChange: (on: boolean) => void, subjectHeight: () => number): CameraApi {
  const container = map.getContainer();
  map.dragRotate.disable(); // replaced by the pivot orbit below
  map.touchPitch.enable();
  map.setMaxPitch(MAX_PITCH);

  // --- orbit about a pivot that stays fixed on screen
  const pivotOnScreen = (): { ll: LngLat; px: maplibregl.Point } | null => {
    const ll = getPivot();
    if (!ll) return null;
    const px = map.project(ll);
    const { clientWidth: w, clientHeight: h } = container;
    if (px.x < 0 || px.y < 0 || px.x > w || px.y > h) return null;
    return { ll, px };
  };
  const orbit = (dBearing: number, dPitch: number) => {
    const piv = pivotOnScreen();
    const bearing = map.getBearing() + dBearing;
    const pitch = Math.max(0, Math.min(MAX_PITCH, map.getPitch() + dPitch));
    if (!piv) { map.jumpTo({ bearing, pitch }); return; }
    // Turn, then slide the map until the plot is back where it was on screen. Perspective
    // makes the slide non-linear, so correct a few times; it converges in 2 or 3 steps.
    map.jumpTo({ bearing, pitch });
    const mid = map.project(map.getCenter());
    for (let i = 0; i < 4; i++) {
      const now = map.project(piv.ll);
      const ex = now.x - piv.px.x, ey = now.y - piv.px.y;
      if (Math.abs(ex) + Math.abs(ey) < 0.5) break;
      map.jumpTo({ center: map.unproject([mid.x + ex, mid.y + ey]) });
    }
  };

  // rAF batching so fast input streams stay smooth
  let pending = { b: 0, p: 0, px: 0, py: 0 };
  let frame = 0;
  const flush = () => {
    frame = 0;
    const d = pending;
    pending = { b: 0, p: 0, px: 0, py: 0 };
    if (d.b || d.p) orbit(d.b, d.p);
    if (d.px || d.py) {
      const mid = map.project(map.getCenter());
      map.jumpTo({ center: map.unproject([mid.x + d.px, mid.y + d.py]) });
    }
  };
  const queue = (b: number, p: number, px = 0, py = 0) => {
    pending.b += b; pending.p += p; pending.px += px; pending.py += py;
    if (!frame) frame = requestAnimationFrame(flush);
  };

  // --- spin (turntable for presenting)
  let spinning = false, spinFrame = 0, last = 0;
  const spinStep = (t: number) => {
    if (!spinning) return;
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    orbit(8 * dt, 0); // 8° a second: one turn in 45 s
    spinFrame = requestAnimationFrame(spinStep);
  };
  const setSpin = (on: boolean) => {
    if (on === spinning) return;
    spinning = on;
    last = 0;
    if (on) spinFrame = requestAnimationFrame(spinStep);
    else cancelAnimationFrame(spinFrame);
    onSpinChange(on);
  };
  const userInput = () => setSpin(false);

  // --- mouse orbit: right or middle button, or Ctrl/Alt with the left button
  let dragging: { x: number; y: number; moved: boolean } | null = null;
  let suppressMenuUntil = 0;
  const onDown = (e: MouseEvent) => {
    userInput();
    const orbitButton = e.button === 2 || e.button === 1 || (e.button === 0 && (e.ctrlKey || e.altKey));
    if (!orbitButton) return;
    e.preventDefault();
    e.stopPropagation(); // keep MapLibre's pan from starting
    dragging = { x: e.clientX, y: e.clientY, moved: false };
    container.style.cursor = "move";
  };
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) dragging.moved = true;
    dragging.x = e.clientX; dragging.y = e.clientY;
    queue(dx * ORBIT_DEG_PER_PX, -dy * ORBIT_DEG_PER_PX);
  };
  const onUp = () => {
    if (!dragging) return;
    if (dragging.moved) suppressMenuUntil = performance.now() + 300;
    dragging = null;
    container.style.cursor = "";
  };
  const onMenu = (e: MouseEvent) => {
    e.preventDefault();
    // A right-drag that orbited must not count as a right-click (which deletes a corner).
    if (performance.now() < suppressMenuUntil) e.stopPropagation();
  };

  // --- wheel: mouse wheel zooms (MapLibre), trackpad swipes orbit or pan, pinch zooms (MapLibre)
  let gesture: { trackpad: boolean; until: number } | null = null;
  const onWheel = (e: WheelEvent) => {
    userInput();
    if (e.ctrlKey) return; // pinch: let MapLibre zoom
    const now = performance.now();
    // Decide once per gesture so a swipe never flips between orbit and zoom halfway.
    if (!gesture || now > gesture.until) gesture = { trackpad: looksLikeTrackpad(e), until: 0 };
    gesture.until = now + 250;
    if (!gesture.trackpad) return; // mouse wheel: MapLibre zooms to the cursor
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) queue(0, 0, e.deltaX || 0, e.deltaY);
    else queue(-e.deltaX * TRACKPAD_DEG_PER_PX, -e.deltaY * TRACKPAD_DEG_PER_PX);
  };

  // --- keys (when the map has focus)
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "q") rotateBy(-15);
    else if (k === "e") rotateBy(15);
    else if (k === "w") setPitch(map.getPitch() + 10);
    else if (k === "s") setPitch(map.getPitch() - 10);
    else if (k === "f") fit(subjectHeight());
    else return;
    e.preventDefault();
    userInput();
  };

  container.addEventListener("mousedown", onDown, true);
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  container.addEventListener("contextmenu", onMenu, true);
  container.addEventListener("wheel", onWheel, { capture: true, passive: false });
  container.addEventListener("keydown", onKey);
  map.on("touchstart", userInput);

  const rotateBy = (deg: number) => {
    const piv = getPivot();
    map.easeTo({ bearing: map.getBearing() + deg, ...(piv ? { center: piv } : {}), duration: 450 });
  };
  const setPitch = (p: number) => map.easeTo({ pitch: Math.max(0, Math.min(MAX_PITCH, p)), duration: 400 });

  /** Frame the plot and a building of `height` metres so both the base and the top are in view. */
  const fit = (height: number, opts: { pitch?: number; bearing?: number } = {}) => {
    const piv = getPivot();
    if (!piv) return;
    const pitch = opts.pitch ?? map.getPitch();
    const h = container.clientHeight;
    // Vertical extent in metres that has to fit: the building seen from this pitch plus the plot.
    const rad = (pitch * Math.PI) / 180;
    const span = Math.max(60, height * Math.sin(rad) + 70 * Math.cos(rad) + 40);
    const mPerPxAtZ0 = (40075016.686 * Math.cos((piv[1] * Math.PI) / 180)) / 512;
    const zoom = Math.max(15.5, Math.min(19.5, Math.log2((mPerPxAtZ0 * h * 0.5) / span)));
    // Push the plot below the middle so a tall building rises into the frame.
    const lift = Math.min(h * 0.3, (height * Math.sin(rad)) / ((mPerPxAtZ0 / 2 ** zoom) * 2.2));
    // Keep the building in the part of the map not covered by the concepts panel.
    // (360 px panel + 56 px for the zoom buttons, desktop layout only; see styles.css .cpanel)
    const cover = window.innerWidth > 860 ? 416 : 0;
    map.easeTo({ center: piv, zoom, pitch, bearing: opts.bearing ?? map.getBearing(), offset: [-cover / 2, lift], duration: 800 });
  };

  return {
    fit, rotateBy, setPitch, setSpin,
    dispose() {
      setSpin(false);
      container.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      container.removeEventListener("contextmenu", onMenu, true);
      container.removeEventListener("wheel", onWheel, { capture: true } as EventListenerOptions);
      container.removeEventListener("keydown", onKey);
    },
  };
}
