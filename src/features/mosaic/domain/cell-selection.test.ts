import { describe, expect, test } from "vitest";
import {
  ARCHIVE_CELLS_RECLAIMABLE,
  cellFromSearch,
  claimOfCell,
  searchForCell,
  selectionFromClick,
} from "./cell-selection";
import { cellCenter, radecToCell } from "./celestial-grid";
import type { MosaicCoverageCell } from "./public-types";
import type { CelestialCell } from "./types";

const M31 = { ra: 10.6847, dec: 41.2692 };
const cell: CelestialCell = radecToCell(9, M31.ra, M31.dec);

function coverage(change: Partial<MosaicCoverageCell> = {}): MosaicCoverageCell {
  return {
    healpix_order: cell.order,
    healpix_index: cell.index,
    resolution_class: "high-definition",
    coverage_fraction: 0.92,
    moderation_status: "approved",
    claimed_at: "2026-12-01T20:00:00Z",
    pioneer_name: "Léa",
    pioneer_user_id: "6f1c1f6e-0000-4000-8000-000000000001",
    anonymous_attribution: false,
    tile_url: null,
    ...change,
  };
}

describe("selection from a click", () => {
  test.each([
    [50, 6],
    [20, 7],
    [10, 8],
    [2, 9],
  ] as const)("a %s° field selects the cell of order %s", (fov, order) => {
    expect(selectionFromClick(M31, fov)).toEqual({
      kind: "cell",
      cell: radecToCell(order, M31.ra, M31.dec),
    });
  });

  test("every point of a cell selects that same cell", () => {
    const { raDeg, decDeg } = cellCenter(cell);
    expect(selectionFromClick({ ra: raDeg, dec: decDeg }, 2)).toEqual({ kind: "cell", cell });
  });

  test("asks to zoom in while cells are too small to aim at", () => {
    expect(selectionFromClick(M31, 360)).toEqual({ kind: "zoom-needed" });
  });

  test("ignores the end of a pan and clicks outside the sky", () => {
    expect(selectionFromClick({ ...M31, isDragging: true }, 2)).toBeNull();
    expect(selectionFromClick({ ra: NaN, dec: 0 }, 2)).toBeNull();
    expect(selectionFromClick({ ra: 0, dec: 91 }, 2)).toBeNull();
  });
});

describe("claim of a cell", () => {
  test("a free cell offers the XP of its order", () => {
    expect(claimOfCell({ order: 6, index: 1 }, undefined)).toEqual({ holder: "none", xp: 2 });
    expect(claimOfCell({ order: 9, index: 1 }, undefined)).toEqual({ holder: "none", xp: 20 });
  });

  test("a photographer keeps the cell, even anonymous or disputed", () => {
    expect(claimOfCell(cell, coverage())).toEqual({
      holder: "photographer",
      name: "Léa",
      claimedAt: "2026-12-01T20:00:00Z",
      disputed: false,
    });
    const anonymous = coverage({
      pioneer_name: "Contributeur anonyme",
      pioneer_user_id: null,
      anonymous_attribution: true,
      moderation_status: "disputed",
    });
    // Never mistaken for an archive, whatever the takeover rule.
    expect(claimOfCell(cell, anonymous, true)).toMatchObject({
      holder: "photographer",
      name: "Contributeur anonyme",
      disputed: true,
    });
  });

  test("an archive cell is still to win once photographers can take it over", () => {
    const archive = coverage({ pioneer_name: "NASA / STScI", pioneer_user_id: null });
    expect(claimOfCell(cell, archive, true)).toMatchObject({
      holder: "archive",
      name: "NASA / STScI",
      xp: 20,
    });
    expect(claimOfCell(cell, archive, false)).toMatchObject({ holder: "archive", xp: null });
  });

  test("announces archive takeovers exactly when the claim SQL allows them", () => {
    const migrations = Object.keys(import.meta.glob("/supabase/migrations/*.sql"));
    expect(migrations.length).toBeGreaterThan(0);
    expect(ARCHIVE_CELLS_RECLAIMABLE).toBe(
      migrations.some((path) => path.endsWith("_fair_mosaic_rewards.sql")),
    );
  });
});

describe("cell carried by the URL", () => {
  test("survives the trip to the upload page, as numbers or text", () => {
    expect(cellFromSearch(searchForCell(cell))).toEqual(cell);
    expect(cellFromSearch({ order: "6", cell: "0" })).toEqual({ order: 6, index: 0 });
  });

  test("no selection leaves the URL clean", () => {
    expect(searchForCell(null)).toEqual({});
    expect(cellFromSearch({})).toBeNull();
  });

  test.each([
    { order: 5, cell: "abc" },
    { order: 5, cell: 1 },
    { order: 6, cell: 12 * 4 ** 6 },
    { order: 6, cell: -1 },
    { order: 6, cell: 1.5 },
    { order: 6, cell: "" },
    { order: 6, cell: null },
    { order: 6 },
    { cell: 1 },
  ])("rejects an incomplete or impossible cell: %o", (search) => {
    expect(cellFromSearch(search)).toBeNull();
  });
});
