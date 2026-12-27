import { useId, useState } from "react";
import { ChevronDown, LocateFixed, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CITIES } from "@/data/cities";
import { isCoordinate } from "@/lib/sky-prefs";
import { useSky, type GeoStatus } from "@/lib/sky-store";
import { cn } from "@/lib/utils";

const GEO_MESSAGES: Partial<Record<GeoStatus, string>> = {
  ok: "Position trouvée.",
  denied:
    "Votre navigateur refuse l'accès à la position. Choisissez une ville ou saisissez des coordonnées.",
  unavailable:
    "Position introuvable pour le moment. Choisissez une ville ou saisissez des coordonnées.",
};

const parseDegrees = (text: string) => (text.trim() ? Number(text.trim().replace(",", ".")) : NaN);

/** Choix du lieu d'observation : position de l'appareil, ville ou coordonnées. */
export function LocationPicker({ className }: { className?: string }) {
  const { location, setLocation, geolocate, geoStatus } = useSky();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isCity = CITIES.some((city) => city.name === location.name);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const lat = parseDegrees(latitude);
    const lon = parseDegrees(longitude);
    if (!isCoordinate(lat, 90) || !isCoordinate(lon, 180)) {
      setError("Latitude entre −90 et 90, longitude entre −180 et 180.");
      return;
    }
    setError(null);
    setLocation({ name: "Lieu choisi", latitude: lat, longitude: lon });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Lieu d'observation : ${location.name}. Changer`}
          className={cn("min-w-0 justify-start px-2 font-mono text-muted-foreground", className)}
        >
          <MapPin aria-hidden="true" />
          <span className="truncate">{location.name}</span>
          <span className="hidden 2xl:inline">
            {location.latitude.toFixed(2)}°, {location.longitude.toFixed(2)}°
          </span>
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] space-y-4">
        <div>
          <Button
            className="w-full"
            size="sm"
            onClick={geolocate}
            disabled={geoStatus === "pending"}
          >
            <LocateFixed aria-hidden="true" />
            {geoStatus === "pending" ? "Recherche de votre position…" : "Utiliser ma position"}
          </Button>
          <p role="status" className="mt-2 text-xs text-muted-foreground empty:hidden">
            {GEO_MESSAGES[geoStatus]}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-city`}>Ville</Label>
          <select
            id={`${id}-city`}
            value={isCity ? location.name : ""}
            onChange={(event) => {
              const city = CITIES.find(({ name }) => name === event.target.value);
              if (city) setLocation(city);
              setOpen(false);
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:text-sm"
          >
            {!isCity && <option value="">Choisir une ville</option>}
            {CITIES.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>

        <form onSubmit={submit} className="space-y-2" noValidate>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-lat`}>Latitude</Label>
              <Input
                id={`${id}-lat`}
                inputMode="text"
                placeholder={location.latitude.toFixed(4)}
                value={latitude}
                aria-invalid={error !== null}
                onChange={(event) => setLatitude(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-lon`}>Longitude</Label>
              <Input
                id={`${id}-lon`}
                inputMode="text"
                placeholder={location.longitude.toFixed(4)}
                value={longitude}
                aria-invalid={error !== null}
                onChange={(event) => setLongitude(event.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Sud et ouest en négatif.</p>
          <p role="alert" className="text-xs text-destructive empty:hidden">
            {error}
          </p>
          <Button type="submit" size="sm" variant="secondary" className="w-full">
            Observer d'ici
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
