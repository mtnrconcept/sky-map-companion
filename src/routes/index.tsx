import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { CircleUserRound, Compass, Moon, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AppNav } from "@/components/AppNav";
import { LocationPicker } from "@/components/LocationPicker";
import { ObjectPanel } from "@/components/ObjectPanel";
import { ObservationTime } from "@/components/ObservationTime";
import { SkyCanvas } from "@/components/SkyCanvas";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { COMPASS_MESSAGES, useDeviceCompass } from "@/hooks/useDeviceCompass";
import { SITE_URL } from "@/lib/site";
import { useSky } from "@/lib/sky-store";

const APPLICATION = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Carte du Ciel",
  url: SITE_URL,
  applicationCategory: "EducationalApplication",
  operatingSystem: "Navigateur web",
  inLanguage: "fr",
  isAccessibleForFree: true,
  description:
    "Planétarium en temps réel, événements astronomiques, atlas d'images du ciel et outils d'observation.",
};

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Carte du Ciel — planétarium en direct" },
      {
        name: "description",
        content:
          "Identifiez étoiles, planètes, amas et galaxies au-dessus de vous. Carte du ciel interactive en temps réel, avec heures de lever et conseils d'observation.",
      },
      { property: "og:title", content: "Carte du Ciel — planétarium en direct" },
      {
        property: "og:description",
        content:
          "Le ciel de votre position, en direct : constellations, planètes et objets du ciel profond.",
      },
    ],
    scripts: [{ type: "application/ld+json", children: JSON.stringify(APPLICATION) }],
  }),
  component: SkyPage,
});

function SkyPage() {
  const { nightMode, toggleNightMode } = useSky();
  const { user } = useAuth();
  const compass = useDeviceCompass();
  const accountLabel = user ? "Mon compte" : "Se connecter";

  useEffect(() => {
    const message = COMPASS_MESSAGES[compass.status];
    if (message) toast.error(message);
  }, [compass.status]);

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-background">
      <SkyCanvas pointing={compass.direction} />

      <header className="glass absolute inset-x-3 top-3 z-20 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-3 py-2">
        <h1 className="mr-auto flex items-center gap-2 text-sm font-semibold lg:mr-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          Carte du Ciel
        </h1>
        <div className="order-last flex w-full justify-between sm:order-none sm:w-auto lg:mr-auto">
          <AppNav compact />
        </div>

        <LocationPicker className="max-w-36 sm:max-w-none" />
        <Button
          size="icon-sm"
          variant={compass.listening ? "default" : "ghost"}
          onClick={compass.listening ? compass.stop : () => void compass.start()}
          aria-label="Orienter la carte avec la boussole du téléphone"
          aria-pressed={compass.listening}
          title="Boussole"
        >
          <Compass className={compass.status === "waiting" ? "animate-pulse" : ""} />
        </Button>
        <Button
          size="icon-sm"
          variant={nightMode ? "default" : "ghost"}
          onClick={toggleNightMode}
          aria-label="Mode nuit, affichage rouge"
          aria-pressed={nightMode}
          title="Mode nuit"
        >
          <Moon />
        </Button>
        <Button asChild size="sm" variant="secondary" className="px-2 sm:px-3">
          <Link to="/auth">
            <CircleUserRound className="sm:hidden" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{accountLabel}</span>
          </Link>
        </Button>
      </header>

      <ObservationTime className="glass absolute inset-x-3 bottom-3 z-10 rounded-xl px-4 py-2.5 sm:inset-x-auto sm:left-3 sm:w-[380px]" />

      <ObjectPanel />
    </main>
  );
}
