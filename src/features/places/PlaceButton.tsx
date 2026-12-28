import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bookmark, LocateFixed, MapPin, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSky, type ObservingLocation } from "@/lib/sky-store";
import { cn } from "@/lib/utils";
import { countryName, loadCities, parsePlace, searchCities } from "./places";
import { useSavedPlaces } from "./useSavedPlaces";

const formatPlace = ({ latitude, longitude }: Pick<ObservingLocation, "latitude" | "longitude">) =>
  `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`;

/** Lieu d'observation : ville, position de l'appareil ou coordonnées. */
export function PlaceButton({ className }: { className?: string }) {
  const { location, geoStatus } = useSky();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Changer de lieu"
        className={cn(
          "flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-xs text-muted-foreground hover:bg-accent",
          className,
        )}
      >
        <MapPin className="size-3.5 shrink-0" />
        <span className="max-w-40 truncate">{location.name}</span>
        <span className="hidden 2xl:inline">{formatPlace(location)}</span>
        {geoStatus === "pending" && "…"}
      </button>
      {open && <PlaceDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function PlaceDialog({ onClose }: { onClose: () => void }) {
  const { location, setLocation, geolocate, geoStatus } = useSky();
  const { user, places, save, remove } = useSavedPlaces();
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState({ name: "", latitude: "", longitude: "" });
  const { data: cities, isError } = useQuery({
    queryKey: ["cities"],
    queryFn: loadCities,
    staleTime: Infinity,
  });
  const found = searchCities(cities ?? [], query);
  const typed = parsePlace(manual.name, manual.latitude, manual.longitude);
  const known = places.some(
    ({ latitude, longitude }) => latitude === location.latitude && longitude === location.longitude,
  );

  const choose = (place: ObservingLocation) => {
    setLocation({ name: place.name, latitude: place.latitude, longitude: place.longitude });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Lieu d'observation</DialogTitle>
          <DialogDescription>
            Actuel : {location.name}, {formatPlace(location)}
          </DialogDescription>
        </DialogHeader>

        <div>
          <Label htmlFor="place-search">Ville</Label>
          <Input
            id="place-search"
            autoComplete="off"
            placeholder="Genève, Lyon, Montréal…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {isError && (
            <p className="mt-2 text-sm text-destructive">La liste des villes ne se charge pas.</p>
          )}
          <ul className="mt-2">
            {found.map(([name, country, latitude, longitude]) => (
              <li key={`${name}${latitude}${longitude}`}>
                <button
                  type="button"
                  className="flex w-full justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => choose({ name, latitude, longitude })}
                >
                  {name}
                  <span className="text-muted-foreground">{countryName(country)}</span>
                </button>
              </li>
            ))}
          </ul>
          {cities && query.trim().length >= 2 && found.length === 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Aucune ville de ce nom. Essayez une ville proche ou des coordonnées.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={geoStatus === "pending"}
            onClick={geolocate}
          >
            <LocateFixed className="size-4" />
            {geoStatus === "pending" ? "Recherche…" : "Ma position"}
          </Button>
          {user && !known && (
            <Button
              variant="outline"
              size="sm"
              disabled={save.isPending}
              onClick={() =>
                save.mutate(location, {
                  onSuccess: () => toast.success("Lieu enregistré"),
                  onError: () => toast.error("Le lieu n'a pas été enregistré."),
                })
              }
            >
              <Bookmark className="size-4" />
              Garder ce lieu
            </Button>
          )}
        </div>
        {geoStatus === "denied" && (
          <p className="text-sm text-muted-foreground">
            Votre appareil n'a pas donné sa position. Choisissez une ville.
          </p>
        )}

        {places.length > 0 && (
          <div>
            <p className="text-sm font-medium">Mes lieux</p>
            <ul className="mt-1">
              {places.map((place) => (
                <li key={place.id} className="flex items-center">
                  <button
                    type="button"
                    className="flex-1 rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
                    onClick={() => choose(place)}
                  >
                    {place.name} <span className="text-muted-foreground">{formatPlace(place)}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Retirer ${place.name}`}
                    onClick={() =>
                      remove.mutate(place.id, {
                        onError: () => toast.error("Le lieu n'a pas été retiré."),
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Entrer des coordonnées</summary>
          <form
            className="mt-3 grid grid-cols-2 gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed) choose(typed);
            }}
          >
            <div className="col-span-2">
              <Label htmlFor="place-name">Nom</Label>
              <Input
                id="place-name"
                maxLength={60}
                value={manual.name}
                onChange={(event) => setManual({ ...manual, name: event.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="place-latitude">Latitude</Label>
              <Input
                id="place-latitude"
                inputMode="text"
                placeholder="46,20"
                value={manual.latitude}
                onChange={(event) => setManual({ ...manual, latitude: event.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="place-longitude">Longitude</Label>
              <Input
                id="place-longitude"
                inputMode="text"
                placeholder="6,15"
                value={manual.longitude}
                onChange={(event) => setManual({ ...manual, longitude: event.target.value })}
              />
            </div>
            <Button type="submit" size="sm" className="col-span-2" disabled={!typed}>
              Utiliser ces coordonnées
            </Button>
          </form>
        </details>
      </DialogContent>
    </Dialog>
  );
}
