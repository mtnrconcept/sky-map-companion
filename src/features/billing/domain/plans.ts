/**
 * Formules d'abonnement et crédits d'IA. C'est la seule liste de prix du site :
 * la page des formules, le paiement et les crédits la lisent tous ici.
 *
 * Les prix sont vérifiés par ai-costs.test.ts : aucune formule ne peut faire
 * perdre d'argent, même si tous ses crédits sont utilisés au coût maximal.
 */
export const PLAN_IDS = ["observateur", "passionne", "expert"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const BILLING_INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  audience: string;
  /** Prix toutes taxes comprises, en centimes d'euro. */
  priceCents: Record<BillingInterval, number>;
  monthlyCredits: number;
}

export const PLANS: readonly Plan[] = [
  {
    id: "observateur",
    name: "Observateur",
    audience: "Pour préparer ses soirées d'observation",
    priceCents: { month: 499, year: 4990 },
    monthlyCredits: 100,
  },
  {
    id: "passionne",
    name: "Passionné",
    audience: "Pour observer et photographier chaque semaine",
    priceCents: { month: 999, year: 9990 },
    monthlyCredits: 200,
  },
  {
    id: "expert",
    name: "Expert",
    audience: "Pour les clubs et les astrophotographes assidus",
    priceCents: { month: 1999, year: 19990 },
    monthlyCredits: 400,
  },
];

export type AiAction = "question" | "analysis" | "comparison";

export const AI_ACTIONS: Record<AiAction, { credits: number; label: string }> = {
  question: { credits: 1, label: "une question à Vega" },
  analysis: { credits: 1, label: "l'analyse d'une photo" },
  comparison: { credits: 2, label: "la comparaison de plusieurs photos d'un même objet" },
};

export function isPlanId(value: unknown): value is PlanId {
  return PLAN_IDS.some((id) => id === value);
}

export function isBillingInterval(value: unknown): value is BillingInterval {
  return BILLING_INTERVALS.some((interval) => interval === value);
}

export function getPlan(id: PlanId): Plan {
  const plan = PLANS.find((candidate) => candidate.id === id);
  if (!plan) throw new Error(`Formule inconnue : ${id}`);
  return plan;
}

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

export function formatPrice(cents: number): string {
  return euros.format(cents / 100);
}

export function describePrice(plan: Plan, interval: BillingInterval): string {
  return `${formatPrice(plan.priceCents[interval])} par ${interval === "month" ? "mois" : "an"}`;
}
