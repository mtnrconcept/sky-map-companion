import type { Blend, Grid, Halo } from "./blend-file";
import { meshInFrame, placeInFrame, spread, type TileMesh, type Vector } from "./frame";

/** RGBA pixels of a tile. */
export type Pixels = Uint8ClampedArray<ArrayBuffer>;

const CONTRAST_FLOOR = 60;
const LOWEST_GAIN = 0.55;
const HIGHEST_GAIN = 1.6;
const FAINTEST = 0.002;
/**
 * More contrast for the faint stars of PHAT, almost grey in its own tiles.
 * The same as BOLDNESS in scripts/deep-sky/seamless_catalog.py.
 */
const BOLDNESS: ReadonlyMap<string, number> = new Map([["phat", 2.2]]);
/**
 * Pixels, in arcseconds, between which a survey comes over the one it sharpens.
 * From further away, the mosaic of Andromeda under PHAT is more beautiful.
 */
const COMES_LATE: ReadonlyMap<string, { from: number; to: number }> = new Map([
  ["phat", { from: 0.2, to: 0.06 }],
]);

/** Opacity of a collection in the tiles of this pixel size. */
export function strengthAt(slot: string, pixelArcsec: number): number {
  const range = COMES_LATE.get(slot);
  if (!range) return 1;
  const progress = Math.log(range.from / pixelArcsec) / Math.log(range.from / range.to);
  return Math.min(1, Math.max(0, progress));
}

/** Bilinear value of one plane of a grid, at a position from 0 to 1. */
function readGrid({ columns, rows, values }: Grid, x: number, y: number): number {
  const column = Math.min(1, Math.max(0, x)) * (columns - 1);
  const row = Math.min(1, Math.max(0, y)) * (rows - 1);
  const left = Math.min(columns - 2, Math.floor(column));
  const low = Math.min(rows - 2, Math.floor(row));
  const fx = column - left;
  const fy = row - low;
  const at = low * columns + left;
  return (
    (values[at]! * (1 - fx) + values[at + 1]! * fx) * (1 - fy) +
    (values[at + columns]! * (1 - fx) + values[at + columns + 1]! * fx) * fy
  );
}

/** Opacity at one point of the sky. */
export function alphaAt({ frame, alpha }: Halo, direction: Vector): number {
  const place = placeInFrame(direction, frame);
  if (!place || Math.abs(place[0]) > 1 || Math.abs(place[1]) > 1) return 0;
  return readGrid(alpha, (place[0] + 1) / 2, (place[1] + 1) / 2);
}

/** Pixels of a tile inside a frame, and how opaque they are. */
export interface Place {
  x: Float32Array;
  y: Float32Array;
  alpha: Float32Array;
}

/** Null where nothing shows. */
export function alphaOver(
  { frame, alpha }: Halo,
  mesh: TileMesh,
  size: number,
  strength = 1,
): Place | null {
  if (strength === 0) return null;
  const nodes = meshInFrame(mesh, frame);
  if (!nodes) return null;
  const x = spread(nodes.x, size);
  const y = spread(nodes.y, size);
  const result = new Float32Array(size * size);
  let visible = false;
  for (let i = 0; i < result.length; i += 1) {
    if (Math.abs(x[i]!) > 1 || Math.abs(y[i]!) > 1) continue;
    const value = strength * readGrid(alpha, (x[i]! + 1) / 2, (y[i]! + 1) / 2);
    if (value < FAINTEST) continue;
    result[i] = value;
    visible = true;
  }
  return visible ? { x, y, alpha: result } : null;
}

/** Colours under construction, from the bottom to the top. */
export interface Canvas {
  size: number;
  /** Red, green and blue already multiplied by the opacity. */
  light: Float32Array;
  opacity: Float32Array;
}

export function emptyCanvas(size: number): Canvas {
  return { size, light: new Float32Array(3 * size * size), opacity: new Float32Array(size * size) };
}

/**
 * Lays corrected pixels over the canvas. Pixels without data, in the narrow
 * gaps of a picture, take the level of their surroundings.
 */
export function layOver(canvas: Canvas, pixels: Pixels, blend: Blend, place: Place): void {
  const { light, opacity } = canvas;
  const { x, y, alpha } = place;
  const [left, bottom, right, top] = blend.box;
  const { columns, rows, values } = blend.grid;
  const plane = columns * rows;
  const boldness = BOLDNESS.get(blend.slot) ?? 1;
  for (let i = 0; i < alpha.length; i += 1) {
    const share = alpha[i]!;
    if (share === 0) continue;
    const column = Math.min(1, Math.max(0, (x[i]! - left) / (right - left))) * (columns - 1);
    const row = Math.min(1, Math.max(0, (y[i]! - bottom) / (top - bottom))) * (rows - 1);
    const west = Math.min(columns - 2, Math.floor(column));
    const south = Math.min(rows - 2, Math.floor(row));
    const fx = column - west;
    const fy = row - south;
    const a = (1 - fx) * (1 - fy);
    const b = fx * (1 - fy);
    const c = (1 - fx) * fy;
    const d = fx * fy;
    const empty = pixels[4 * i + 3]! < 128;
    for (let channel = 0; channel < 3; channel += 1) {
      const at = channel * plane + south * columns + west;
      const correction =
        values[at]! * a +
        values[at + 1]! * b +
        values[at + columns]! * c +
        values[at + columns + 1]! * d;
      const next = at + 3 * plane;
      const level =
        values[next]! * a +
        values[next + 1]! * b +
        values[next + columns]! * c +
        values[next + columns + 1]! * d;
      const after = level + correction;
      const gain = Math.min(
        HIGHEST_GAIN,
        Math.max(LOWEST_GAIN, (Math.max(0, after) + CONTRAST_FLOOR) / (level + CONTRAST_FLOOR)),
      );
      const shown = empty ? after : after + boldness * gain * (pixels[4 * i + channel]! - level);
      const cell = 3 * i + channel;
      light[cell] = light[cell]! * (1 - share) + Math.min(255, Math.max(0, shown)) * share;
    }
    opacity[i] = opacity[i]! * (1 - share) + share;
  }
}

/** Final pixels of a canvas. */
export function toPixels({ light, opacity }: Canvas): Pixels {
  const pixels = new Uint8ClampedArray(4 * opacity.length);
  for (let i = 0; i < opacity.length; i += 1) {
    const share = opacity[i]!;
    if (share === 0) continue;
    for (let c = 0; c < 3; c += 1) pixels[4 * i + c] = light[3 * i + c]! / share;
    pixels[4 * i + 3] = share * 255;
  }
  return pixels;
}

/**
 * What must be drawn, from the bottom to the top: nothing is downloaded for a
 * picture entirely hidden by the ones above it.
 */
export function visibleOnly<T extends { place: Place }>(layers: readonly T[]): T[] {
  const kept: T[] = [];
  let open: Uint8Array | null = null;
  for (const layer of [...layers].reverse()) {
    const { alpha } = layer.place;
    open ??= new Uint8Array(alpha.length).fill(1);
    let seen = false;
    for (let i = 0; i < alpha.length; i += 1) {
      if (!open[i] || alpha[i] === 0) continue;
      seen = true;
      if (alpha[i]! > 0.995) open[i] = 0;
    }
    if (seen) kept.push(layer);
  }
  return kept.reverse();
}

/**
 * Pixels without data, and those around them, which the publisher mixed with
 * black: all of them become transparent.
 */
export function widenGaps(pixels: Pixels, size: number): void {
  const gaps: number[] = [];
  for (let i = 0; i < size * size; i += 1) if (pixels[4 * i + 3]! < 128) gaps.push(i);
  for (const gap of gaps) {
    const row = Math.floor(gap / size);
    const column = gap % size;
    for (let y = Math.max(0, row - 2); y <= Math.min(size - 1, row + 2); y += 1) {
      for (let x = Math.max(0, column - 2); x <= Math.min(size - 1, column + 2); x += 1) {
        pixels[4 * (y * size + x) + 3] = 0;
      }
    }
  }
}
