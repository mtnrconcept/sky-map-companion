import * as healpix from "@hscmap/healpix";
import type { CellCoverage, HealpixCell, SkyMoc } from "./moc";

export type SkyPosition = readonly [number, number];

/** Sample points per side used to describe the screen. */
export const VIEW_GRID_SIDE = 9;
const ORDER_ZERO_CELL_DEG = 58.6323;
const MAX_VIEW_CELL_ORDER = 13;

export interface SkyView {
  /** Regular grid of positions over the screen; undefined outside the sky. */
  points: readonly (SkyPosition | undefined)[];
  /** Angular size of one screen pixel, in arcseconds. */
  pixelScaleArcsec: number;
  fovDeg: number;
}

export function isFiniteSkyPosition(position: unknown): position is SkyPosition {
  return (
    Array.isArray(position) &&
    position.length === 2 &&
    Number.isFinite(position[0]) &&
    Number.isFinite(position[1]) &&
    Math.abs(position[1] as number) <= 90
  );
}

/**
 * HEALPix cells touched by the screen. Cells are larger than the gap between
 * two samples, so even a footprint of one arcminute cannot slip through.
 */
export function cellsInView(view: SkyView): HealpixCell[] {
  const spacing = Math.max(view.fovDeg / (VIEW_GRID_SIDE - 1), 1e-6);
  const order = Math.min(
    MAX_VIEW_CELL_ORDER,
    Math.max(0, Math.floor(Math.log2(ORDER_ZERO_CELL_DEG / (spacing * 1.5)))),
  );
  const nside = healpix.order2nside(order);
  const indexes = new Set<number>();
  for (const point of view.points) {
    if (!point) continue;
    const theta = ((90 - point[1]) * Math.PI) / 180;
    const phi = ((((point[0] % 360) + 360) % 360) * Math.PI) / 180;
    indexes.add(healpix.ang2pix_nest(nside, theta, phi));
  }
  return [...indexes].map((index) => ({ order, index }));
}

/** How much of the screen a survey covers; unknown sky never counts as covered. */
export function viewCoverage(moc: SkyMoc, view: SkyView, cells = cellsInView(view)): CellCoverage {
  if (cells.length === 0) return "none";
  let full = view.points.every((point) => point !== undefined);
  let touched = false;
  for (const cell of cells) {
    const coverage = moc.coverageOf(cell);
    if (coverage !== "none") touched = true;
    if (coverage !== "full") full = false;
  }
  return full ? "full" : touched ? "partial" : "none";
}
