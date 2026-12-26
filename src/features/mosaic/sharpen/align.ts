import { gaussian } from "./filters";

/**
 * DSS2 plates are misplaced by 0.6 arcsec on average, sometimes by more than
 * one. The stars of Pan-STARRS are at their true place, so the offset between
 * both star fields is what has to be corrected in DSS2.
 */
const SEARCH_RADIUS = 4;
const AGREEMENT_RADIUS = 0.5;
const MIN_STARS = 8;
const MAX_STARS = 400;

export interface Offset {
  row: number;
  column: number;
}

interface Star extends Offset {
  peak: number;
}

function findStars(light: Float32Array, size: number, blur: number): Star[] {
  const sky = gaussian(light, size, 5);
  const image = gaussian(light, size, blur);
  const sample: number[] = [];
  for (let i = 0; i < image.length; i += 1) {
    image[i] = image[i]! - sky[i]!;
    if (i % 37 === 0) sample.push(Math.abs(image[i]!));
  }
  sample.sort((a, b) => a - b);
  const threshold = Math.max(12, 8 * sample[sample.length >> 1]!);
  const stars: Star[] = [];
  const reach = 4;
  for (let row = reach; row < size - reach; row += 1) {
    for (let column = reach; column < size - reach; column += 1) {
      const peak = image[row * size + column]!;
      if (peak < threshold) continue;
      let highest = true;
      let weight = 0;
      let rows = 0;
      let columns = 0;
      for (let dy = -reach; dy <= reach && highest; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const value = image[(row + dy) * size + column + dx]!;
          // On a flat, saturated top only its first pixel is kept.
          if (value > peak || (value === peak && (dy < 0 || (dy === 0 && dx < 0)))) {
            highest = false;
            break;
          }
          if (value > 0) {
            weight += value;
            rows += value * dy;
            columns += value * dx;
          }
        }
      }
      if (highest)
        stars.push({ row: row + rows / weight, column: column + columns / weight, peak });
    }
  }
  return stars.sort((a, b) => b.peak - a.peak).slice(0, MAX_STARS);
}

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;

/**
 * Where the stars of the first image are, relative to the second, in pixels.
 * Null when the two star fields do not clearly agree.
 */
export function measureOffset(
  dss2: Float32Array,
  panStarrs: Float32Array,
  size: number,
): Offset | null {
  const references = findStars(panStarrs, size, 0.8);
  const pairs: Offset[] = [];
  for (const star of findStars(dss2, size, 1.2)) {
    for (const reference of references) {
      const row = star.row - reference.row;
      const column = star.column - reference.column;
      if (row * row + column * column <= SEARCH_RADIUS ** 2) pairs.push({ row, column });
    }
  }
  // Wrong pairs are scattered; the true offset is shared by many stars.
  let best: Offset[] = [];
  for (const centre of pairs) {
    const agreeing = pairs.filter(
      ({ row, column }) =>
        (row - centre.row) ** 2 + (column - centre.column) ** 2 <= AGREEMENT_RADIUS ** 2,
    );
    if (agreeing.length > best.length) best = agreeing;
  }
  const byChance = pairs.length * (AGREEMENT_RADIUS / SEARCH_RADIUS) ** 2;
  if (best.length < Math.max(MIN_STARS, 4 * byChance)) return null;
  return {
    row: middle(best.map(({ row }) => row)),
    column: middle(best.map(({ column }) => column)),
  };
}
