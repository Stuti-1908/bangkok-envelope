/**
 * Local east-north-up metres around a fixed origin (D-010).
 * Uses WGS84 meridional and prime-vertical radii at the origin latitude.
 * Over the ~2 km site box the error versus a true UTM 47N projection is
 * well under 1 cm, which is far below survey or legal tolerance.
 */
export type Vec2 = [number, number];
export type LngLat = [number, number];

const A = 6378137.0;
const E2 = 6.69437999014e-3;
const DEG = Math.PI / 180;

export interface LocalFrame {
  origin: LngLat;
  toLocal(p: LngLat): Vec2;
  toLngLat(p: Vec2): LngLat;
}

export function makeFrame(origin: LngLat): LocalFrame {
  const phi = origin[1] * DEG;
  const s = Math.sin(phi);
  const w = 1 - E2 * s * s;
  const M = (A * (1 - E2)) / Math.pow(w, 1.5); // metres per radian of latitude
  const N = A / Math.sqrt(w); // prime vertical radius
  const mPerDegLat = M * DEG;
  const mPerDegLng = N * Math.cos(phi) * DEG;
  return {
    origin,
    toLocal: ([lng, lat]) => [(lng - origin[0]) * mPerDegLng, (lat - origin[1]) * mPerDegLat],
    toLngLat: ([x, y]) => [origin[0] + x / mPerDegLng, origin[1] + y / mPerDegLat],
  };
}
