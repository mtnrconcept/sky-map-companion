import type { Blend, Grid, Halo, Piece } from "./blend-file";
import { meshInFrame, spread, type TileMesh } from "./frame";

/** RGBA pixels of a tile. */
export type Pixels = Uint8ClampedArray<ArrayBuffer>;

/**
 * Pixels this close to an outline mix both sides, because the published images
 * were resampled: they take the value of a pixel further inside.
 */
const MIXED_PIXELS = 1.6;
/** Next to them, the pixels compared with those of the other side. */
const COMPARED_PIXELS = 3;
/** What remains of a step is spread over about this many pixels on each side. */
const HEALING_PIXELS = 26;
const HEALING_CELL = 8;
/** Beyond this, the two sides show different things, such as a star. */
const LARGEST_STEP = 70;
const CONTRAST_FLOOR = 60;
const LOWEST_GAIN = 0.55;
const HIGHEST_GAIN = 1.6;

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

/** Opacity of a group over a tile, or null where it does not show. */
export function alphaOver(
  { frame, alpha }: Halo,
  mesh: TileMesh,
  size: number,
): { x: Float32Array; y: Float32Array; alpha: Float32Array } | null {
  const nodes = meshInFrame(mesh, frame);
  if (!nodes) return null;
  const x = spread(nodes.x, size);
  const y = spread(nodes.y, size);
  const result = new Float32Array(size * size);
  let visible = false;
  for (let i = 0; i < result.length; i += 1) {
    if (Math.abs(x[i]!) > 1 || Math.abs(y[i]!) > 1) continue;
    const value = readGrid(alpha, (x[i]! + 1) / 2, (y[i]! + 1) / 2);
    if (value < 0.002) continue;
    result[i] = value;
    visible = true;
  }
  return visible ? { x, y, alpha: result } : null;
}

function isInside(shape: Float64Array, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = shape.length - 2; i < shape.length; j = i, i += 2) {
    const y1 = shape[i + 1]!;
    const y2 = shape[j + 1]!;
    if (y1 > y !== y2 > y && x < ((shape[j]! - shape[i]!) * (y - y1)) / (y2 - y1) + shape[i]!) {
      inside = !inside;
    }
  }
  return inside;
}

/** Pieces whose outlines are the most like the given ones. */
function closestPieces(pieces: readonly Piece[], members: ReadonlySet<number>): number[] {
  let fewest = Infinity;
  let closest: number[] = [0];
  pieces.forEach(({ shapes }, candidate) => {
    for (const list of shapes) {
      const shared = list.filter((number) => members.has(number)).length;
      const differences = list.length + members.size - 2 * shared;
      if (differences > fewest) continue;
      if (differences < fewest) closest = [];
      fewest = differences;
      closest.push(candidate);
    }
  });
  return closest;
}

interface Seams {
  /** Piece of every pixel. */
  piece: Uint16Array;
  /** Pixel whose colour is used: itself, or a neighbour further from the outline. */
  source: Uint32Array | null;
  /** Pairs of clean pixels facing each other across an outline. */
  pairs: readonly number[];
}

/** Which piece each pixel belongs to, and how to avoid the pixels of the outlines. */
function findSeams(
  { shapes, bands, pieces }: Blend,
  x: Float32Array,
  y: Float32Array,
  size: number,
): Seams {
  const count = size * size;
  const piece = new Uint16Array(count);
  if (pieces.length < 2 && shapes.length < 2) return { piece, source: null, pairs: [] };

  const middle = (size / 2) * size + size / 2;
  const [cx, cy] = [x[middle]!, y[middle]!];
  let radius = 0;
  for (const corner of [0, size - 1, count - size, count - 1]) {
    radius = Math.max(radius, Math.hypot(x[corner]! - cx, y[corner]! - cy));
  }
  // Pixel steps of the tile in the frame, almost constant over a tile.
  const [rowX, rowY] = [
    (x[middle + size * 8]! - x[middle]!) / 8,
    (y[middle + size * 8]! - y[middle]!) / 8,
  ];
  const [columnX, columnY] = [(x[middle + 8]! - x[middle]!) / 8, (y[middle + 8]! - y[middle]!) / 8];
  const area = rowX * columnY - rowY * columnX;
  const pixel = Math.sqrt(Math.abs(area));

  const always: number[] = [];
  const crossing: number[] = [];
  const codes = new Uint32Array(count);
  let nearest: Float32Array | null = null;
  let push: Float32Array | null = null;
  let facing: Uint8Array | null = null;

  shapes.forEach((shape, number) => {
    const band = (bands[number] ?? 0) + MIXED_PIXELS * pixel;
    const reached = band + COMPARED_PIXELS * pixel;
    /** Start, direction, unit normal and squared length of the edges near the tile. */
    const edges: Float64Array[] = [];
    for (let i = 0, j = shape.length - 2; i < shape.length; j = i, i += 2) {
      const [x1, y1] = [shape[j]!, shape[j + 1]!];
      const [dx, dy] = [shape[i]! - x1, shape[i + 1]! - y1];
      const length = dx * dx + dy * dy;
      const t =
        length > 0 ? Math.min(1, Math.max(0, ((cx - x1) * dx + (cy - y1) * dy) / length)) : 0;
      if (Math.hypot(cx - x1 - t * dx, cy - y1 - t * dy) < radius + reached) {
        const side = Math.sqrt(length) || 1;
        edges.push(Float64Array.of(x1, y1, dx, dy, -dy / side, dx / side, length || 1));
      }
    }
    if (edges.length === 0) {
      if (isInside(shape, cx, cy)) always.push(number);
      return;
    }
    const bit = crossing.length;
    crossing.push(number);
    if (bit > 31) return;
    nearest ??= new Float32Array(count).fill(Infinity);
    push ??= new Float32Array(2 * count);
    facing ??= new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      const px = x[i]!;
      const py = y[i]!;
      if (isInside(shape, px, py)) codes[i] = (codes[i]! | (1 << bit)) >>> 0;
      for (let e = 0; e < edges.length; e += 1) {
        const edge = edges[e]!;
        const fromX = px - edge[0]!;
        const fromY = py - edge[1]!;
        // Almost every pixel is far from the line itself.
        if (Math.abs(fromX * edge[4]! + fromY * edge[5]!) >= reached) continue;
        const along = (fromX * edge[2]! + fromY * edge[3]!) / edge[6]!;
        const t = along < 0 ? 0 : along > 1 ? 1 : along;
        const ox = fromX - t * edge[2]!;
        const oy = fromY - t * edge[3]!;
        const distance = Math.sqrt(ox * ox + oy * oy);
        if (distance >= reached || distance >= nearest[i]!) continue;
        nearest[i] = distance;
        // Mixed pixels move away from the outline; the next ones look across it.
        const mixed = distance < band;
        facing![i] = mixed ? 0 : 1;
        const reach = !mixed ? -2 : distance > 1e-12 ? (band - distance) / distance : 0;
        push[2 * i] = ox * reach;
        push[2 * i + 1] = oy * reach;
      }
    }
  });

  // Few combinations of outlines exist in a tile: look each one up only once.
  const choices = new Map<number, number[]>();
  for (let i = 0; i < count; i += 1) {
    const code = codes[i]!;
    let candidates = choices.get(code);
    if (!candidates) {
      const members = new Set(always);
      crossing.forEach((number, bit) => {
        if (bit <= 31 && (code >>> bit) & 1) members.add(number);
      });
      candidates = closestPieces(pieces, members);
      choices.set(code, candidates);
    }
    piece[i] = candidates[0]!;
    // Pieces inside the same outlines: the nearest box is the right one.
    if (candidates.length > 1) {
      let least = Infinity;
      for (const candidate of candidates) {
        const [left, bottom, right, top] = pieces[candidate]!.box;
        const distance = Math.max(left - x[i]!, x[i]! - right, bottom - y[i]!, y[i]! - top);
        if (distance < least) [least, piece[i]] = [distance, candidate];
      }
    }
  }

  if (!nearest || !push) return { piece, source: null, pairs: [] };
  const source = new Uint32Array(count);
  const pairs: number[] = [];
  for (let i = 0; i < count; i += 1) {
    source[i] = i;
    if ((nearest as Float32Array)[i] === Infinity) continue;
    const [ox, oy] = [(push as Float32Array)[2 * i]!, (push as Float32Array)[2 * i + 1]!];
    const row = Math.floor(i / size) + Math.round((ox * columnY - oy * columnX) / area);
    const column = (i % size) + Math.round((oy * rowX - ox * rowY) / area);
    if (row < 0 || column < 0 || row >= size || column >= size) continue;
    const from = row * size + column;
    if ((facing as Uint8Array | null)![i] === 1) {
      if (piece[from] !== piece[i]) pairs.push(i, from);
    }
    // Between two close outlines there may be no clean pixel to use.
    else if (piece[from] === piece[i]) source[i] = from;
  }
  return { piece, source, pairs };
}

function blurCells(cells: Float32Array, side: number): Float32Array {
  const sigma = HEALING_PIXELS / HEALING_CELL / 1.5;
  const radius = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const pass = (from: Float32Array, step: number, line: number) => {
    const to = new Float32Array(from.length);
    for (let a = 0; a < side; a += 1) {
      for (let b = 0; b < side; b += 1) {
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) {
          if (b + k >= 0 && b + k < side)
            sum += weights[k + radius]! * from[a * line + (b + k) * step]!;
        }
        to[a * line + b * step] = sum;
      }
    }
    return to;
  };
  return pass(pass(cells, 1, side), side, 1);
}

/**
 * The grids are too small to follow every detail along an outline. The step
 * that remains between both sides is measured on the pixels themselves, then
 * shared between the two sides and spread as a gradual slope.
 */
function healSteps(result: Pixels, size: number, { piece, pairs }: Seams, owned: Uint8Array): void {
  if (pairs.length === 0) return;
  const side = Math.ceil(size / HEALING_CELL);
  const cells = side * side;
  const cellOf = (i: number) =>
    Math.floor(Math.floor(i / size) / HEALING_CELL) * side + Math.floor((i % size) / HEALING_CELL);
  // Weight then red, green and blue steps, for each piece touching an outline.
  const steps = new Map<number, Float32Array[]>();
  for (let pair = 0; pair < pairs.length; pair += 2) {
    const [here, there] = [pairs[pair]!, pairs[pair + 1]!];
    if (!owned[here] || !owned[there]) continue;
    const differences = [0, 1, 2].map((c) => result[4 * there + c]! - result[4 * here + c]!);
    if (differences.some((value) => Math.abs(value) > LARGEST_STEP)) continue;
    let sums = steps.get(piece[here]!);
    if (!sums) {
      sums = [0, 1, 2, 3].map(() => new Float32Array(cells));
      steps.set(piece[here]!, sums);
    }
    const cell = cellOf(here);
    sums[0]![cell]! += 1;
    differences.forEach((value, c) => (sums[c + 1]![cell]! += value / 2));
  }
  if (steps.size === 0) return;
  // A straight outline fills this much of the blurred weights.
  const sigma = HEALING_PIXELS / HEALING_CELL / 1.5;
  const full = COMPARED_PIXELS * HEALING_CELL * sigma * Math.sqrt(2 * Math.PI);
  const seen = blurCells(new Float32Array(cells).fill(1), side);
  const whole = 2 * Math.PI * sigma * sigma;
  const corrections = new Map<number, Grid[]>();
  for (const [number, sums] of steps) {
    const [weight, ...colours] = sums.map((values) => blurCells(values, side));
    corrections.set(
      number,
      colours.map((values) => ({
        columns: side,
        rows: side,
        values: values.map((value, i) => value / Math.max(weight![i]!, (full * seen[i]!) / whole)),
      })),
    );
  }
  // Cells are read at their centres.
  const at = (pixel: number) => ((pixel + 0.5) / HEALING_CELL - 0.5) / (side - 1);
  for (let i = 0; i < piece.length; i += 1) {
    const grids = owned[i] ? corrections.get(piece[i]!) : undefined;
    if (!grids) continue;
    const [x, y] = [at(i % size), at(Math.floor(i / size))];
    for (let c = 0; c < 3; c += 1) result[4 * i + c]! += readGrid(grids[c]!, x, y);
  }
}

/**
 * Pixels without data, and those around them: the border of a picture is mixed
 * with black.
 */
function findMissing(pixels: Pixels, size: number): Uint8Array | null {
  const count = size * size;
  let missing: Uint8Array | null = null;
  for (let i = 0; i < count; i += 1) {
    if (pixels[4 * i + 3]! >= 128) continue;
    missing ??= new Uint8Array(count);
    const row = Math.floor(i / size);
    const column = i % size;
    for (let y = Math.max(0, row - 2); y <= Math.min(size - 1, row + 2); y += 1) {
      for (let x = Math.max(0, column - 2); x <= Math.min(size - 1, column + 2); x += 1) {
        missing[y * size + x] = 1;
      }
    }
  }
  return missing;
}

/** Corrected tile, or null when none of the groups shows in it. */
export function blendTile(
  pixels: Pixels,
  size: number,
  mesh: TileMesh,
  blends: readonly Blend[],
): Pixels | null {
  let result: Pixels | null = null;
  let missing: Uint8Array | null | undefined;
  for (const blend of blends) {
    const place = alphaOver(blend, mesh, size);
    if (!place || blend.pieces.length === 0) continue;
    result ??= new Uint8ClampedArray(size * size * 4);
    if (missing === undefined) missing = findMissing(pixels, size);
    const { x, y, alpha } = place;
    const seams = findSeams(blend, x, y, size);
    const { piece, source } = seams;
    const owned = new Uint8Array(size * size);
    for (let i = 0; i < alpha.length; i += 1) {
      const opacity = alpha[i]! * 255;
      if (opacity <= result[4 * i + 3]!) continue;
      owned[i] = 1;
      const {
        box: [left, bottom, right, top],
        grid: { columns, rows, values },
      } = blend.pieces[piece[i]!]!;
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
      const plane = columns * rows;
      const from = source ? source[i]! : i;
      const empty = missing !== null && missing[from] === 1;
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
        // A narrow gap in a picture is filled with the level of its sides.
        result[4 * i + channel] = empty
          ? after
          : after + gain * (pixels[4 * from + channel]! - level);
      }
      result[4 * i + 3] = opacity;
    }
    healSteps(result, size, seams, owned);
  }
  return result;
}
