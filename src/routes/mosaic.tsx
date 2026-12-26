import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/AppNav";
import { GlobalMosaicObservatory } from "@/features/mosaic/components/GlobalMosaicObservatory";
import { MosaicObservatory } from "@/features/mosaic/components/MosaicObservatory";
import {
  DETAIL_LEVELS,
  searchForCell,
  type MapSelection,
} from "@/features/mosaic/domain/cell-selection";
import { SKY_ORDERS, XP_PER_ORDER } from "@/features/mosaic/domain/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export const Route = createFileRoute("/mosaic")({
  head: () => ({
    meta: [
      { title: "Mosaïque tout-ciel de l’univers" },
      {
        name: "description",
        content:
          "Explorez toute la sphère céleste, puis zoomez : les images ultra-détaillées de Webb, Hubble et Euclid apparaissent là où elles existent.",
      },
    ],
  }),
  component: MosaicPage,
});

function MosaicPage() {
  const [comparisonInitialized, setComparisonInitialized] = useState(false);
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const selectedCell = selection?.kind === "cell" ? selection.cell : null;

  return (
    <main className="min-h-[100dvh] bg-background pb-24">
      <PageHeader
        title="Mosaïque de l’univers"
        subtitle="Tout le ciel, et les images de Webb, Hubble et Euclid au zoom le plus fort"
      />
      <div className="mx-auto max-w-7xl space-y-5 px-4 pt-6">
        <div className="grid gap-3 md:grid-cols-4">
          {SKY_ORDERS.map((order) => {
            const { label, cellSizeArcmin, maxPixelScaleArcsec } = DETAIL_LEVELS[order];
            return (
              <Card key={order}>
                <CardContent className="p-3">
                  <p className="text-sm font-semibold">{label}</p>
                  <p className="text-xs text-muted-foreground">
                    {cellSizeArcmin}′ · ≤{maxPixelScaleArcsec.toLocaleString("fr-CH")}″/px ·{" "}
                    {XP_PER_ORDER[order]} XP
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <GlobalMosaicObservatory selection={selection} onSelectionChange={setSelection} />

        <details
          className="rounded-xl border border-border bg-card/40"
          onToggle={(event) => {
            if (event.currentTarget.open) setComparisonInitialized(true);
          }}
        >
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold">
            Comparer avec les surveys scientifiques externes — Aladin Lite
          </summary>
          <div className="border-t border-border p-4">
            <p className="mb-4 text-xs text-muted-foreground">
              Ce panneau charge directement des surveys HiPS publics comme Pan-STARRS, Euclid,
              2MASS, AllWISE ou GALEX. Il sert de référence de comparaison et ne remplace pas la
              carte affichée au-dessus.
            </p>
            {comparisonInitialized && <MosaicObservatory />}
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4">
          <div>
            <p className="font-semibold">Une zone reste à observer ?</p>
            <p className="text-xs text-muted-foreground">
              Affichez « Zones à observer » pour les voir en rouge, cliquez sur l’une d’elles, puis
              déposez un RAW : après astrométrie et qualification scientifique, une contribution
              retenue peut devenir une vraie tuile photographique.
            </p>
          </div>
          <Button asChild>
            <Link to="/astrostack" search={searchForCell(selectedCell)}>
              {selectedCell ? "Contribuer à la zone choisie" : "Contribuer à la mosaïque"}
            </Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
