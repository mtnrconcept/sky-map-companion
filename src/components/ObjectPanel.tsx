import { memo, useMemo } from "react";
import { Camera, Compass, Heart, LocateFixed, X } from "lucide-react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { useSky } from "@/lib/sky-store";
import { findSkyObject, instrumentLabel } from "@/lib/sky-objects";
import { visibilityAt, type Visibility } from "@/lib/sky-search";
import { formatDegrees, formatTime, towards } from "@/lib/astro";
import { useFavorites } from "@/hooks/useFavorites";
import { Button } from "@/components/ui/button";
import { ObjectGallery } from "@/components/ObjectGallery";

function statusText(vis: Visibility, timeZone: string | undefined): string {
  const place = `à ${formatDegrees(vis.altitude)} de hauteur, ${towards(vis.azimuth)}`;
  if (vis.visible) return `Visible ${place}`;
  if (vis.aboveHorizon) return `Levé ${place}, mais noyé dans la lumière du jour`;
  if (vis.neverUp) return "Ne se lève jamais à cette latitude";
  return vis.rise
    ? `Sous l'horizon, lever à ${formatTime(vis.rise, timeZone)}`
    : "Sous l'horizon en ce moment";
}

export const ObjectPanel = memo(function ObjectPanel() {
  const { selected, select, setTarget, date, location } = useSky();
  const { user, isFavorite, toggle } = useFavorites();
  const { timeZone } = location;

  const object = useMemo(() => (selected ? findSkyObject(selected, date) : null), [selected, date]);
  const vis = useMemo(
    () => object && visibilityAt(date, location, location.timeZone)(object),
    [object, date, location],
  );

  if (!object || !vis) return null;

  const noTime = vis.alwaysUp ? "toujours levé" : vis.neverUp ? "jamais levé" : "—";

  return (
    <section
      aria-label={object.name}
      className="glass absolute inset-x-3 bottom-3 z-20 max-h-[58vh] overflow-y-auto rounded-xl p-4 sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-20 sm:max-h-[calc(100dvh-6rem)] sm:w-[340px]"
    >
      <div className="flex items-start gap-1">
        <div className="mr-auto min-w-0">
          <p className="label-caps text-primary">{object.subtitle}</p>
          <h2 className="mt-1 text-xl font-semibold leading-tight">{object.name}</h2>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 text-muted-foreground"
          onClick={() => setTarget(object.key)}
          aria-label="Centrer sur la carte"
          title="Centrer sur la carte"
        >
          <LocateFixed />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 text-muted-foreground"
          onClick={() => select(null)}
          aria-label="Fermer la fiche"
        >
          <X />
        </Button>
      </div>

      <p
        className={`mt-3 inline-flex items-center gap-2 rounded-2xl px-3 py-1 text-xs font-medium ${
          vis.visible ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
        }`}
      >
        <Compass className="size-3.5 shrink-0" aria-hidden="true" />
        {statusText(vis, timeZone)}
      </p>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
        <Row label="Magnitude" value={object.mag?.toFixed(1) ?? "—"} />
        {object.kind === "star" || object.kind === "dso" ? (
          <Row label="Constellation" value={object.constellation} />
        ) : (
          <Row label="Direction" value={vis.direction} />
        )}
        <Row label="Lever" value={vis.rise ? formatTime(vis.rise, timeZone) : noTime} />
        <Row label="Coucher" value={vis.set ? formatTime(vis.set, timeZone) : noTime} />
        <Row label="Culmination" value={formatTime(vis.transit, timeZone)} />
        <Row label="Hauteur max" value={formatDegrees(vis.maxAltitude)} />
      </dl>

      <ObjectGallery
        query={object.photoQuery}
        queries={object.photoQueries}
        matchTerms={object.photoMatchTerms}
        name={object.name}
      />

      <p className="mt-4 rounded-lg bg-secondary/60 p-3 text-sm leading-relaxed text-foreground/85">
        {object.description}
      </p>
      <p className="label-caps mt-3 text-muted-foreground">
        Observation conseillée : {instrumentLabel(object)}
        {object.extra ? ` · ${object.extra}` : ""}
      </p>

      <div className="mt-4">
        {user ? (
          <Button
            variant={isFavorite(object.key) ? "secondary" : "default"}
            size="sm"
            className="w-full"
            onClick={() =>
              toggle.mutate(object.key, {
                onSuccess: (r) =>
                  toast.success(r === "added" ? "Ajouté à vos favoris" : "Retiré de vos favoris"),
                onError: () => toast.error("Action impossible"),
              })
            }
          >
            <Heart className={`size-4 ${isFavorite(object.key) ? "fill-current" : ""}`} />
            {isFavorite(object.key) ? "Dans mes favoris" : "Ajouter aux favoris"}
          </Button>
        ) : (
          <Button asChild variant="secondary" size="sm" className="w-full">
            <Link to="/auth">Se connecter pour enregistrer</Link>
          </Button>
        )}
        <Button asChild variant="ghost" size="sm" className="mt-1 w-full">
          <Link to="/communaute" search={{ onglet: "galerie", objet: object.key }}>
            <Camera aria-hidden="true" /> Partager ma photo
          </Link>
        </Button>
      </div>
    </section>
  );
});

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label-caps text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono text-sm">{value}</dd>
    </div>
  );
}
