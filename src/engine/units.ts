/** Thai land units: 1 rai = 4 ngan = 400 square wah = 1,600 m² (D-013). */
export const SQM_PER_RAI = 1600;
export const SQM_PER_NGAN = 400;
export const SQM_PER_WAH = 4;

export interface RaiNganWah {
  rai: number;
  ngan: number;
  wah: number;
}

export function toRaiNganWah(sqm: number): RaiNganWah {
  // Round to 0.1 wah first so float noise (299.9999) cannot show as 2 ngan 100 wah.
  const totalWah = Math.round((sqm / SQM_PER_WAH) * 10) / 10;
  const rai = Math.floor(totalWah / 400);
  const ngan = Math.floor((totalWah - rai * 400) / 100);
  const wah = totalWah - rai * 400 - ngan * 100;
  return { rai, ngan, wah: Math.round(wah * 10) / 10 };
}

export function formatRaiNganWah(sqm: number): string {
  const { rai, ngan, wah } = toRaiNganWah(sqm);
  return `${rai}-${ngan}-${wah.toFixed(1)}`;
}
