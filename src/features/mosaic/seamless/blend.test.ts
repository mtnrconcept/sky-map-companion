import { describe, expect, it } from "vitest";
import type { Blend } from "./blend-file";
import { alphaOver, blendTile, type Pixels } from "./blend";
import { frameOf, meshInFrame, spread, tileMesh } from "./frame";

const SIZE = 128;
const ORDER = 11;
const TILE = 29584199;
const FRAME = frameOf(270.919, -24.373, 0.07);
const mesh = tileMesh(ORDER, TILE);

const plane = (columns: number, rows: number, value: (x: number, y: number) => number) =>
  Float32Array.from({ length: columns * rows }, (_, i) =>
    value((i % columns) / (columns - 1), Math.floor(i / columns) / (rows - 1)),
  );

/** Six constant planes: the correction, then the level of the picture. */
const piece = (shapes: number[], correction: number, level: number) => ({
  shapes: [shapes],
  box: [-1, -1, 1, 1] as const,
  grid: {
    columns: 2,
    rows: 2,
    values: Float32Array.from({ length: 24 }, (_, i) => (i < 12 ? correction : level)),
  },
});

const blendOf = (parts: Partial<Blend>): Blend => ({
  slot: "hubble",
  frame: FRAME,
  alpha: { columns: 2, rows: 2, values: plane(2, 2, () => 1) },
  shapes: [],
  bands: [],
  pieces: [piece([], 0, 100)],
  ...parts,
});

const picture = (value: (x: number, y: number) => number | null): Pixels => {
  const nodes = meshInFrame(mesh, FRAME)!;
  const [x, y] = [spread(nodes.x, SIZE), spread(nodes.y, SIZE)];
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < x.length; i += 1) {
    const light = value(x[i]!, y[i]!);
    if (light !== null) pixels.set([light, light, light, 255], 4 * i);
  }
  return pixels;
};

/** Position of the middle of the tile in the frame. */
const middle = (() => {
  const { x, y } = meshInFrame(mesh, FRAME)!;
  return { x: x[144]!, y: y[144]! };
})();

describe("position of the pixels", () => {
  it("agrees with astropy, which wrote the corrections", () => {
    const at = (order: number, index: number, frame: typeof FRAME, row: number, column: number) => {
      const nodes = meshInFrame(tileMesh(order, index), frame)!;
      const i = row * 512 + column;
      return [spread(nodes.x, 512)[i]!, spread(nodes.y, 512)[i]!];
    };
    const REFERENCE: [number, number, [number, number, number], number, number, number, number][] =
      [
        [11, 29584199, [270.919, -24.373, 0.07], 0, 0, 0.0501165, -0.0759754],
        [11, 29584199, [270.919, -24.373, 0.07], 100, 411, -0.1235703, 0.2159501],
        [11, 29584199, [270.919, -24.373, 0.07], 511, 511, 0.0501327, 0.5078355],
        [13, 542225961, [84.64, -69.105, 0.17], 37, 400, 0.1033353, 0.0395009],
      ];
    for (const [order, index, frame, row, column, x, y] of REFERENCE) {
      const [foundX, foundY] = at(order, index, frameOf(...frame), row, column);
      // A pixel is about 0.0008 of these frames.
      expect(foundX).toBeCloseTo(x, 5);
      expect(foundY).toBeCloseTo(y, 5);
    }
  });

  it("ignores tiles elsewhere in the sky", () => {
    expect(meshInFrame(mesh, frameOf(90, 24, 0.07))).toBeNull();
    expect(meshInFrame(mesh, frameOf(272, -24.373, 0.07))).toBeNull();
    expect(alphaOver(blendOf({ frame: frameOf(272, -24.373, 0.07) }), mesh, SIZE)).toBeNull();
  });
});

describe("blended tile", () => {
  it("shows no trace of an outline between two pictures", () => {
    // Two pictures of the same sky, one twice as bright, resampled at the border.
    const shape = Float64Array.from([
      ...[middle.x, middle.y - 3],
      ...[middle.x + 3, middle.y - 3],
      ...[middle.x + 3, middle.y + 3],
      ...[middle.x, middle.y + 3],
    ]);
    const pixels = picture((x) => (Math.abs(x - middle.x) < 0.004 ? 95 : x > middle.x ? 160 : 60));
    const blend = blendOf({
      shapes: [shape],
      bands: [0.004],
      pieces: [piece([], 40, 60), piece([0], -60, 160)],
    });
    const result = blendTile(pixels, SIZE, mesh, [blend])!;
    let [lowest, highest] = [255, 0];
    // The clean pixel may lie in the next tile along its border.
    for (let row = 8; row < SIZE - 8; row += 1) {
      for (let column = 8; column < SIZE - 8; column += 1) {
        const value = result[4 * (row * SIZE + column)]!;
        lowest = Math.min(lowest, value);
        highest = Math.max(highest, value);
      }
    }
    expect([lowest, highest]).toEqual([100, 100]);
  });

  it("spreads what remains of a step as a gradual slope", () => {
    const shape = Float64Array.from([
      ...[middle.x, middle.y - 3],
      ...[middle.x + 3, middle.y - 3],
      ...[middle.x + 3, middle.y + 3],
      ...[middle.x, middle.y + 3],
    ]);
    // The grids, too coarse here, leave a step of 24 between both pictures.
    const blend = blendOf({
      shapes: [shape],
      bands: [0],
      pieces: [piece([], 0, 100), piece([0], 0, 124)],
    });
    const pixels = picture((x) => (x > middle.x ? 124 : 100));
    const result = blendTile(pixels, SIZE, mesh, [blend])!;
    let steepest = 0;
    for (let row = 4; row < SIZE - 4; row += 1) {
      for (let column = 4; column < SIZE - 4; column += 1) {
        const i = row * SIZE + column;
        for (const next of [i + 1, i + SIZE]) {
          steepest = Math.max(steepest, Math.abs(result[4 * i]! - result[4 * next]!));
        }
      }
    }
    expect(steepest).toBeLessThanOrEqual(3);
    // Far from the outline, nothing changes.
    const values = [0, SIZE - 1, SIZE * (SIZE - 1), SIZE * SIZE - 1].map((i) => result[4 * i]!);
    expect(Math.min(...values)).toBe(100);
    expect(Math.max(...values)).toBe(124);
  });

  it("fades towards the background", () => {
    const blend = blendOf({ alpha: { columns: 2, rows: 2, values: plane(2, 2, (x) => x) } });
    const result = blendTile(
      picture(() => 100),
      SIZE,
      mesh,
      [blend],
    )!;
    const nodes = meshInFrame(mesh, FRAME)!;
    const x = spread(nodes.x, SIZE);
    for (const i of [0, 500, 9_000, SIZE * SIZE - 1]) {
      expect(result[4 * i + 3]!).toBeCloseTo(((x[i]! + 1) / 2) * 255, -0.5);
    }
  });

  it("fills a narrow gap with the level of its sides", () => {
    const result = blendTile(
      picture((x) => (Math.abs(x - middle.x) < 0.01 ? null : 100)),
      SIZE,
      mesh,
      [blendOf({ pieces: [piece([], 20, 100)] })],
    )!;
    for (let i = 0; i < SIZE * SIZE; i += 1) {
      expect(result[4 * i]).toBe(120);
      expect(result[4 * i + 3]).toBe(255);
    }
  });

  it("is absent where no picture shows", () => {
    const hidden = blendOf({ alpha: { columns: 2, rows: 2, values: plane(2, 2, () => 0) } });
    expect(
      blendTile(
        picture(() => 100),
        SIZE,
        mesh,
        [hidden],
      ),
    ).toBeNull();
    expect(
      blendTile(
        picture(() => 100),
        SIZE,
        mesh,
        [],
      ),
    ).toBeNull();
  });
});
