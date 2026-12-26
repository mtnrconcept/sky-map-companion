import { radecToCell } from "./celestial-grid";
import type { MosaicCoverageCell } from "./public-types";
import { SKY_ORDERS, XP_PER_ORDER, type CelestialCell, type SkyOrder } from "./types";
import { orderForViewport } from "./viewport";

/**
 * Whether a photographer can take over a cell held by an archive image. The
 * claim SQL keeps the first holder until `*_fair_mosaic_rewards.sql` is merged:
 * announcing XP before that would promise points nobody receives. A test fails
 * as soon as that migration and this value disagree.
 */
export const ARCHIVE_CELLS_RECLAIMABLE: boolean = false;

export const DETAIL_LEVELS: Record<
  SkyOrder,
  { label: string; cellSizeArcmin: number; maxPixelScaleArcsec: number }
> = {
  6: { label: "Découverte", cellSizeArcmin: 55, maxPixelScaleArcsec: 12 },
  7: { label: "Grand champ", cellSizeArcmin: 27, maxPixelScaleArcsec: 6 },
  8: { label: "Détaillé", cellSizeArcmin: 14, maxPixelScaleArcsec: 3 },
  9: { label: "Haute définition", cellSizeArcmin: 7, maxPixelScaleArcsec: 1.5 },
};

export interface MapClick {
  ra: number;
  dec: number;
  /** Aladin also reports the end of a pan as a click. */
  isDragging?: boolean;
}

export type MapSelection = { kind: "cell"; cell: CelestialCell } | { kind: "zoom-needed" };

/** What a click on the map designates; null when it designates nothing. */
export function selectionFromClick(click: MapClick, fovDeg: number): MapSelection | null {
  const { ra, dec, isDragging } = click;
  if (isDragging || !Number.isFinite(ra) || !Number.isFinite(dec) || Math.abs(dec) > 90) {
    return null;
  }
  const order = orderForViewport(fovDeg);
  return order === null
    ? { kind: "zoom-needed" }
    : { kind: "cell", cell: radecToCell(order, ra, dec) };
}

export type CellClaim =
  | { holder: "none"; xp: number }
  /** `xp` is null while a photographer cannot take the cell over. */
  | { holder: "archive"; name: string; claimedAt: string; xp: number | null }
  | { holder: "photographer"; name: string; claimedAt: string; disputed: boolean };

export function claimOfCell(
  cell: CelestialCell,
  coverage: MosaicCoverageCell | undefined,
  archivesReclaimable = ARCHIVE_CELLS_RECLAIMABLE,
): CellClaim {
  const xp = XP_PER_ORDER[cell.order];
  if (!coverage) return { holder: "none", xp };
  const { pioneer_name: name, claimed_at: claimedAt } = coverage;
  // get_mosaic_cells hides the user of anonymous photographers and has none for
  // archives (sky_coverage_source_check), so this pair of fields is unambiguous.
  if (coverage.pioneer_user_id === null && !coverage.anonymous_attribution) {
    return { holder: "archive", name, claimedAt, xp: archivesReclaimable ? xp : null };
  }
  return {
    holder: "photographer",
    name,
    claimedAt,
    disputed: coverage.moderation_status === "disputed",
  };
}

/** URL parameters that carry the chosen cell to the upload page. */
export interface CellSearch {
  order?: SkyOrder;
  cell?: number;
}

export function searchForCell(cell: CelestialCell | null): CellSearch {
  return cell ? { order: cell.order, cell: cell.index } : {};
}

/**
 * Reads a complete, existing cell from a URL. Always call it on the search a
 * route returns: the router passes on raw parameters its validator dropped.
 */
export function cellFromSearch(search: { order?: unknown; cell?: unknown }): CelestialCell | null {
  const order = SKY_ORDERS.find((candidate) => candidate === Number(search.order));
  const { cell } = search;
  const index = typeof cell === "number" || (typeof cell === "string" && cell) ? Number(cell) : NaN;
  if (!order || !Number.isSafeInteger(index) || index < 0 || index >= 12 * 4 ** order) return null;
  return { order, index };
}
