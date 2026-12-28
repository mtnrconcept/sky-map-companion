import type { BillingInterval, PlanId } from "./plans";

/** Formule d'une personne et crédits restants ce mois-ci. */
export interface CreditBalance {
  /** Faux si l'abonnement est terminé ou impayé : l'IA est alors fermée. */
  open: boolean;
  plan: PlanId;
  interval: BillingInterval;
  status: "active" | "past_due" | "ended";
  source: "stripe" | "manual";
  startedAt: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  credits: number;
  used: number;
  remaining: number;
  renewsAt: string;
}
