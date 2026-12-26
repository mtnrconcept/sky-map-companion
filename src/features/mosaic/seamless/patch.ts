import { dilate, gaussian } from "../sharpen/filters";
import type { Pixels } from "./blend";

/** In arcseconds. */
const PIERCED_CORE = 2.4;
const HOLE_RIM = 0.8;
const STAR = 1.6;
const LOUDEST_TINT = 26;

/**
 * Prepares a survey that replaces a burnt DSS2 under a picture: the pierced
 * cores of its bright stars are filled and its loud colours softened.
 *
 * The same as clean_patch in scripts/deep-sky/seamless_catalog.py, which
 * measured the corrections on such pixels.
 */
export function cleanPatch(pixels: Pixels, size: number, pixelArcsec: number): void {
  const lowest = new Float32Array(size * size);
  for (let i = 0; i < lowest.length; i += 1) {
    lowest[i] = Math.min(pixels[4 * i]!, pixels[4 * i + 1]!, pixels[4 * i + 2]!);
  }
  const around = gaussian(lowest, size, PIERCED_CORE / pixelArcsec);
  const pierced = lowest.map((value, i) => {
    if (value < 30 && around[i]! > 50) return 1;
    // The compression has filled the smallest ones a little: they are left magenta.
    const magenta = Math.min(pixels[4 * i]!, pixels[4 * i + 2]!) - pixels[4 * i + 1]! > 50;
    return magenta && value < 0.65 * around[i]! && around[i]! > 200 ? 1 : 0;
  });
  const reach = (arcsec: number) => Math.max(1, Math.round(arcsec / pixelArcsec));
  const holes = pierced.includes(1)
    ? gaussian(dilate(pierced, size, reach(HOLE_RIM)), size, 0.6)
    : null;
  const rim = holes && dilate(lowest, size, reach(STAR));

  const colour = [0, 0, 0];
  for (let i = 0; i < lowest.length; i += 1) {
    const hole = holes ? Math.min(1, 1.4 * holes[i]!) : 0;
    let light = 0;
    for (let c = 0; c < 3; c += 1) {
      const value = pixels[4 * i + c]!;
      colour[c] = hole > 0 ? value + (Math.max(value, 0.95 * rim![i]!) - value) * hole : value;
      light += colour[c]! / 3;
    }
    const strongest = 0.6 * Math.max(...colour.map((value) => Math.abs(value - light)));
    const softened =
      strongest > 0 ? (0.6 * LOUDEST_TINT * Math.tanh(strongest / LOUDEST_TINT)) / strongest : 0;
    for (let c = 0; c < 3; c += 1) pixels[4 * i + c] = light + (colour[c]! - light) * softened;
  }
}
