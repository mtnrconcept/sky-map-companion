import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { TIME_RANGE, useSky } from "@/lib/sky-store";
import { cn } from "@/lib/utils";

/** Heure d'observation, avec un curseur pour avancer ou reculer. */
export function ObservationTime({ className }: { className?: string }) {
  const { date, location, live, offsetMinutes, setOffsetMinutes, resetToNow } = useSky();
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Clock className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="flex min-h-7 items-center justify-between gap-2 font-mono text-sm">
          <time dateTime={date.toISOString()} suppressHydrationWarning>
            {date.toLocaleString("fr-FR", {
              weekday: "short",
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              timeZone: location.timeZone,
            })}
          </time>
          {live ? (
            <span className="text-xs text-muted-foreground">en direct</span>
          ) : (
            <Button size="sm" variant="secondary" className="h-7 px-2" onClick={resetToNow}>
              Maintenant
            </Button>
          )}
        </p>
        <Slider
          className="mt-2"
          aria-label="Avancer ou reculer l'heure d'observation"
          {...TIME_RANGE}
          value={[offsetMinutes]}
          onValueChange={([minutes = 0]) => setOffsetMinutes(minutes)}
        />
      </div>
    </div>
  );
}
