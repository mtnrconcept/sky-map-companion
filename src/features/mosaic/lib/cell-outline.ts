import { cellBoundary } from "../domain/celestial-grid";
import type { CelestialCell } from "../domain/types";
import type { AladinApi, AladinInstance } from "./aladin-lite";

const OUTLINE_COLOR = "#fbbf24";

/** Outlines the selected cell. Returns the removal function. */
export function drawCellOutline(
  api: AladinApi,
  aladin: AladinInstance,
  cell: CelestialCell,
): () => void {
  const outline = api.graphicOverlay({
    name: "Zone choisie",
    color: OUTLINE_COLOR,
    lineWidth: 2,
  });
  // add() requires a view in Aladin 3.8.2: attach before populating graphics.
  aladin.addOverlay(outline);
  const corners = cellBoundary(cell).map(({ raDeg, decDeg }) => [raDeg, decDeg]);
  outline.addFootprints([api.polyline([...corners, ...corners.slice(0, 1)])]);
  return () => aladin.removeOverlay(outline);
}
