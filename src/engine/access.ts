import type { PlotInput } from "./envelope";

/**
 * Longest continuous run of road-facing edges whose road is at least `minW` wide.
 * Consecutive edges along the same road add up, so a drawn frontage with extra
 * vertices still counts as one side (R14 reading, D-019).
 */
export function longestFrontage(plot: PlotInput, minW: number): { length: number; width: number } {
  const n = plot.ring.length;
  const len = (i: number) => {
    const a = plot.ring[i], b = plot.ring[(i + 1) % n];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  };
  const ok = (i: number) => plot.roadWidths[i] != null && (plot.roadWidths[i] as number) >= minW;
  if (plot.roadWidths.every((_, i) => ok(i))) {
    let total = 0;
    for (let i = 0; i < n; i++) total += len(i);
    return { length: total, width: Math.min(...(plot.roadWidths as number[])) };
  }
  let best = { length: 0, width: 0 };
  for (let start = 0; start < n; start++) {
    if (!ok(start) || ok((start - 1 + n) % n)) continue; // start of a run
    let total = 0, w = Infinity;
    for (let k = 0, i = start; k < n && ok(i); k++, i = (i + 1) % n) {
      total += len(i);
      w = Math.min(w, plot.roadWidths[i] as number);
    }
    if (total > best.length) best = { length: total, width: w };
  }
  return best;
}
