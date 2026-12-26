import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { objectsAroundCell } from "@/features/astrostack/domain/zone-objects";
import type { CelestialCell } from "@/features/mosaic/domain/types";
import { ASTRO_OBJECTS_KEY, fetchAstroObjects } from "./useAstroStack";

/** Catalogue objects around the zone chosen on the mosaic, best match first. */
export function useZoneObjects(cell: CelestialCell | null) {
  const { data, isError } = useQuery({
    queryKey: ASTRO_OBJECTS_KEY,
    queryFn: fetchAstroObjects,
    enabled: cell !== null,
    staleTime: 60_000,
    retry: 1,
  });
  const objects = useMemo(
    () => (cell && data ? objectsAroundCell(cell, data) : null),
    [cell, data],
  );
  return { objects, isError };
}
