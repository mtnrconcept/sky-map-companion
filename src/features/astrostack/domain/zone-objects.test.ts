import { describe, expect, test } from "vitest";
import { radecToCell } from "@/features/mosaic/domain/celestial-grid";
import { objectsAroundCell } from "./zone-objects";

const M31 = { id: "M31", ra_deg: 10.6847, dec_deg: 41.2692, size_arcmin: 189 };
const M33 = { id: "M33", ra_deg: 23.462, dec_deg: 30.6603, size_arcmin: 70 };
const M57 = { id: "M57", ra_deg: 283.3963, dec_deg: 33.0289, size_arcmin: 1.4 };
const CATALOGUE = [M57, M33, M31];

const summary = (ra: number, dec: number) =>
  objectsAroundCell(radecToCell(9, ra, dec), CATALOGUE).map(({ object, inZone }) => [
    object.id,
    inZone,
  ]);

describe("catalogue objects around a cell", () => {
  test("an extended object covers a cell far from its centre", () => {
    // One degree away: inside the 189′ disc of M31, eight cells from its core.
    expect(summary(10.6847, 42.2692)).toEqual([
      ["M31", true],
      ["M33", false],
      ["M57", false],
    ]);
  });

  test("a small object only covers its own cell", () => {
    expect(summary(M57.ra_deg, M57.dec_deg)[0]).toEqual(["M57", true]);
    expect(summary(M57.ra_deg, M57.dec_deg + 0.5)[0]).toEqual(["M57", false]);
  });

  test("empty sky keeps the nearest object as information only", () => {
    const [nearest] = objectsAroundCell(radecToCell(9, 359.9, 41), CATALOGUE);
    expect(nearest?.object.id).toBe("M31");
    expect(nearest?.inZone).toBe(false);
    expect(nearest?.distanceDeg).toBeCloseTo(8.1, 0);
  });
});
