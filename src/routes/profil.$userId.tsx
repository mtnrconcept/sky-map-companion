import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader } from "@/components/AppNav";
import { PostList } from "@/components/SocialFeed";
import { UserProfile } from "@/components/UserProfile";

export const Route = createFileRoute("/profil/$userId")({
  beforeLoad: ({ params }) => {
    if (!z.string().uuid().safeParse(params.userId).success) throw notFound();
  },
  head: () => ({
    meta: [{ title: "Profil d'astronome — Carte du Ciel" }, { name: "robots", content: "noindex" }],
  }),
  component: ProfilPage,
});

function ProfilPage() {
  const { userId } = Route.useParams();
  return (
    <main className="min-h-[100dvh] bg-background pb-20">
      <PageHeader title="Profil" subtitle="Observations et publications de cet astronome" />
      <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6">
        <UserProfile key={userId} userId={userId} />
        <h2 className="text-base font-semibold">Publications récentes</h2>
        <PostList filter={{ authorId: userId }} emptyMessage="Aucune publication pour le moment." />
      </div>
    </main>
  );
}
