import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/AppNav";
import { PlanCards } from "@/features/billing/components/PlanCards";
import { AI_ACTIONS } from "@/features/billing/domain/plans";

export const Route = createFileRoute("/formules")({
  head: () => ({
    meta: [
      { title: "Formules — Carte du Ciel" },
      {
        name: "description",
        content:
          "La carte du ciel est gratuite. Les formules ajoutent Vega, le guide qui répond à vos questions, et l'analyse de vos photos.",
      },
    ],
  }),
  component: PlansPage,
});

const QUESTIONS = [
  {
    question: "À quoi sert un crédit ?",
    answer: `Il faut ${Object.values(AI_ACTIONS)
      .map(({ credits, label }) => `${credits} crédit${credits > 1 ? "s" : ""} pour ${label}`)
      .join(", ")}. Si l'IA ne répond pas, le crédit est rendu.`,
  },
  {
    question: "Que se passe-t-il quand je n'ai plus de crédits ?",
    answer:
      "L'IA attend le mois suivant, sans aucun frais en plus. Le reste du site continue de marcher.",
  },
  {
    question: "Puis-je arrêter quand je veux ?",
    answer:
      "Oui, depuis votre compte. La formule reste ouverte jusqu'à la fin de la période payée, puis elle s'arrête.",
  },
  {
    question: "Qui voit ma carte bancaire ?",
    answer: "Seulement Stripe, qui gère le paiement. Le site ne la reçoit jamais.",
  },
] as const;

function PlansPage() {
  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader
        title="Formules"
        subtitle="Le ciel est gratuit. L'IA, qui coûte à chaque question, demande un abonnement."
      />
      <div className="mx-auto max-w-6xl px-4 pt-6">
        <PlanCards />
        <dl className="mt-12 grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {QUESTIONS.map(({ question, answer }) => (
            <div key={question}>
              <dt className="font-medium">{question}</dt>
              <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{answer}</dd>
            </div>
          ))}
        </dl>
      </div>
    </main>
  );
}
