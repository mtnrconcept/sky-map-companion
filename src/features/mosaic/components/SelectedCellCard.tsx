import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { searchForCell, type MapSelection } from "../domain/cell-selection";
import type { CelestialCell } from "../domain/types";
import { useCellClaim } from "../hooks/useCellClaim";
import { CellClaimDetails } from "./CellClaimDetails";

function SelectedCell({ cell }: { cell: CelestialCell }) {
  const query = useCellClaim(cell);
  const claim = query.data;
  const claimable = claim !== undefined && claim.holder !== "photographer" && claim.xp !== null;
  return (
    <div className="space-y-3">
      <CellClaimDetails cell={cell} query={query} />
      {claimable && (
        <Button asChild size="sm" className="w-full">
          <Link to="/astrostack" search={searchForCell(cell)}>
            Déposer une photo de cette zone
          </Link>
        </Button>
      )}
    </div>
  );
}

/** Answer to the last click, laid over the map just above Aladin's zoom buttons. */
export function SelectedCellCard({
  selection,
  onClose,
}: {
  selection: MapSelection;
  onClose: () => void;
}) {
  const content: ReactNode =
    selection.kind === "cell" ? (
      <SelectedCell cell={selection.cell} />
    ) : (
      <p className="text-xs" role="status">
        Zoomez jusqu’à 60° de champ ou moins, puis cliquez pour choisir une zone.
      </p>
    );
  return (
    <section
      aria-label="Zone choisie"
      className="absolute inset-x-2 bottom-14 z-10 rounded-lg border border-white/15 bg-slate-950/95 p-3 pr-10 text-white shadow-lg sm:right-auto sm:w-80"
    >
      {content}
      <Button
        size="icon"
        variant="ghost"
        className="absolute right-1 top-1 size-8"
        onClick={onClose}
        aria-label="Fermer la zone choisie"
      >
        <X className="size-4" aria-hidden="true" />
      </Button>
    </section>
  );
}
