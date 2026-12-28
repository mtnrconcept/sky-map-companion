import type { AiAction, BillingInterval, Plan } from "./plans";

/**
 * Ce que coûte l'IA et ce que rapporte une formule.
 *
 * Tarif public de Gemini 3.6 Flash au 1er janvier 2027, par million de jetons
 * (moitié prix jusqu'au 31 décembre 2026) : https://ai.google.dev/gemini-api/docs/pricing
 * Les images sont facturées comme du texte reçu.
 */
export const INPUT_DOLLARS_PER_TOKEN = 1.5 / 1_000_000;
export const OUTPUT_DOLLARS_PER_TOKEN = 7.5 / 1_000_000;
/** Volontairement prudent : un dollar moins cher augmente la marge. */
export const EURO_PER_DOLLAR = 0.95;

/** Limites appliquées par le serveur à chaque demande. Elles bornent son coût. */
export const AI_LIMITS = {
  /** Appels au modèle pour une question : chercher, chercher encore, répondre. */
  steps: 3,
  outputTokensPerStep: 700,
  questionChars: 1_000,
  historyMessages: 6,
  /** Question et messages précédents réunis. */
  conversationChars: 4_000,
  /** Résultats des outils (positions, événements…), pour toute la question. */
  toolResultChars: 6_000,
  /** Consignes et description des outils. Vérifié par un test. */
  instructionChars: 4_500,
  photoOutputTokens: 900,
  photoInstructionChars: 2_000,
  comparedPhotos: 4,
} as const;

/** Le français fait environ 4 caractères par jeton ; 3,5 est prudent. */
const CHARS_PER_TOKEN = 3.5;
/** Au plus, pour une image, d'après la documentation de Gemini 3. */
const TOKENS_PER_IMAGE = 1_120;

const tokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

function euroCents(inputTokens: number, outputTokens: number): number {
  const dollars = inputTokens * INPUT_DOLLARS_PER_TOKEN + outputTokens * OUTPUT_DOLLARS_PER_TOKEN;
  return dollars * EURO_PER_DOLLAR * 100;
}

/** Coût, en centimes d'euro, d'une demande qui atteint toutes les limites. */
export function worstCostCents(action: AiAction): number {
  if (action !== "question") {
    const photos = action === "analysis" ? 1 : AI_LIMITS.comparedPhotos;
    return euroCents(
      tokens(AI_LIMITS.photoInstructionChars) + photos * TOKENS_PER_IMAGE,
      AI_LIMITS.photoOutputTokens,
    );
  }
  // Chaque étape relit tout ce qui précède. Au pire, tous les résultats des
  // outils arrivent dès la première.
  const start = tokens(AI_LIMITS.instructionChars + AI_LIMITS.conversationChars);
  let input = 0;
  for (let step = 0; step < AI_LIMITS.steps; step += 1) {
    input += start;
    if (step > 0) input += tokens(AI_LIMITS.toolResultChars) + step * AI_LIMITS.outputTokensPerStep;
  }
  return euroCents(input, AI_LIMITS.steps * AI_LIMITS.outputTokensPerStep);
}

const VAT_RATE = 0.2;
/** Stripe, cartes européennes : https://stripe.com/fr/pricing (abonnements : +0,7 %). */
const CARD_RATE = 0.015 + 0.007;
const CARD_FIXED_CENTS = 25;

/** Ce qui reste par mois après la TVA et les frais de paiement, en centimes. */
export function monthlyRevenueCents(plan: Plan, interval: BillingInterval): number {
  const price = plan.priceCents[interval];
  const kept = price / (1 + VAT_RATE) - price * CARD_RATE - CARD_FIXED_CENTS;
  return interval === "year" ? kept / 12 : kept;
}
