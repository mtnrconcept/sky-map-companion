import { describe, expect, it, vi } from "vitest";
import { GLOBAL_MOSAIC_GEOMETRY_VERSION } from "../domain/global-hips";
import { currentGlobalCoverage, readGlobalCoverage } from "./global-coverage.server";

type Row = Record<string, unknown>;
type Admin = Parameters<typeof readGlobalCoverage>[0];

const SERVER_PAGE_LIMIT = 2;

/** Applies the PostgREST filters used by the reader to in-memory tables. */
function fakeAdmin(tables: Record<string, Row[]>, failing = false) {
  const from = vi.fn((table: string) => {
    let rows = tables[table] ?? [];
    const value = (row: Row, column: string) => {
      const [name, key] = column.split("->>");
      return key ? (row[name!] as Row | undefined)?.[key] : row[name!];
    };
    const query = {
      select: () => query,
      order: () => query,
      eq: (column: string, expected: unknown) => {
        rows = rows.filter((row) => value(row, column) === expected);
        return query;
      },
      not: (column: string) => {
        rows = rows.filter((row) => value(row, column) != null);
        return query;
      },
      in: (column: string, expected: unknown[]) => {
        rows = rows.filter((row) => expected.includes(value(row, column)));
        return query;
      },
      like: (column: string, pattern: string) => {
        rows = rows.filter((row) => String(value(row, column)).startsWith(pattern.slice(0, -1)));
        return query;
      },
      range: async (start: number, end: number) =>
        failing
          ? { data: null, error: { message: "database offline" } }
          : { data: rows.slice(start, Math.min(end + 1, start + SERVER_PAGE_LIMIT)), error: null },
    };
    return query;
  });
  return { from } as unknown as Admin & { from: typeof from };
}

const generation = (id: string, change: Row = {}): Row => ({
  id,
  status: "complete",
  activated_at: "2026-11-01",
  recipe: { hips_pixel_geometry_version: GLOBAL_MOSAIC_GEOMETRY_VERSION },
  ...change,
});
const layer = (slug: string, current_generation_id: string | null): Row => ({
  slug,
  current_generation_id,
});
const tile = (
  generation_id: string,
  healpix_order: number,
  healpix_index: number,
  change = {},
) => ({
  generation_id,
  healpix_order,
  healpix_index,
  media_type: "image/webp",
  storage_path: `hips/${generation_id}/${healpix_order}/${healpix_index}.webp`,
  ...change,
});

const tables = {
  mosaic_layers: [
    layer("sky-m31-r", "good"),
    layer("sky-old-r", "legacy"),
    layer("sky-ps1-r-global-loworder", "aggregate"),
    layer("sky-empty", null),
  ],
  mosaic_generations: [
    generation("good"),
    generation("aggregate"),
    generation("legacy", { recipe: { hips_pixel_geometry_version: "v2" } }),
    generation("superseded"),
    generation("unfinished", { status: "running" }),
  ],
  mosaic_tiles: [
    tile("good", 9, 100),
    tile("good", 9, 101),
    tile("good", 9, 102),
    tile("good", 9, 200),
    tile("good", 8, 25),
    tile("good", 9, 300, { media_type: "image/fits" }),
    tile("good", 9, 301, { storage_path: "previews/301.webp" }),
    tile("aggregate", 3, 0),
    tile("legacy", 9, 400),
    tile("superseded", 9, 500),
  ],
};

describe("published Sky Map coverage", () => {
  it("lists only the cells the tile resolver can serve, at their finest order", async () => {
    const { cells, revision } = await readGlobalCoverage(fakeAdmin(tables));
    expect(cells).toEqual([
      { order: 9, index: 100 },
      { order: 9, index: 101 },
      { order: 9, index: 102 },
      { order: 9, index: 200 },
    ]);
    expect(revision).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes revision with the current publications only", async () => {
    const { revision } = await readGlobalCoverage(fakeAdmin(tables));
    const reordered = { ...tables, mosaic_layers: [...tables.mosaic_layers].reverse() };
    expect((await readGlobalCoverage(fakeAdmin(reordered))).revision).toBe(revision);
    const republished = {
      ...tables,
      mosaic_layers: [layer("sky-m31-r", "superseded"), ...tables.mosaic_layers.slice(1)],
    };
    const next = await readGlobalCoverage(fakeAdmin(republished));
    expect(next.revision).not.toBe(revision);
    expect(next.cells).toEqual([{ order: 9, index: 500 }]);
  });

  it("describes an empty mosaic without failing", async () => {
    expect((await readGlobalCoverage(fakeAdmin({}))).cells).toEqual([]);
  });

  it("reads the database once a minute, and again after an error", async () => {
    const broken = fakeAdmin(tables, true);
    await expect(currentGlobalCoverage(() => broken, 0)).rejects.toThrow("database offline");
    const admin = fakeAdmin(tables);
    const first = await currentGlobalCoverage(() => admin, 1_000);
    const reads = admin.from.mock.calls.length;
    expect(await currentGlobalCoverage(() => admin, 50_000)).toBe(first);
    expect(admin.from.mock.calls.length).toBe(reads);
    await currentGlobalCoverage(() => admin, 70_000);
    expect(admin.from.mock.calls.length).toBeGreaterThan(reads);
  });
});
