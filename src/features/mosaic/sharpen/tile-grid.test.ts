import { describe, expect, it } from "vitest";
import { gridIndex, gridPosition, tilePath } from "./tile-grid";

describe("tile neighbours", () => {
  it("converts positions both ways, beyond 32 bits", () => {
    for (const [order, index] of [
      [0, 11],
      [9, 1_462_680],
      [11, 23_402_889],
      [18, 12 * 4 ** 18 - 1],
    ] as const) {
      expect(gridIndex(order, gridPosition(order, index))).toBe(index);
    }
  });

  it("orders the four children by row then column bits", () => {
    const { face, x, y } = gridPosition(9, 705_762);
    const child = (row: number, column: number) =>
      gridIndex(10, { face, x: 2 * x + row, y: 2 * y + column });
    expect([child(0, 0), child(1, 0), child(0, 1), child(1, 1)]).toEqual([
      2_823_048, 2_823_049, 2_823_050, 2_823_051,
    ]);
  });

  it("stops at the edge of a base face", () => {
    expect(gridIndex(9, { face: 3, x: -1, y: 0 })).toBeNull();
    expect(gridIndex(9, { face: 3, x: 0, y: 512 })).toBeNull();
  });

  it("follows the HiPS file layout", () => {
    expect(tilePath(11, 23_402_889, "jpg")).toBe("Norder11/Dir23400000/Npix23402889.jpg");
  });
});
