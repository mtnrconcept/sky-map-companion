import { describe, expect, it } from "vitest";
import { dilate, enlarge, gaussian, median, opening } from "./filters";
import {
  alignmentOf,
  move,
  PLATE_MARGIN,
  PLATE_SIZE,
  preparePlate,
  sharpenTile,
  TILE_SIZE,
  type Planes,
} from "./recipe";

type Colour = readonly [number, number, number];

function paint(size: number, colour: (x: number, y: number) => Colour): Planes {
  const planes: Planes = [
    new Float32Array(size * size),
    new Float32Array(size * size),
    new Float32Array(size * size),
  ];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = colour(x, y);
      for (let c = 0; c < 3; c += 1) planes[c]![y * size + x] = Math.min(255, value[c]!);
    }
  }
  return planes;
}

const star = (x: number, y: number, column: number, row: number, width: number, light: number) =>
  light * Math.exp(-((x - column) ** 2 + (y - row) ** 2) / (2 * width ** 2));
// Reproducible grain, as real images have.
const grain = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 4;

// Whole images are computed, several times slower when coverage is measured.
const IMAGE_TESTS = { timeout: 30_000 };

// Comparing whole images with toEqual takes several seconds.
function largestDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let largest = 0;
  for (let i = 0; i < a.length; i += 1) largest = Math.max(largest, Math.abs(a[i]! - b[i]!));
  return largest;
}

describe("image filters", () => {
  const flat = new Float32Array(400).fill(7);

  it("leave a uniform sky unchanged, borders included", () => {
    for (const result of [
      gaussian(flat, 20, 1.5),
      dilate(flat, 20, 4),
      opening(flat, 20, 4),
      median(flat, 20, 2),
      enlarge(flat, 20, { row: 0, column: 0 }, 2, 20, true),
    ]) {
      expect(Math.max(...result)).toBeCloseTo(7, 4);
      expect(Math.min(...result)).toBeCloseTo(7, 4);
    }
  });

  it("remove what is narrower than the disc and keep the rest", () => {
    const image = new Float32Array(1600);
    image[10 * 40 + 10] = 100;
    for (let y = 20; y < 40; y += 1) for (let x = 20; x < 40; x += 1) image[y * 40 + x] = 50;
    const opened = opening(image, 40, 3);
    expect(opened[10 * 40 + 10]).toBe(0);
    expect(opened[30 * 40 + 30]).toBe(50);
  });

  it("dilate by a disc, not a square", () => {
    const image = new Float32Array(441);
    image[10 * 21 + 10] = 1;
    const grown = dilate(image, 21, 4);
    expect(grown[10 * 21 + 14]).toBe(1);
    expect(grown[10 * 21 + 15]).toBe(0);
    expect(grown[14 * 21 + 14]).toBe(0);
  });

  it("enlarge without moving the image", () => {
    const ramp = Float32Array.from({ length: 400 }, (_, i) => i % 20);
    const zoomed = enlarge(ramp, 20, { row: 5, column: 5 }, 2, 10, true);
    // The first output pixel is centred a quarter of a pixel into the source.
    expect(zoomed[0]).toBeCloseTo(4.75, 4);
    expect(zoomed[9]).toBeCloseTo(9.25, 4);
  });
});

describe("alignment", IMAGE_TESTS, () => {
  // Scattered stars, brighter and dimmer.
  const field = Array.from({ length: 60 }, (_, i) => ({
    x: 20 + ((i * 197) % 470),
    y: 20 + ((i * 331) % 470),
    light: 60 + ((i * 53) % 140),
  }));
  const sky = (dx: number, dy: number, width: number) =>
    paint(TILE_SIZE, (x, y) => {
      let light = 10 + grain(x, y);
      for (const { x: column, y: row, light: peak } of field) {
        if (Math.abs(x - column) < 12 && Math.abs(y - row) < 12) {
          light += star(x, y, column + dx, row + dy, width, peak);
        }
      }
      return [light, light, light];
    });

  it("measures and removes the offset of DSS2", () => {
    const reference = sky(0, 0, 0.8);
    const shifted = sky(1.3, -0.7, 1.4);
    const offset = alignmentOf(shifted, reference);
    expect(offset?.column).toBeCloseTo(1.3, 1);
    expect(offset?.row).toBeCloseTo(-0.7, 1);
    const left = alignmentOf(move(shifted, offset), reference);
    expect(Math.hypot(left!.row, left!.column)).toBeLessThan(0.05);
  });

  it("does not invent an offset without matching stars", () => {
    const empty = paint(TILE_SIZE, (x, y) => [10 + grain(x, y), 10, 10]);
    expect(alignmentOf(empty, sky(0, 0, 0.8))).toBeNull();
    expect(move(empty, null)).toBe(empty);
  });
});

describe("sharpened DSS2", IMAGE_TESTS, () => {
  const nebula: Colour = [150, 100, 55];
  // One star, blurred in DSS2 and fine in Pan-STARRS, in the first tile.
  const position = { x: 100, y: 60 };
  const dss2 = paint(PLATE_SIZE, (x, y) => {
    const light = star(x, y, position.x + PLATE_MARGIN, position.y + PLATE_MARGIN, 2.2, 70);
    return [nebula[0] + light, nebula[1] + light, nebula[2] + light];
  });
  const coarse = paint(PLATE_SIZE, (x, y) => {
    const light =
      star(x, y, position.x + PLATE_MARGIN, position.y + PLATE_MARGIN, 0.8, 150) + grain(x, y);
    // Pan-STARRS shows the same nebula in green.
    return [20 + light, 60 + light, 20 + light];
  });
  const fine = paint(TILE_SIZE, (x, y) => {
    const light = star(x, y, 2 * position.x + 0.5, 2 * position.y + 0.5, 1.5, 170) + grain(x, y);
    return [20 + light, 60 + light, 20 + light];
  });
  const tile = { levels: 1, row: 0, column: 0 };
  const plate = preparePlate(dss2, coarse);
  const sharp = sharpenTile(plate, fine, tile);
  const plain = sharpenTile({ original: dss2 }, null, tile);
  const pixel = (image: Uint8ClampedArray, x: number, y: number) => [
    ...image.subarray(4 * (y * TILE_SIZE + x), 4 * (y * TILE_SIZE + x) + 4),
  ];
  const profile = (image: Uint8ClampedArray) => {
    let weight = 0;
    let column = 0;
    let row = 0;
    let wide = 0;
    for (let y = 100; y < 141; y += 1) {
      for (let x = 180; x < 222; x += 1) {
        const light = Math.max(0, pixel(image, x, y)[0]! - nebula[0] - 6);
        weight += light;
        column += light * x;
        row += light * y;
        wide += light > 0 ? 1 : 0;
      }
    }
    return { x: column / weight, y: row / weight, area: wide };
  };

  it("makes the star finer without moving it", () => {
    const before = profile(plain);
    const after = profile(sharp);
    expect(after.area).toBeLessThan(0.55 * before.area);
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.5);
    expect(Math.abs(after.y - before.y)).toBeLessThan(0.5);
  });

  it("keeps the colours of the nebula, not those of Pan-STARRS", () => {
    for (const [x, y] of [
      [20, 20],
      [300, 400],
      [500, 500],
    ] as const) {
      const [red, green, blue, alpha] = pixel(sharp, x, y);
      expect(Math.abs(red! - nebula[0])).toBeLessThan(8);
      expect(Math.abs(green! - nebula[1])).toBeLessThan(8);
      expect(Math.abs(blue! - nebula[2])).toBeLessThan(8);
      expect(alpha).toBe(255);
    }
  });

  it("falls back to DSS2 alone", () => {
    expect(pixel(plain, 300, 400)).toEqual([...nebula, 255]);
    expect(largestDifference(sharpenTile(plate, null, tile), plain)).toBe(0);
  });

  it("shows DSS2 where Pan-STARRS has no data", () => {
    const empty = paint(PLATE_SIZE, () => [0, 0, 0]);
    const nothing = paint(TILE_SIZE, () => [0, 0, 0]);
    const result = sharpenTile(preparePlate(dss2, empty), nothing, tile);
    expect(largestDifference(result, plain)).toBeLessThanOrEqual(1);
  });

  it("fills the pierced core of bright stars", () => {
    const pierced = paint(TILE_SIZE, (x, y) => {
      const distance = Math.hypot(x - 200.5, y - 120.5);
      const light = distance < 2 ? 0 : star(x, y, 200.5, 120.5, 5, 235);
      return [light, light, light];
    });
    const whole = paint(PLATE_SIZE, (x, y) => {
      const light = star(x, y, position.x + PLATE_MARGIN, position.y + PLATE_MARGIN, 2.5, 235);
      return [light, light, light];
    });
    const dark = paint(PLATE_SIZE, () => [5, 5, 5]);
    const result = sharpenTile(preparePlate(dark, whole), pierced, tile);
    expect(pixel(result, 200, 120)[1]).toBeGreaterThan(150);
  });

  it("hides the holes and green patches of Pan-STARRS inside a burnt nebula", () => {
    const burnt = paint(PLATE_SIZE, () => [255, 240, 224]);
    const cloud = (size: number, zoom: number, margin: number) =>
      paint(size, (x, y) => {
        const from = (cx: number, cy: number) =>
          Math.hypot((x + 0.5) / zoom - cx - margin, (y + 0.5) / zoom - cy - margin);
        if (from(60, 60) < 5) return [0, 0, 0];
        // A bright star whose core is missing, as measured in the Trifid nebula.
        if (from(60, 160) < 3) return [15, 0, 42];
        const glow = star(from(60, 160), 0, 0, 0, 5, 150);
        return from(160, 160) < 12 ? [0, 255, 0] : [90 + glow, 90 + glow, 90 + glow];
      });
    const everywhere = new Float32Array(TILE_SIZE * TILE_SIZE).fill(1);
    const result = sharpenTile(
      preparePlate(burnt, cloud(PLATE_SIZE, 1, PLATE_MARGIN), true),
      cloud(TILE_SIZE, 2, 0),
      tile,
      everywhere,
    );
    const around = pixel(result, 450, 60);
    for (const [x, y] of [
      [120, 120],
      [129, 120],
      [131, 120],
      [320, 320],
      [343, 320],
      [345, 320],
    ] as const) {
      const here = pixel(result, x, y);
      for (let c = 0; c < 3; c += 1) expect(Math.abs(here[c]! - around[c]!)).toBeLessThan(6);
    }
    for (const x of [120, 124, 128]) {
      expect(pixel(result, x, 320)[1]).toBeGreaterThan(around[1]! + 10);
    }
  });
});
