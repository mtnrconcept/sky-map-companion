import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/AppNav";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Feed, PostList } from "@/features/community/components/Feed";
import { Gallery } from "@/features/community/components/Gallery";
import { findSkyObject } from "@/lib/sky-objects";

export const Route = createFileRoute("/communaute")({
  validateSearch: z.object({
    onglet: z.literal("photos").optional().catch(undefined),
    objet: z.string().max(80).optional().catch(undefined),
    publication: z.string().uuid().optional().catch(undefined),
  }),
  head: () => ({
    meta: [
      { title: "Communauté — Carte du Ciel" },
      {
        name: "description",
        content: "Les observations et les photos du ciel des membres. Partagez les vôtres.",
      },
    ],
  }),
  component: CommunityPage,
});

function CommunityPage() {
  const { onglet, objet, publication } = Route.useSearch();
  const navigate = useNavigate();
  const object = objet ? findSkyObject(objet, new Date()) : null;

  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader title="Communauté" subtitle="Les observations et les photos des membres" />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        {publication ? (
          <>
            <Link to="/communaute" className="mb-4 inline-block text-sm text-primary">
              ← Toutes les publications
            </Link>
            <PostList post={publication} empty="Cette publication n'existe plus." />
          </>
        ) : (
          <Tabs
            value={onglet ?? "fil"}
            onValueChange={(tab) =>
              void navigate({
                to: "/communaute",
                search: tab === "photos" ? { onglet: "photos" } : {},
                replace: true,
              })
            }
          >
            <TabsList>
              <TabsTrigger value="fil">Publications</TabsTrigger>
              <TabsTrigger value="photos">Photos</TabsTrigger>
            </TabsList>
            <TabsContent value="fil" className="mt-6">
              <Feed />
            </TabsContent>
            <TabsContent value="photos" className="mt-6">
              <Gallery
                object={object && { key: object.key, name: object.name }}
                onClearObject={() =>
                  void navigate({ to: "/communaute", search: { onglet: "photos" } })
                }
              />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </main>
  );
}
