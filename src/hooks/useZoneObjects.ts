import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { objectsAroundCell } from "@/features/astrostack/domain/zone-objects";
import type { CelestialCell } from "@/features/mosaic/domain/types";
import { supabase } from "@/integrations/supabase/client";
import type { AstroObject } from "./useAstroStack";

/** Catalogue objects around the zone chosen on the mosaic, best match first. */
export function useZoneObjects(cell: CelestialCell | null) {
  const { data, isError } = useQuery({
    queryKey: ["astro-objects-for-zone"],
    enabled: cell !== null,
    staleTime: Infinity,
    queryFn: async () => {
      const { data: rows, error } = await supabase.from("astro_objects").select("*");
      if (error) throw error;
      return rows as AstroObject[];
    },
  });
  const objects = useMemo(
    () => (cell && data ? objectsAroundCell(cell, data) : null),
    [cell, data],
  );
  return { objects, isError };
}
