import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/AppNav";
import { UserProfile } from "@/components/UserProfile";
import { PostList } from "@/features/community/components/Feed";

export const Route = createFileRoute("/profil/$userId")({
  head: () => ({
    meta: [{ title: "Profil — Carte du Ciel" }, { name: "robots", content: "noindex" }],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  const { userId } = Route.useParams();
  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader title="Profil" subtitle="Observations et publications de ce membre" />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        <UserProfile userId={userId} />
        <h2 className="mt-8 mb-4 text-lg font-semibold">Publications</h2>
        <PostList author={userId} empty="Aucune publication pour le moment." />
      </div>
    </main>
  );
}
