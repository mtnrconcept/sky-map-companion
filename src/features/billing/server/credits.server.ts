import type { User } from "@supabase/supabase-js";
import { z } from "zod";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import { AI_ACTIONS, PLAN_IDS, type AiAction } from "../domain/plans";
import type { CreditBalance } from "../domain/balance";

const spendSchema = z.union([
  z.object({ ok: z.literal(true), event_id: z.string().uuid(), remaining: z.number().int() }),
  z.object({ ok: z.literal(false), reason: z.enum(["no_subscription", "no_credits"]) }),
]);

const balanceSchema = z.object({
  open: z.boolean(),
  plan: z.enum(PLAN_IDS),
  interval: z.enum(["month", "year"]),
  status: z.enum(["active", "past_due", "ended"]),
  source: z.enum(["stripe", "manual"]),
  started_at: z.string(),
  current_period_end: z.string().nullable(),
  cancel_at_period_end: z.boolean(),
  credits: z.number().int(),
  used: z.number().int(),
  remaining: z.number().int(),
  renews_at: z.string(),
});

const REFUSALS = {
  login: {
    status: 401,
    error: "Connectez-vous pour utiliser l'IA.",
  },
  no_subscription: {
    status: 402,
    error: "L'IA est réservée aux formules payantes. Le reste du site est gratuit.",
  },
  no_credits: {
    status: 402,
    error: "Vos crédits d'IA du mois sont épuisés.",
  },
  unavailable: {
    status: 503,
    error: "L'IA est momentanément indisponible. Aucun crédit n'a été retiré.",
  },
} as const;
export type AiRefusal = keyof typeof REFUSALS;

export function refuseAi(code: AiRefusal): Response {
  const { status, error } = REFUSALS[code];
  return noStoreJson({ code, error }, { status });
}

export interface AiSpending {
  user: User;
  admin: ReturnType<typeof createAdminClient>;
  remaining: number;
  /** Rend les crédits : la réponse n'est pas arrivée. */
  refund(): Promise<void>;
  /** Garde la consommation réelle, pour surveiller les prix. */
  record(usage: {
    inputTokens?: number | undefined;
    outputTokens?: number | undefined;
  }): Promise<void>;
}

/**
 * Passage obligé de toute demande à l'IA : un compte, une formule payante et
 * assez de crédits. Les crédits sont retirés avant l'appel.
 */
export async function spendAiCredits(
  request: Request,
  action: AiAction,
): Promise<AiSpending | Response> {
  let user: User | null;
  let admin: ReturnType<typeof createAdminClient>;
  let spent: z.infer<typeof spendSchema>;
  try {
    user = await authenticateRequest(request);
    if (!user) return refuseAi("login");
    admin = createAdminClient();
    const { data, error } = await admin.rpc("spend_ai_credits", {
      p_user_id: user.id,
      p_action: action,
      p_credits: AI_ACTIONS[action].credits,
    });
    if (error) throw error;
    spent = spendSchema.parse(data);
  } catch (reason) {
    console.error("[ai-credits] spend", reason);
    return refuseAi("unavailable");
  }
  if (!spent.ok) return refuseAi(spent.reason);

  const eventId = spent.event_id;
  return {
    user,
    admin,
    remaining: spent.remaining,
    async refund() {
      const { error } = await admin.rpc("refund_ai_credits", { p_event_id: eventId });
      if (error) console.error("[ai-credits] refund", error);
    },
    async record({ inputTokens, outputTokens }) {
      const { error } = await admin
        .from("ai_credit_events")
        .update({ input_tokens: inputTokens ?? null, output_tokens: outputTokens ?? null })
        .eq("id", eventId);
      if (error) console.error("[ai-credits] usage", error);
    },
  };
}

export async function readCreditBalance(userId: string): Promise<CreditBalance | null> {
  const { data, error } = await createAdminClient().rpc("get_ai_credit_balance", {
    p_user_id: userId,
  });
  if (error) throw error;
  if (data === null) return null;
  const balance = balanceSchema.parse(data);
  return {
    open: balance.open,
    plan: balance.plan,
    interval: balance.interval,
    status: balance.status,
    source: balance.source,
    startedAt: balance.started_at,
    currentPeriodEnd: balance.current_period_end,
    cancelAtPeriodEnd: balance.cancel_at_period_end,
    credits: balance.credits,
    used: balance.used,
    remaining: balance.remaining,
    renewsAt: balance.renews_at,
  };
}

export async function handleCreditBalance(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    if (!user) return refuseAi("login");
    return noStoreJson({ balance: await readCreditBalance(user.id) });
  } catch (reason) {
    console.error("[ai-credits] balance", reason);
    return noStoreJson({ error: "Vos crédits ne peuvent pas être lus." }, { status: 503 });
  }
}
