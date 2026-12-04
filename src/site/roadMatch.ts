/**
 * Guesses which plot edges face a public road, from the baked OSM road lines (D-008).
 * An edge counts as road-facing when a road centreline runs roughly parallel to it
 * within half the road width plus a tolerance. The user can always override.
 */
import type { Vec2 } from "../engine/projection";

export interface LocalRoad {
  id: string;
  name: string | null;
  width: number;
  pts: Vec2[];
}

function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export interface EdgeMatch {
  width: number | null;
  roadName: string | null;
}

export function matchRoadEdges(ring: Vec2[], roads: LocalRoad[], tolerance = 6): EdgeMatch[] {
  const n = ring.length;
  return ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 2) return { width: null, roadName: null };
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let best: { d: number; road: LocalRoad } | null = null;
    for (const r of roads) {
      for (let k = 1; k < r.pts.length; k++) {
        const p = r.pts[k - 1], q = r.pts[k];
        const sl = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (sl < 1) continue;
        const cos = Math.abs(((q[0] - p[0]) * ux + (q[1] - p[1]) * uy) / sl);
        if (cos < 0.87) continue; // within ~30°
        const d = pointSegDist(mid, p, q);
        if (d <= r.width / 2 + tolerance && (!best || d < best.d)) best = { d, road: r };
      }
    }
    return best ? { width: best.road.width, roadName: best.road.name } : { width: null, roadName: null };
  });
}
