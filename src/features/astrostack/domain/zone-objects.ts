import { cellBoundary, cellCenter } from "@/features/mosaic/domain/celestial-grid";
import { angularDistanceDegrees } from "@/features/mosaic/domain/gaia-stars";
import type { CelestialCell } from "@/features/mosaic/domain/types";

interface CatalogueObject {
  ra_deg: number;
  dec_deg: number;
  size_arcmin: number | null;
}

export interface ZoneObject<T> {
  object: T;
  distanceDeg: number;
  /** The disc of the object reaches the cell. */
  inZone: boolean;
}

/** Catalogue objects seen from a cell: those covering it first, then the nearest. */
export function objectsAroundCell<T extends CatalogueObject>(
  cell: CelestialCell,
  objects: readonly T[],
): ZoneObject<T>[] {
  const center = cellCenter(cell);
  const position = { ra: center.raDeg, dec: center.decDeg };
  const cellRadius = Math.max(
    ...cellBoundary(cell).map(({ raDeg, decDeg }) =>
      angularDistanceDegrees(position, { ra: raDeg, dec: decDeg }),
    ),
  );
  return objects
    .map((object) => {
      const distanceDeg = angularDistanceDegrees(position, {
        ra: object.ra_deg,
        dec: object.dec_deg,
      });
      const objectRadius = (object.size_arcmin ?? 0) / 120;
      return { object, distanceDeg, inZone: distanceDeg <= cellRadius + objectRadius };
    })
    .sort((a, b) => Number(b.inZone) - Number(a.inZone) || a.distanceDeg - b.distanceDeg);
}
