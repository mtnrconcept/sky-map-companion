import { useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/AppNav";
import { Button } from "@/components/ui/button";
import { AccountData } from "@/features/account/components/AccountData";
import { ProfileForm } from "@/features/account/components/ProfileForm";
import { SubscriptionPanel } from "@/features/billing/components/SubscriptionPanel";
import { CREDITS_KEY } from "@/features/billing/hooks";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { callApi, errorMessage } from "@/lib/api-client";

export const Route = createFileRoute("/compte")({
  validateSearch: z.object({ paiement: z.literal("ok").optional().catch(undefined) }),
  head: () => ({
    meta: [{ title: "Mon compte — Carte du Ciel" }, { name: "robots", content: "noindex" }],
  }),
  component: AccountPage,
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border/60 py-8 first:border-t-0">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function AccountPage() {
  const { user, loading } = useAuth();
  const { paiement } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = user?.id;

  useEffect(() => {
    if (paiement !== "ok" || !userId) return;
    // La marque est retirée tout de suite : recharger ne redit pas merci.
    void navigate({ to: "/compte", search: {}, replace: true });
    callApi("/api/billing/refresh", { method: "POST" })
      .then(() => toast.success("Merci ! Votre formule est ouverte."))
      .catch((reason: unknown) => toast.error(errorMessage(reason)))
      .finally(() => void queryClient.invalidateQueries({ queryKey: [CREDITS_KEY] }));
  }, [paiement, userId, navigate, queryClient]);

  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader title="Mon compte" subtitle={user?.email ?? "Profil, formule et données"} />
      <div className="mx-auto max-w-3xl px-4 pt-2">
        {loading && <p className="py-8 text-sm text-muted-foreground">Chargement…</p>}
        {!loading && !user && (
          <div className="py-8">
            <p className="mb-4 text-sm text-muted-foreground">
              Connectez-vous pour voir votre compte.
            </p>
            <Button asChild>
              <Link to="/auth" search={{ retour: "/compte" }}>
                Se connecter
              </Link>
            </Button>
          </div>
        )}
        {user && (
          <>
            <Section title="Formule">
              <SubscriptionPanel />
            </Section>
            <Section title="Profil">
              <ProfileForm userId={user.id} />
              <Link
                to="/profil/$userId"
                params={{ userId: user.id }}
                className="mt-4 inline-block text-sm text-primary underline"
              >
                Voir mon profil public
              </Link>
            </Section>
            <Section title="Mes données">
              <AccountData />
            </Section>
            <Section title="Session">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await supabase.auth.signOut();
                  queryClient.clear();
                  await navigate({ to: "/" });
                }}
              >
                Se déconnecter
              </Button>
            </Section>
          </>
        )}
      </div>
    </main>
  );
}
