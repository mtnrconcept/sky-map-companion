import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { PageHeader } from "@/components/AppNav";
import { Button } from "@/components/ui/button";
import {
  REPORT_REASONS,
  TARGET_LABELS,
  type Decision,
  type ReportedContent,
} from "@/features/moderation/domain/reports";
import { useAuth } from "@/hooks/useAuth";
import { callApi, errorMessage } from "@/lib/api-client";

export const Route = createFileRoute("/administration")({
  head: () => ({
    meta: [{ title: "Administration — Carte du Ciel" }, { name: "robots", content: "noindex" }],
  }),
  component: AdministrationPage,
});

const DECISION_LABELS: Record<Decision, string> = {
  keep: "Garder en ligne",
  hide: "Masquer",
  delete: "Supprimer",
};

function decisionsFor(content: ReportedContent): Decision[] {
  if (content.excerpt === null) return ["keep"];
  // Un profil ne se masque pas : ses textes et son image sont vidés.
  return content.targetType === "profile" ? ["keep", "delete"] : ["keep", "hide", "delete"];
}

function AdministrationPage() {
  const { user, loading } = useAuth();
  const queryClient = useQueryClient();
  const key = ["moderation", user?.id ?? null];
  const { data, error } = useQuery({
    queryKey: key,
    enabled: !!user,
    retry: false,
    queryFn: () =>
      callApi<{ contents: ReportedContent[]; missingForBilling: string[] }>("/api/moderation"),
  });
  const decide = useMutation({
    mutationFn: ({ content, decision }: { content: ReportedContent; decision: Decision }) =>
      callApi("/api/moderation", {
        method: "POST",
        body: { targetType: content.targetType, targetId: content.targetId, decision },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
    onError: (reason) => toast.error(errorMessage(reason)),
  });

  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader title="Administration" subtitle="Signalements et ouverture des abonnements" />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        {!loading && !user && <p className="text-sm text-muted-foreground">Connectez-vous.</p>}
        {error && <p className="text-sm text-destructive">{errorMessage(error)}</p>}
        {data && (
          <>
            <h2 className="text-lg font-semibold">Abonnements</h2>
            {data.missingForBilling.length ? (
              <>
                <p className="mt-2 text-sm text-muted-foreground">Fermés. Il manque :</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {data.missingForBilling.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 text-sm">Ouverts : tout est en place.</p>
            )}

            <h2 className="mt-10 text-lg font-semibold">Signalements</h2>
            {!data.contents.length && (
              <p className="mt-2 text-sm text-muted-foreground">Rien à traiter.</p>
            )}
            <ul className="mt-2 divide-y divide-border/60">
              {data.contents.map((content) => (
                <li key={`${content.targetType}${content.targetId}`} className="py-5">
                  <p className="text-sm text-muted-foreground">
                    {TARGET_LABELS[content.targetType]} · {content.reasons.length} signalement
                    {content.reasons.length > 1 && "s"}
                    {content.hidden && " · masqué"}
                  </p>
                  {content.imageUrl && (
                    <img
                      src={content.imageUrl}
                      alt="Contenu signalé"
                      className="mt-3 max-h-72 rounded-lg"
                    />
                  )}
                  <p className="mt-2 text-sm whitespace-pre-wrap">
                    {content.excerpt ?? "Déjà supprimé."}
                  </p>
                  <ul className="mt-2 list-disc pl-5 text-sm">
                    {[...new Set(content.reasons)].map((reason) => (
                      <li key={reason}>{REPORT_REASONS[reason]}</li>
                    ))}
                    {content.details.map((detail, index) => (
                      <li key={index}>« {detail} »</li>
                    ))}
                  </ul>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {decisionsFor(content).map((decision) => (
                      <Button
                        key={decision}
                        size="sm"
                        variant={decision === "delete" ? "destructive" : "outline"}
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ content, decision })}
                      >
                        {content.excerpt === null ? "Classer" : DECISION_LABELS[decision]}
                      </Button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
