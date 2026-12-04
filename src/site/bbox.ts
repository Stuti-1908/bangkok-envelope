/** Pre-baked site extent: mid-Thonglor to Ekkamai, inside sub-zone ย.9-19 (D-002). */
export const SITE_BBOX = {
  south: 13.7265,
  west: 100.574,
  north: 13.742,
  east: 100.592,
} as const;

/** Local ENU origin used for all metric geometry (centre of the box). */
export const ORIGIN = {
  lng: (SITE_BBOX.west + SITE_BBOX.east) / 2,
  lat: (SITE_BBOX.south + SITE_BBOX.north) / 2,
} as const;
