import type { Picture } from "./blend-file";
import type { Pixels, Place } from "./blend";
import { MESH, spread, type MeshInFrame } from "./frame";

/** Side of the tiles of the published pictures. */
export const PHOTO_TILE = 256;

/**
 * Zoomify layout, used by all these agencies: each level is half the size of
 * the next, and files are grouped by 256.
 */
export function levelsOf({ size, halving }: Pick<Picture, "size" | "halving">): [number, number][] {
  const half = (side: number) =>
    Math.max(1, halving === "cut" ? Math.floor(side / 2) : Math.ceil(side / 2));
  const levels: [number, number][] = [[size[0], size[1]]];
  while (Math.max(...levels[0]!) > PHOTO_TILE) {
    const [w, h] = levels[0]!;
    levels.unshift([half(w), half(h)]);
  }
  return levels;
}

export function photoTilePath(
  picture: Pick<Picture, "size" | "halving">,
  level: number,
  column: number,
  row: number,
): string {
  const levels = levelsOf(picture);
  const across = Math.ceil(levels[level]![0] / PHOTO_TILE);
  let before = row * across + column;
  for (const [w, h] of levels.slice(0, level)) {
    before += Math.ceil(w / PHOTO_TILE) * Math.ceil(h / PHOTO_TILE);
  }
  return `TileGroup${Math.floor(before / 256)}/${level}-${column}-${row}.jpg`;
}

/** Terms in the order 1, x, y, x2, xy, y2, x3, x2y… */
export function polynomial(terms: readonly number[], x: number, y: number): number {
  let value = 0;
  let at = 0;
  for (let total = 0; at < terms.length; total += 1) {
    for (let power = 0; power <= total; power += 1) {
      value += terms[at]! * x ** (total - power) * y ** power;
      at += 1;
    }
  }
  return value;
}

export interface PhotoPlan {
  level: number;
  /** Size of the level, in pixels. */
  width: number;
  height: number;
  /** Place of every pixel of the sky tile, in pixels of the level. */
  across: Float32Array;
  down: Float32Array;
  /** Published tiles to download: first ones, then how many. */
  column: number;
  row: number;
  columns: number;
  rows: number;
  /** Pixels of the level under one pixel of the sky tile. */
  reduction: number;
}

/** Which published tiles are needed to draw a picture over a tile of the sky. */
export function planPhoto(
  picture: Picture,
  nodes: MeshInFrame,
  place: Place,
  size: number,
  pixelArcsec: number,
): PhotoPlan | null {
  const levels = levelsOf(picture);
  // The coarsest level that is still as fine as the sky tile.
  const halvings = Math.max(0, Math.floor(Math.log2(pixelArcsec / picture.scale) + 0.15));
  const level = Math.max(0, levels.length - 1 - halvings);
  const [width, height] = levels[level]!;
  // Size of the whole picture at this level, not always a whole number of pixels.
  const reduced = 2 ** (levels.length - 1 - level);
  const [fullWidth, fullHeight] =
    picture.halving === "stretched"
      ? [width, height]
      : [picture.size[0] / reduced, picture.size[1] / reduced];
  const across = new Float64Array(nodes.x.length);
  const down = new Float64Array(nodes.x.length);
  for (let i = 0; i < across.length; i += 1) {
    across[i] = polynomial(picture.across, nodes.x[i]!, nodes.y[i]!) * fullWidth;
    down[i] = polynomial(picture.down, nodes.x[i]!, nodes.y[i]!) * fullHeight;
  }
  const x = spread(across, size);
  const y = spread(down, size);
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < x.length; i += 1) {
    if (place.alpha[i] === 0) continue;
    if (x[i]! < left) left = x[i]!;
    if (x[i]! > right) right = x[i]!;
    if (y[i]! < top) top = y[i]!;
    if (y[i]! > bottom) bottom = y[i]!;
  }
  const first = (value: number) => Math.max(0, Math.floor((value - 1.5) / PHOTO_TILE));
  const last = (value: number, length: number) =>
    Math.min(Math.ceil(length / PHOTO_TILE) - 1, Math.floor((value + 1.5) / PHOTO_TILE));
  const [column, row] = [first(left), first(top)];
  const columns = last(right, width) - column + 1;
  const rows = last(bottom, height) - row + 1;
  if (!(columns > 0) || !(rows > 0)) return null;
  const middle = (MESH / 2) * (MESH + 2);
  const reduction = Math.hypot(
    across[middle + 1]! - across[middle]!,
    down[middle + 1]! - down[middle]!,
  );
  return {
    level,
    width,
    height,
    across: x,
    down: y,
    column,
    row,
    columns,
    rows,
    reduction: (reduction * MESH) / size,
  };
}

/**
 * Draws a picture at its exact place over a tile of the sky.
 * @param source RGBA pixels of the downloaded tiles, put side by side.
 */
export function drawPhoto(plan: PhotoPlan, source: Pixels, place: Place): Pixels {
  const { across, down } = plan;
  const stride = plan.columns * PHOTO_TILE;
  const [originX, originY] = [plan.column * PHOTO_TILE, plan.row * PHOTO_TILE];
  const result = new Uint8ClampedArray(4 * across.length);
  const [lastX, lastY] = [plan.width - 1, plan.height - 1];
  // Averaging four points avoids sparkling stars when the picture is reduced.
  const step = plan.reduction > 1.2 ? plan.reduction / 4 : 0;
  const offsets = step === 0 ? [0, 0] : [-step, -step, step, -step, -step, step, step, step];
  const share = 2 / offsets.length;
  for (let i = 0; i < across.length; i += 1) {
    if (place.alpha[i] === 0) continue;
    const [cx, cy] = [across[i]!, down[i]!];
    if (cx < 0 || cy < 0 || cx > plan.width || cy > plan.height) continue;
    let red = 0;
    let green = 0;
    let blue = 0;
    let seen = 0;
    for (let o = 0; o < offsets.length; o += 2) {
      const x = Math.min(lastX, Math.max(0, cx + offsets[o]! - 0.5));
      const y = Math.min(lastY, Math.max(0, cy + offsets[o + 1]! - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const a = 4 * ((y0 - originY) * stride + x0 - originX);
      const b = x0 < lastX ? a + 4 : a;
      const c = y0 < lastY ? a + 4 * stride : a;
      const d = c + b - a;
      const wa = (1 - fx) * (1 - fy);
      const wb = fx * (1 - fy);
      const wc = (1 - fx) * fy;
      const wd = fx * fy;
      red += source[a]! * wa + source[b]! * wb + source[c]! * wc + source[d]! * wd;
      green +=
        source[a + 1]! * wa + source[b + 1]! * wb + source[c + 1]! * wc + source[d + 1]! * wd;
      blue += source[a + 2]! * wa + source[b + 2]! * wb + source[c + 2]! * wc + source[d + 2]! * wd;
      seen += source[a + 3]!;
    }
    if (seen * share < 128) continue;
    const at = 4 * i;
    result[at] = red * share;
    result[at + 1] = green * share;
    result[at + 2] = blue * share;
    result[at + 3] = 255;
  }
  return result;
}
