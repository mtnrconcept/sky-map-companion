import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Heart, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/AppNav";
import { Button } from "@/components/ui/button";
import { ObservationForm } from "@/features/notebook/ObservationForm";
import { useObservations, type Observation } from "@/features/notebook/useObservations";
import { useFavorites } from "@/hooks/useFavorites";
import { formatDegrees, formatTime } from "@/lib/astro";
import { findSkyObject } from "@/lib/sky-objects";
import { computeVisibility } from "@/lib/sky-search";
import { useSky } from "@/lib/sky-store";

export const Route = createFileRoute("/carnet")({
  head: () => ({
    meta: [
      { title: "Carnet d'observation — Carte du Ciel" },
      {
        name: "description",
        content: "Vos objets favoris, leur heure de lever ce soir et vos notes d'observation.",
      },
    ],
  }),
  component: NotebookPage,
});

function useOpenOnMap() {
  const { select, setTarget } = useSky();
  const navigate = useNavigate();
  return (key: string) => {
    select(key);
    setTarget(key);
    void navigate({ to: "/" });
  };
}

function Favorites() {
  const { favorites, toggle, loading } = useFavorites();
  const { date, location } = useSky();
  const openOnMap = useOpenOnMap();
  const objects = favorites.flatMap(({ object_id }) => {
    const object = findSkyObject(object_id, date);
    return object ? [{ object, visibility: computeVisibility(object, date, location) }] : [];
  });

  if (loading) return <p className="text-sm text-muted-foreground">Chargement…</p>;
  if (!objects.length) {
    return (
      <p className="text-sm text-muted-foreground">
        Aucun favori. Touchez un objet sur <Link to="/">la carte</Link>, puis « Ajouter aux favoris
        ».
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border/60">
      {objects.map(({ object, visibility }) => (
        <li key={object.key} className="flex items-center gap-3 py-3">
          <button className="min-w-0 flex-1 text-left" onClick={() => openOnMap(object.key)}>
            <span className="font-medium">{object.name}</span>
            <span className="block text-sm text-muted-foreground">
              {visibility.visible
                ? `Visible maintenant, à ${formatDegrees(visibility.altitude)} de hauteur vers le ${visibility.direction}`
                : visibility.rise
                  ? `Se lève à ${formatTime(visibility.rise)}`
                  : "Ne se lève pas ici"}
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Retirer ${object.name} des favoris`}
            onClick={() =>
              toggle.mutate(object.key, {
                onError: () => toast.error("Le favori n'a pas été retiré."),
              })
            }
          >
            <Heart className="size-4 fill-current text-primary" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Observations() {
  const { query, remove } = useObservations();
  const openOnMap = useOpenOnMap();
  const [editing, setEditing] = useState<Observation | "new" | null>(null);
  const observations = query.data ?? [];

  return (
    <div>
      {editing ? (
        <ObservationForm
          key={editing === "new" ? "new" : editing.id}
          editing={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : (
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus className="size-4" />
          Noter une observation
        </Button>
      )}
      {query.isError && (
        <p className="mt-4 text-sm text-destructive">Votre carnet ne se charge pas.</p>
      )}
      {query.isSuccess && !observations.length && (
        <p className="mt-4 text-sm text-muted-foreground">Votre carnet est vide pour le moment.</p>
      )}
      <ul className="mt-4 divide-y divide-border/60">
        {observations.map((observation) => (
          <li key={observation.id} className="flex gap-3 py-4">
            <div className="min-w-0 flex-1">
              <button
                className="font-medium hover:underline"
                onClick={() => openOnMap(observation.object_id)}
              >
                {observation.object_name}
              </button>
              <p className="text-sm text-muted-foreground">
                {new Date(observation.observed_at).toLocaleString("fr-FR", {
                  dateStyle: "long",
                  timeStyle: "short",
                })}
                {observation.instrument && ` · ${observation.instrument}`}
              </p>
              {observation.notes && (
                <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">
                  {observation.notes}
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Modifier"
              onClick={() => setEditing(observation)}
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Supprimer"
              disabled={remove.isPending}
              onClick={() => {
                if (!window.confirm(`Supprimer cette observation de ${observation.object_name} ?`))
                  return;
                remove.mutate(observation.id, {
                  onError: () => toast.error("L'observation n'a pas été supprimée."),
                });
              }}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NotebookPage() {
  const { user } = useFavorites();
  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader
        title="Carnet"
        subtitle="Vos favoris et vos observations, visibles de vous seul"
      />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        {user ? (
          <>
            <h2 className="mb-2 text-lg font-semibold">Favoris</h2>
            <Favorites />
            <h2 className="mt-10 mb-4 text-lg font-semibold">Observations</h2>
            <Observations />
          </>
        ) : (
          <div>
            <p className="mb-4 text-sm text-muted-foreground">
              Avec un compte gratuit, gardez vos objets favoris et notez ce que vous avez vu.
            </p>
            <Button asChild>
              <Link to="/auth" search={{ retour: "/carnet" }}>
                Se connecter
              </Link>
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
