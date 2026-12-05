/// <reference lib="webworker" />
/**
 * Runs the engine off the main thread so dragging a corner never blocks the map.
 * Messages carry a sequence number; the UI drops any result older than the latest.
 */
import { analyze, type AnalyzeInput } from "./analyze";

self.onmessage = (e: MessageEvent<{ seq: number; input: AnalyzeInput }>) => {
  const t0 = performance.now();
  try {
    const analysis = analyze(e.data.input);
    (self as unknown as Worker).postMessage({ seq: e.data.seq, analysis, ms: performance.now() - t0 });
  } catch (err) {
    (self as unknown as Worker).postMessage({ seq: e.data.seq, error: String(err), ms: performance.now() - t0 });
  }
};
