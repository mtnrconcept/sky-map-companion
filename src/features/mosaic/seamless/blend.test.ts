import { describe, expect, it } from "vitest";
import {
  alphaAt,
  alphaOver,
  emptyCanvas,
  layOver,
  strengthAt,
  toPixels,
  visibleOnly,
  widenGaps,
  type Pixels,
  type Place,
} from "./blend";
import type { Blend } from "./blend-file";
import { directionOf, frameOf, meshInFrame, spread, tileMesh } from "./frame";

const SIZE = 64;
const FRAME = frameOf(270.919, -24.373, 0.07);
const mesh = tileMesh(11, 29584199);

/** Six constant planes: the correction, then the level of the picture. */
const blendOf = (correction: number, level: number, opacity = 1): Blend => ({
  slot: "space",
  frame: FRAME,
  alpha: { columns: 2, rows: 2, values: new Float32Array(4).fill(opacity) },
  box: [-1, -1, 1, 1],
  grid: {
    columns: 2,
    rows: 2,
    values: Float32Array.from({ length: 24 }, (_, i) => (i < 12 ? correction : level)),
  },
  picture: null,
});

const uniform = (light: number, opacity = 255): Pixels => {
  const pixels = new Uint8ClampedArray(4 * SIZE * SIZE).fill(light);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = opacity;
  return pixels;
};

const draw = (...layers: [Blend, Pixels][]) => {
  const canvas = emptyCanvas(SIZE);
  for (const [blend, pixels] of layers) {
    layOver(canvas, pixels, blend, alphaOver(blend, mesh, SIZE)!);
  }
  return toPixels(canvas);
};

describe("position of the pixels", () => {
  it("agrees with astropy, which wrote the corrections", () => {
    const REFERENCE: [number, number, [number, number, number], number, number, number, number][] =
      [
        [11, 29584199, [270.919, -24.373, 0.07], 0, 0, 0.0501165, -0.0759754],
        [11, 29584199, [270.919, -24.373, 0.07], 100, 411, -0.1235703, 0.2159501],
        [11, 29584199, [270.919, -24.373, 0.07], 511, 511, 0.0501327, 0.5078355],
        [13, 542225961, [84.64, -69.105, 0.17], 37, 400, 0.1033353, 0.0395009],
      ];
    for (const [order, index, frame, row, column, x, y] of REFERENCE) {
      const nodes = meshInFrame(tileMesh(order, index), frameOf(...frame))!;
      const i = row * 512 + column;
      // A pixel is about 0.0008 of these frames.
      expect(spread(nodes.x, 512)[i]!).toBeCloseTo(x, 5);
      expect(spread(nodes.y, 512)[i]!).toBeCloseTo(y, 5);
    }
  });

  it("ignores tiles elsewhere in the sky", () => {
    expect(meshInFrame(mesh, frameOf(90, 24, 0.07))).toBeNull();
    const elsewhere = { ...blendOf(0, 100), frame: frameOf(272, -24.373, 0.07) };
    expect(alphaOver(elsewhere, mesh, SIZE)).toBeNull();
    expect(alphaAt(blendOf(0, 100), directionOf(270.919, -24.373))).toBe(1);
    expect(alphaAt(blendOf(0, 100), directionOf(272, -24.373))).toBe(0);
  });
});

describe("superposed pictures", () => {
  it("brings two pictures with different colours to the same level", () => {
    const [dark, bright] = [blendOf(40, 60), blendOf(-60, 160)];
    expect(draw([dark, uniform(60)])[0]).toBe(100);
    expect(draw([bright, uniform(160)])[0]).toBe(100);
  });

  it("mixes a picture with the one underneath according to its opacity", () => {
    const [red, , , alpha] = draw(
      [blendOf(0, 50), uniform(50)],
      [blendOf(0, 150, 0.25), uniform(150)],
    );
    expect(red).toBe(75);
    expect(alpha).toBe(255);
  });

  it("keeps the colour of a half transparent picture", () => {
    const [red, , , alpha] = draw([blendOf(0, 80, 0.5), uniform(80)]);
    expect(red).toBe(80);
    expect(alpha).toBeCloseTo(127.5, -0.5);
  });

  it("gives PHAT more contrast without changing its level", () => {
    const pixels = uniform(100);
    pixels[0] = 110;
    const contrast = (slot: Blend["slot"]) => {
      const [star, , , , sky] = draw([{ ...blendOf(0, 100), slot }, pixels]);
      expect(sky).toBe(100);
      return star! - sky!;
    };
    expect(contrast("space")).toBe(10);
    expect(contrast("phat")).toBe(22);
  });

  it("only lays PHAT over the mosaic of Andromeda from close up", () => {
    expect(strengthAt("phat", 0.4)).toBe(0);
    expect(strengthAt("phat", 0.1)).toBeGreaterThan(0.3);
    expect(strengthAt("phat", 0.1)).toBeLessThan(0.8);
    expect(strengthAt("phat", 0.05)).toBe(1);
    expect(strengthAt("panorama", 0.4)).toBe(1);
    expect(alphaOver(blendOf(0, 100), mesh, SIZE, 0)).toBeNull();
    expect(alphaOver(blendOf(0, 100), mesh, SIZE, 0.5)!.alpha[0]).toBeCloseTo(0.5, 5);
  });

  it("fills a narrow gap with the level of its surroundings", () => {
    const [red, , , alpha] = draw([blendOf(20, 100), uniform(0, 0)]);
    expect(red).toBe(120);
    expect(alpha).toBe(255);
  });

  it("does not download what is entirely hidden", () => {
    const layer = (name: string, opacity: number) => ({
      name,
      place: { alpha: new Float32Array(9).fill(opacity) } as unknown as Place,
    });
    const names = (...layers: ReturnType<typeof layer>[]) =>
      visibleOnly(layers).map(({ name }) => name);
    expect(names(layer("a", 1), layer("b", 1), layer("c", 0.4))).toEqual(["b", "c"]);
    expect(names(layer("a", 1), layer("b", 0.9))).toEqual(["a", "b"]);
    expect(names(layer("a", 1), layer("b", 0))).toEqual(["a"]);
    expect(names()).toEqual([]);
  });

  it("removes the pixels mixed with black around a gap", () => {
    const pixels = uniform(100);
    const gap = 30 * SIZE + 30;
    pixels[4 * gap + 3] = 0;
    widenGaps(pixels, SIZE);
    const transparent = Array.from({ length: SIZE * SIZE }, (_, i) => pixels[4 * i + 3]).filter(
      (value) => value === 0,
    );
    expect(transparent).toHaveLength(25);
  });
});
