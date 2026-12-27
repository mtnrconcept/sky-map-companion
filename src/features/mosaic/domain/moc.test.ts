import { describe, expect, it } from "vitest";
import { encodeMocFits, mocJson, parseMocFits, SkyMoc } from "./moc";

const cells = [
  { order: 3, index: 5 },
  { order: 9, index: 211_675 },
  { order: 11, index: 50_331_647 },
];

/** Same tables as the ones published by HiPS servers, with a chosen column type. */
function fits(ordering: string, format: "1J" | "1K", values: number[]): ArrayBuffer {
  const card = (key: string, value: string) => `${key.padEnd(8)}= ${value}`.padEnd(80);
  const header = (cards: string[]) =>
    [...cards, "END".padEnd(80)].join("").padEnd(Math.ceil((cards.length + 1) / 36) * 2_880);
  const size = format === "1K" ? 8 : 4;
  const text =
    header([card("SIMPLE", "T"), card("BITPIX", "8"), card("NAXIS", "0")]) +
    header([
      card("XTENSION", "'BINTABLE'           / binary table"),
      card("NAXIS1", String(size)),
      card("NAXIS2", `${values.length} / number of rows`),
      card("TFORM1", `'${format}      '`),
      card("ORDERING", `'${ordering}'`),
      card("COORDSYS", "'C       '"),
    ]);
  const buffer = new ArrayBuffer(text.length + Math.max(2_880, values.length * size));
  new Uint8Array(buffer).set(new TextEncoder().encode(text));
  const view = new DataView(buffer, text.length);
  values.forEach((value, row) =>
    size === 8 ? view.setBigInt64(row * 8, BigInt(value)) : view.setInt32(row * 4, value),
  );
  return buffer;
}

describe("sky coverage maps", () => {
  it("tells full, partial and missing cells apart at any order", () => {
    const moc = SkyMoc.fromCells(cells);
    expect(moc.coverageOf({ order: 3, index: 5 })).toBe("full");
    expect(moc.coverageOf({ order: 5, index: 5 * 16 + 7 })).toBe("full");
    expect(moc.coverageOf({ order: 0, index: 0 })).toBe("partial");
    expect(moc.coverageOf({ order: 3, index: 6 })).toBe("none");
    expect(moc.coverageOf({ order: 9, index: 211_674 })).toBe("none");
    expect(moc.coverageOf({ order: 11, index: 12 * 4 ** 11 - 1 })).toBe("full");
  });

  it("never lists the same sky twice when fine zones share a coarse cell", () => {
    const moc = SkyMoc.fromCells([
      { order: 9, index: 1 },
      { order: 9, index: 14 },
      { order: 9, index: 17 },
      { order: 9, index: 64 },
    ]);
    const cells = moc.toCells(7);
    // Cellules 0, 1 et 4 d'ordre 7 : chacune une seule fois, sans parent superposé.
    expect(cells).toEqual([
      { order: 7, index: 0 },
      { order: 7, index: 1 },
      { order: 7, index: 4 },
    ]);
    const total = cells.reduce((sum, { order }) => sum + 1 / (12 * 4 ** order), 0);
    expect(SkyMoc.fromCells(cells).skyFraction).toBeCloseTo(total, 12);
  });

  it("merges four sibling cells into their parent", () => {
    const moc = SkyMoc.fromCells([8, 9, 10, 11].map((index) => ({ order: 4, index })));
    expect(moc.toCells(9)).toEqual([{ order: 3, index: 2 }]);
    expect(mocJson(moc.toCells(9))).toEqual({ "3": [2] });
  });

  it("builds the exact complement of a coverage", () => {
    const moc = SkyMoc.fromCells(cells);
    const missing = moc.complement();
    expect(missing.skyFraction + moc.skyFraction).toBeCloseTo(1, 12);
    expect(missing.coverageOf({ order: 3, index: 5 })).toBe("none");
    expect(missing.complement().toCells(11)).toEqual(moc.toCells(11));
    expect(SkyMoc.fromCells([]).isEmpty).toBe(true);
    expect(SkyMoc.union([moc, missing]).skyFraction).toBe(1);
    expect(SkyMoc.fromCells([]).complement().skyFraction).toBe(1);
  });

  it("writes a FITS file that reads back identically", () => {
    const moc = SkyMoc.fromCells(cells);
    const file = encodeMocFits(moc.toCells(11));
    expect(file.length % 2_880).toBe(0);
    expect(parseMocFits(file.buffer).toCells(11)).toEqual(moc.toCells(11));
    expect(parseMocFits(encodeMocFits([]).buffer).isEmpty).toBe(true);
  });

  it("reads 32-bit, 64-bit and range tables", () => {
    const uniq = [4 * 4 ** 3 + 5, 4 * 4 ** 9 + 211_675];
    const expected = SkyMoc.fromCells(cells.slice(0, 2)).toCells(9);
    expect(parseMocFits(fits("NUNIQ", "1J", uniq)).toCells(9)).toEqual(expected);
    expect(parseMocFits(fits("NUNIQ", "1K", uniq)).toCells(9)).toEqual(expected);
    const width = 4 ** 26;
    expect(parseMocFits(fits("RANGE", "1K", [5 * width, 6 * width])).toCells(9)).toEqual([
      { order: 3, index: 5 },
    ]);
  });

  it("rejects anything that is not a complete coverage file", () => {
    expect(() => parseMocFits(new TextEncoder().encode("<html>").buffer)).toThrow();
    const file = fits(
      "NUNIQ",
      "1J",
      Array.from({ length: 2_000 }, (_, index) => 1_024 + index),
    );
    expect(() => parseMocFits(file.slice(0, file.byteLength - 4_000))).toThrow("tronquée");
    expect(() => parseMocFits(fits("OTHER", "1J", [260]))).toThrow("non pris en charge");
  });
});
