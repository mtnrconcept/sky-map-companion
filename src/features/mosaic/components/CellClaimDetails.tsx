import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DETAIL_LEVELS, type CellClaim } from "../domain/cell-selection";
import { cellCenter } from "../domain/celestial-grid";
import type { CelestialCell } from "../domain/types";
import type { useCellClaim } from "../hooks/useCellClaim";

function claimStatus(claim: CellClaim): { title: string; xp: string | null } {
  if (claim.holder === "photographer") return { title: "Zone attribuée", xp: null };
  if (claim.holder === "none") {
    return { title: "Zone libre", xp: `+${claim.xp} XP pour la première photo retenue` };
  }
  return claim.xp === null
    ? { title: "Zone couverte par une archive", xp: null }
    : {
        title: "Encore à gagner",
        xp: `+${claim.xp} XP pour le premier photographe, à la place de l’archive`,
      };
}

/** Holder, level and date of one cell, or the XP it still offers. */
export function CellClaimDetails({
  cell,
  query,
}: {
  cell: CelestialCell;
  query: ReturnType<typeof useCellClaim>;
}) {
  const level = DETAIL_LEVELS[cell.order];
  const { raDeg, decDeg } = cellCenter(cell);
  const claim = query.data;
  const status = claim && claimStatus(claim);

  return (
    <div className="space-y-2 text-xs">
      <div aria-live="polite">
        {status && (
          <>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {status.title}
              {claim.holder === "photographer" && claim.disputed && (
                <Badge variant="outline">Attribution contestée</Badge>
              )}
            </p>
            {status.xp && <p className="font-medium text-amber-300">{status.xp}</p>}
          </>
        )}
        {query.isPending && <p className="text-muted-foreground">Lecture de l’attribution…</p>}
        {query.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p>Attribution illisible pour le moment.</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
              Réessayer
            </Button>
          </div>
        )}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {claim && claim.holder !== "none" && (
          <>
            <dt className="text-muted-foreground">
              {claim.holder === "archive" ? "Archive" : "Pionnier"}
            </dt>
            <dd className="break-words">{claim.name}</dd>
            <dt className="text-muted-foreground">Depuis le</dt>
            <dd>{new Date(claim.claimedAt).toLocaleDateString("fr-CH")}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Niveau</dt>
        <dd>
          {level.label} · {level.cellSizeArcmin}′ de côté · image à{" "}
          {level.maxPixelScaleArcsec.toLocaleString("fr-CH")}″/px ou mieux
        </dd>
        <dt className="text-muted-foreground">Centre</dt>
        <dd>
          RA {raDeg.toFixed(3)}° · Dec {decDeg.toFixed(3)}°
        </dd>
      </dl>
    </div>
  );
}
