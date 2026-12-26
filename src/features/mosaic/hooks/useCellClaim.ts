import { useQuery } from "@tanstack/react-query";
import { loadCoveredCells } from "../api/mosaic-repository";
import { claimOfCell } from "../domain/cell-selection";
import type { CelestialCell } from "../domain/types";

/** Who holds a cell, read again each time it is selected. */
export function useCellClaim(cell: CelestialCell) {
  return useQuery({
    queryKey: ["mosaic-cell-claim", cell.order, cell.index],
    queryFn: async ({ signal }) => claimOfCell(cell, (await loadCoveredCells([cell], signal))[0]),
    retry: 1,
  });
}
