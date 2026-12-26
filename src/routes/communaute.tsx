import { useMemo } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/AppNav";
import { CommunityGallery } from "@/components/CommunityGallery";
import { SocialFeed } from "@/components/SocialFeed";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { findSkyObject } from "@/lib/sky-objects";

const searchSchema = z.object({
  onglet: z.enum(["fil", "galerie"]).optional().catch(undefined),
  /** Publication partagée par lien. */
  post: z.string().uuid().optional().catch(undefined),
  /** Objet dont on veut partager une photo. */
  objet: z.string().max(40).optional().catch(undefined),
});

export const Route = createFileRoute("/communaute")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Communauté — Carte du Ciel" },
      {
        name: "description",
        content:
          "Partagez vos observations et vos photos du ciel, échangez avec d'autres astronomes amateurs et enrichissez la galerie collaborative.",
      },
      { property: "og:title", content: "Communauté — Carte du Ciel" },
      {
        property: "og:description",
        content: "Observations, photos du ciel et échanges entre astronomes amateurs.",
      },
    ],
  }),
  component: CommunautePage,
});

function CommunautePage() {
  const { onglet = "fil", post, objet } = Route.useSearch();
  const navigate = useNavigate({ from: "/communaute" });
  const object = useMemo(() => (objet ? findSkyObject(objet, new Date()) : null), [objet]);

  return (
    <main className="min-h-[100dvh] bg-background pb-20">
      <PageHeader
        title="Communauté"
        subtitle="Partagez vos observations et enrichissez la galerie collaborative"
      />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        <Tabs
          value={onglet}
          onValueChange={(tab) =>
            void navigate({
              search: tab === "galerie" ? { onglet: "galerie" } : {},
              replace: true,
            })
          }
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="fil">Fil d'actualité</TabsTrigger>
            <TabsTrigger value="galerie">Galerie collaborative</TabsTrigger>
          </TabsList>

          <TabsContent value="fil" className="mt-6">
            <SocialFeed postId={post} />
          </TabsContent>

          <TabsContent value="galerie" className="mt-6">
            <CommunityGallery
              object={object}
              onObjectChange={({ key }) =>
                void navigate({ search: { onglet: "galerie", objet: key }, replace: true })
              }
            />
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
