import { describe, expect, it } from "vitest";
import type { Pixels } from "./blend";
import { cleanPatch } from "./patch";

const SIZE = 48;
const PIXEL = 0.4;

function draw(colourAt: (x: number, y: number) => readonly [number, number, number]): Pixels {
  const pixels = new Uint8ClampedArray(4 * SIZE * SIZE).fill(255);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) pixels.set(colourAt(x, y), 4 * (y * SIZE + x));
  }
  return pixels;
}
const at = (pixels: Pixels, x: number, y: number) => [
  ...pixels.subarray(4 * (y * SIZE + x), 4 * (y * SIZE + x) + 3),
];

describe("survey laid under a picture", () => {
  it("fills the pierced core of a bright star", () => {
    const distance = (x: number, y: number) => Math.hypot(x - 24, y - 24);
    const pixels = draw((x, y) => {
      if (distance(x, y) < 2) return [0, 0, 90];
      return distance(x, y) < 7 ? [240, 235, 230] : [20, 20, 20];
    });
    cleanPatch(pixels, SIZE, PIXEL);
    expect(Math.min(...at(pixels, 24, 24))).toBeGreaterThan(190);
    expect(at(pixels, 4, 4)).toEqual([20, 20, 20]);
  });

  it("fills a small core that the compression has blurred, but not a red star", () => {
    const pixels = draw((x, y) => {
      if (Math.hypot(x - 14, y - 14) < 1.2) return [200, 80, 200];
      return Math.hypot(x - 34, y - 34) < 1.2 ? [250, 170, 140] : [235, 230, 225];
    });
    cleanPatch(pixels, SIZE, PIXEL);
    expect(Math.min(...at(pixels, 14, 14))).toBeGreaterThan(200);
    expect(Math.min(...at(pixels, 34, 34))).toBeLessThan(180);
  });

  it("keeps the dark sky between the stars of a cluster", () => {
    const pixels = draw((x, y) => (x % 8 < 3 && y % 8 < 3 ? [210, 210, 210] : [35, 35, 35]));
    cleanPatch(pixels, SIZE, PIXEL);
    expect(at(pixels, 21, 21)).toEqual([35, 35, 35]);
  });

  it("softens loud colours, without changing the light", () => {
    const pixels = draw((x) => (x < 24 ? [60, 180, 60] : [110, 100, 90]));
    cleanPatch(pixels, SIZE, PIXEL);
    const [red, green, blue] = at(pixels, 10, 10) as [number, number, number];
    expect((red + green + blue) / 3).toBeCloseTo(100, 0);
    expect(green - red).toBeLessThan(45);
    expect(green).toBeGreaterThan(red);
    // Soft colours are only a little softer.
    expect(at(pixels, 40, 10)).toEqual([106, 100, 94]);
  });
});
