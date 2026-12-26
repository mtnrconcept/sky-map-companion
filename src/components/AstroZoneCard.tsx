import { Link } from "@tanstack/react-router";
import type { ZoneObject } from "@/features/astrostack/domain/zone-objects";
import { CellClaimDetails } from "@/features/mosaic/components/CellClaimDetails";
import type { CelestialCell } from "@/features/mosaic/domain/types";
import { useCellClaim } from "@/features/mosaic/hooks/useCellClaim";
import type { AstroObject } from "@/hooks/useAstroStack";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface Props {
  cell: CelestialCell;
  objects: ZoneObject<AstroObject>[] | null;
  objectsFailed: boolean;
}

const objectName = ({ id, common_name }: AstroObject) =>
  common_name ? `${id} (${common_name})` : id;

/** Reminds the photographer which cell of the mosaic they came to photograph. */
export function AstroZoneCard({ cell, objects, objectsFailed }: Props) {
  const claim = useCellClaim(cell);
  const nearest = objects?.[0];

  return (
    <Card className="border-amber-400/40">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <CardTitle className="text-sm">Zone choisie sur la mosaïque</CardTitle>
        <Button asChild size="sm" variant="ghost">
          <Link to="/astrostack">Retirer la zone</Link>
        </Button>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <CellClaimDetails cell={cell} query={claim} />
        <div className="space-y-2 text-xs text-muted-foreground">
          {nearest?.inZone && (
            <p className="text-foreground">
              {objectName(nearest.object)} recouvre cette zone : l’objet est déjà sélectionné pour
              votre dépôt.
            </p>
          )}
          {nearest && !nearest.inZone && (
            <p className="text-foreground">
              Aucun objet du catalogue ne recouvre cette zone, et chaque dépôt doit être rattaché à
              un objet. Choisissez dans la liste un objet visible sur la même image. Le plus proche
              est {objectName(nearest.object)}, à{" "}
              {nearest.distanceDeg.toLocaleString("fr-CH", { maximumFractionDigits: 1 })}°.
            </p>
          )}
          {objectsFailed && (
            <p className="text-foreground">
              Catalogue indisponible : choisissez vous-même l’objet dans la liste.
            </p>
          )}
          <p>
            La zone est attribuée d’après la position mesurée sur votre image, qui doit en couvrir
            au moins 70 %.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
