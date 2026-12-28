import type { BillingInterval } from "./plans";

/** Droit de rétractation d'un achat en ligne dans l'Union européenne. */
export const WITHDRAWAL_DAYS = 14;

export function withdrawalDeadline(boughtAt: Date): Date {
  return new Date(boughtAt.getTime() + WITHDRAWAL_DAYS * 86_400_000);
}

/**
 * Somme rendue : tout ce qui a été payé, moins la part des crédits déjà
 * utilisés sur l'ensemble de ceux que la période payée comprend.
 */
export function withdrawalRefundCents(
  paidCents: number,
  usedCredits: number,
  monthlyCredits: number,
  interval: BillingInterval,
): number {
  const included = monthlyCredits * (interval === "year" ? 12 : 1);
  const unused = Math.min(1, Math.max(0, 1 - usedCredits / included));
  return Math.ceil(paidCents * unused);
}
