import { describe, expect, it } from "vitest";
import type { Pixels, Place } from "./blend";
import type { Halving, Picture } from "./blend-file";
import { directionOf, frameOf, meshInFrame, placeInFrame, tileMesh } from "./frame";
import { drawPhoto, levelsOf, PHOTO_TILE, photoTilePath, planPhoto, polynomial } from "./photo";

const SIZE = 64;
/** Hubble's Pillars of Creation, as placed by scripts/deep-sky/picture_catalog.py. */
const FRAME = frameOf(274.71964551316324, -13.83943061862322, 0.05616843971776365);
const PILLARS: Picture = {
  site: "esahubble",
  id: "heic1501a",
  title: "Pillars",
  credit: "",
  scale: 0.04,
  size: [6780, 7071],
  halving: "cut",
  across: [0.49311713, -0.61090155, -0.42761754],
  down: [0.48571572, 0.41002307, -0.5857553],
};

const everywhere: Place = {
  x: new Float32Array(SIZE * SIZE),
  y: new Float32Array(SIZE * SIZE),
  alpha: new Float32Array(SIZE * SIZE).fill(1),
};

describe("published tiles of a picture", () => {
  it("follows the layout used by the agencies", () => {
    expect(levelsOf(PILLARS)).toEqual([
      [211, 220],
      [423, 441],
      [847, 883],
      [1695, 1767],
      [3390, 3535],
      [6780, 7071],
    ]);
    expect(photoTilePath(PILLARS, 5, 0, 0)).toBe("TileGroup1/5-0-0.jpg");
    expect(photoTilePath(PILLARS, 5, 26, 27)).toBe("TileGroup3/5-26-27.jpg");
    expect(photoTilePath(PILLARS, 3, 2, 1)).toBe("TileGroup0/3-2-1.jpg");
    expect(photoTilePath({ size: [16373, 12412], halving: "stretched" }, 6, 63, 48)).toBe(
      "TileGroup16/6-63-48.jpg",
    );
  });

  it("asks only for the tiles under the visible part, as fine as the screen", () => {
    // Order 11 holds pixels of 0.2 arcsec, five times those of this picture.
    const mesh = tileMesh(11, 26_290_000);
    const nodes = meshInFrame(mesh, frameOf(...centreOf(26_290_000), 0.05))!;
    const plan = planPhoto(PILLARS, nodes, everywhere, SIZE, 0.2)!;
    expect(plan.level).toBe(3);
    expect(plan.column).toBeGreaterThanOrEqual(0);
    expect(plan.column + plan.columns).toBeLessThanOrEqual(7);
    expect(plan.row + plan.rows).toBeLessThanOrEqual(7);
    const nothing = { ...everywhere, alpha: new Float32Array(SIZE * SIZE) };
    expect(planPhoto(PILLARS, nodes, nothing, SIZE, 0.2)).toBeNull();
  });

  it("knows where the middle of a picture went when its odd size was halved", () => {
    const nodes = meshInFrame(tileMesh(11, 26_290_000), frameOf(...centreOf(26_290_000), 0.05))!;
    const middle = (halving: Halving) => {
      const picture = { ...PILLARS, size: [2839, 2389], across: [0.5], down: [0.5] } as const;
      const plan = planPhoto({ ...picture, halving }, nodes, everywhere, SIZE, 0.2)!;
      return [plan.width, plan.height, plan.across[0], plan.down[0]];
    };
    expect(middle("cut")).toEqual([709, 597, 2839 / 8, 2389 / 8]);
    expect(middle("padded")).toEqual([710, 598, 2839 / 8, 2389 / 8]);
    expect(middle("stretched")).toEqual([710, 598, 355, 299]);
  });
});

function centreOf(index: number): [number, number] {
  const [x, y, z] = tileMesh(11, index).nodes[144]!;
  return [((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, (Math.asin(z) * 180) / Math.PI];
}

describe("picture drawn on the sky", () => {
  it("puts a star where the astrometric tool measured it", () => {
    const [x, y] = placeInFrame(directionOf(274.71, -13.83), FRAME)!;
    const { across, down } = PILLARS;
    expect(across[0]! + across[1]! * x + across[2]! * y).toBeCloseTo(0.52318766, 6);
    expect(down[0]! + down[1]! * x + down[2]! * y).toBeCloseTo(0.31900017, 6);
  });

  it("follows the distortion of wide mosaics", () => {
    const [x, y] = [0.5, -0.25];
    expect(polynomial([1, 2, 3], x, y)).toBeCloseTo(1 + 2 * x + 3 * y, 12);
    const cubic = [0, 0, 0, 1, 10, 100, 1_000, 10_000, 100_000, 1_000_000];
    expect(polynomial(cubic, x, y)).toBeCloseTo(
      x * x +
        10 * x * y +
        100 * y * y +
        1_000 * x ** 3 +
        10_000 * x * x * y +
        100_000 * x * y * y +
        1_000_000 * y ** 3,
      6,
    );
  });

  it("draws the right pixel at the right place", () => {
    // One published tile whose red grows to the right and green downwards.
    const source = new Uint8ClampedArray(4 * PHOTO_TILE * PHOTO_TILE) as Pixels;
    for (let i = 0; i < PHOTO_TILE * PHOTO_TILE; i += 1) {
      source.set([i % PHOTO_TILE, Math.floor(i / PHOTO_TILE), 7, 255], 4 * i);
    }
    const across = new Float32Array(SIZE * SIZE);
    const down = new Float32Array(SIZE * SIZE);
    across[0] = 256 + 100.5;
    down[0] = 40.5;
    across[1] = 256 + 100.25;
    down[1] = 41;
    across[2] = 5_000;
    const plan = {
      ...{ level: 3, width: 600, height: 256, across, down, reduction: 1 },
      ...{ column: 1, row: 0, columns: 1, rows: 1 },
    };
    const alpha = new Float32Array(SIZE * SIZE);
    alpha.fill(1, 0, 3);
    const pixels = drawPhoto(plan, source, { ...everywhere, alpha });
    expect([...pixels.slice(0, 4)]).toEqual([100, 40, 7, 255]);
    expect(pixels[4]).toBeCloseTo(99.75, -0.5);
    expect(pixels[5]).toBeCloseTo(40.5, -0.5);
    // Outside the picture, then where it is not wanted.
    expect(pixels[4 * 2 + 3]).toBe(0);
    expect(pixels[4 * 3 + 3]).toBe(0);
  });
});
