import type { SkyOrder } from "./types";

/** Cell order that matches the zoom; null while cells would be too small to aim at. */
export function orderForViewport(widthDeg: number): SkyOrder | null {
  if (widthDeg <= 7.5) return 9;
  if (widthDeg <= 15) return 8;
  if (widthDeg <= 30) return 7;
  if (widthDeg <= 60) return 6;
  return null;
}
