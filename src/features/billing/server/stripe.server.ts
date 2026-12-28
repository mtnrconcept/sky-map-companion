import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  BILLING_INTERVALS,
  PLAN_IDS,
  PLANS,
  type BillingInterval,
  type Plan,
  type PlanId,
} from "../domain/plans";

/**
 * Le strict nécessaire de l'API de Stripe, sans bibliothèque : elle n'est
 * appelée que par le serveur. La version est fixée pour que la forme des
 * réponses ne change jamais d'elle-même.
 */
const API_VERSION = "2024-06-20";
const TIMEOUT_MS = 15_000;
const SIGNATURE_TOLERANCE_S = 300;

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "StripeError";
  }
}

type Param = string | number | boolean | undefined | readonly Param[] | { [key: string]: Param };

/** Stripe attend des formulaires : {a: {b: [1]}} devient a[b][0]=1. */
export function encodeForm(params: Record<string, Param>): string {
  const pairs: string[] = [];
  const add = (key: string, value: Param) => {
    if (value === undefined) return;
    if (typeof value !== "object") {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
      return;
    }
    for (const [part, child] of Object.entries(value)) add(`${key}[${part}]`, child);
  };
  for (const [key, value] of Object.entries(params)) add(key, value);
  return pairs.join("&");
}

export interface Stripe {
  get(path: string, params?: Record<string, Param>): Promise<unknown>;
  post(path: string, params?: Record<string, Param>, idempotencyKey?: string): Promise<unknown>;
  remove(path: string): Promise<unknown>;
}

const errorSchema = z.object({
  error: z.object({
    code: z.string().optional(),
    type: z.string(),
    message: z.string().optional(),
  }),
});

export function createStripe(
  secretKey: string,
  baseUrl = "https://api.stripe.com",
  fetcher: typeof fetch = fetch,
): Stripe {
  const call = async (
    method: "GET" | "POST" | "DELETE",
    path: string,
    params: Record<string, Param> = {},
    idempotencyKey?: string,
  ) => {
    const form = encodeForm(params);
    const response = await fetcher(
      `${baseUrl}/v1/${path}${method === "GET" && form ? `?${form}` : ""}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Stripe-Version": API_VERSION,
          ...(method === "POST" && { "Content-Type": "application/x-www-form-urlencoded" }),
          ...(idempotencyKey !== undefined && { "Idempotency-Key": idempotencyKey }),
        },
        ...(method === "POST" && { body: form }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return body;
    const details = errorSchema.safeParse(body).data?.error;
    throw new StripeError(
      response.status,
      details?.code ?? details?.type ?? "unknown",
      details?.message ?? `Stripe a répondu ${response.status}`,
    );
  };
  return {
    get: (path, params) => call("GET", path, params),
    post: (path, params, idempotencyKey) => call("POST", path, params, idempotencyKey),
    remove: (path) => call("DELETE", path),
  };
}

/** Vérifie qu'un message vient bien de Stripe et qu'il est récent. */
export function isSignedByStripe(
  body: string,
  header: string | null,
  secret: string,
  nowSeconds = Date.now() / 1000,
): boolean {
  const parts = (header ?? "").split(",").map((part) => part.trim().split("="));
  const timestamp = Number(parts.find(([name]) => name === "t")?.[1]);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest();
  return parts.some(([name, value]) => {
    if (name !== "v1" || !value) return false;
    const received = Buffer.from(value, "hex");
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}

export const idSchema = z.object({ id: z.string() });
export const listOf = <Item extends z.ZodType>(item: Item) => z.object({ data: z.array(item) });

const priceSchema = z.object({
  id: z.string(),
  unit_amount: z.number().nullable(),
  currency: z.string(),
  product: z.string(),
});

const productId = (plan: Plan) => `skymap_${plan.id}`;
const lookupKey = (plan: Plan, interval: BillingInterval) => `skymap_${plan.id}_${interval}`;

async function ensureProduct(stripe: Stripe, plan: Plan): Promise<string> {
  const id = productId(plan);
  try {
    await stripe.get(`products/${id}`);
    return id;
  } catch (reason) {
    if (!(reason instanceof StripeError) || reason.status !== 404) throw reason;
  }
  await stripe.post(
    "products",
    {
      id,
      name: `Sky Map Companion, formule ${plan.name}`,
      description: `${plan.monthlyCredits} crédits d'IA par mois`,
    },
    `product-${id}`,
  );
  return id;
}

/**
 * Le prix chez Stripe est créé à partir de plans.ts la première fois, puis
 * retrouvé par son nom. Si le prix du site change, un nouveau est créé ; les
 * personnes déjà abonnées gardent l'ancien.
 */
export async function ensurePrice(
  stripe: Stripe,
  plan: Plan,
  interval: BillingInterval,
): Promise<string> {
  const key = lookupKey(plan, interval);
  const amount = plan.priceCents[interval];
  const found = listOf(priceSchema).parse(
    await stripe.get("prices", { lookup_keys: [key], active: true, limit: 1 }),
  ).data[0];
  if (found && found.unit_amount === amount && found.currency === "eur") return found.id;
  const product = await ensureProduct(stripe, plan);
  const created = await stripe.post(
    "prices",
    {
      product,
      currency: "eur",
      unit_amount: amount,
      recurring: { interval },
      tax_behavior: "inclusive",
      lookup_key: key,
      transfer_lookup_key: true,
      metadata: { plan: plan.id, monthly_credits: plan.monthlyCredits },
    },
    `price-${key}-${amount}-${plan.monthlyCredits}`,
  );
  return idSchema.parse(created).id;
}

const PORTAL_VERSION = "1";
const portalSchema = z.object({ id: z.string(), metadata: z.record(z.string(), z.string()) });

/**
 * Page de Stripe où la personne change de formule, de carte, télécharge ses
 * factures ou résilie. Une formule moins chère commence au renouvellement.
 */
export async function ensurePortal(stripe: Stripe, siteUrl: string): Promise<string> {
  const prices = await Promise.all(
    PLANS.map(async (plan) => ({
      product: productId(plan),
      prices: [await ensurePrice(stripe, plan, "month"), await ensurePrice(stripe, plan, "year")],
    })),
  );
  const version = `${PORTAL_VERSION}:${prices.flatMap((entry) => entry.prices).join(",")}`.slice(
    0,
    500,
  );
  const known = listOf(portalSchema)
    .parse(await stripe.get("billing_portal/configurations", { active: true, limit: 100 }))
    .data.find(({ metadata }) => metadata["skymap"] === version);
  if (known) return known.id;
  const created = await stripe.post("billing_portal/configurations", {
    business_profile: {
      headline: "Sky Map Companion : votre abonnement",
      privacy_policy_url: `${siteUrl}/confidentialite`,
      terms_of_service_url: `${siteUrl}/conditions`,
    },
    features: {
      customer_update: { enabled: true, allowed_updates: ["address", "email", "tax_id"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        proration_behavior: "always_invoice",
        products: prices,
        schedule_at_period_end: {
          conditions: [{ type: "decreasing_item_amount" }, { type: "shortening_interval" }],
        },
      },
    },
    metadata: { skymap: version },
  });
  return idSchema.parse(created).id;
}

const subscriptionSchema = z.object({
  id: z.string(),
  customer: z.string(),
  status: z.string(),
  created: z.number(),
  billing_cycle_anchor: z.number(),
  current_period_end: z.number().optional(),
  cancel_at_period_end: z.boolean(),
  metadata: z.record(z.string(), z.string()),
  items: listOf(
    z.object({
      current_period_end: z.number().optional(),
      price: z.object({
        recurring: z.object({ interval: z.enum(BILLING_INTERVALS) }).passthrough(),
        metadata: z.object({
          plan: z.enum(PLAN_IDS),
          monthly_credits: z.coerce.number().int().positive(),
        }),
      }),
    }),
  ),
});

export interface StripeSubscription {
  id: string;
  customerId: string;
  userId: string | null;
  plan: PlanId;
  interval: BillingInterval;
  monthlyCredits: number;
  status: "active" | "past_due" | "ended";
  createdAt: Date;
  startedAt: Date;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

function readStatus(status: string): StripeSubscription["status"] {
  if (status === "active" || status === "trialing") return "active";
  return status === "canceled" || status === "incomplete_expired" ? "ended" : "past_due";
}

export function isOurSubscription(value: unknown): boolean {
  const metadata = z.object({ metadata: z.object({ user_id: z.string().uuid() }) });
  return metadata.safeParse(value).success;
}

export function parseSubscription(value: unknown): StripeSubscription {
  const raw = subscriptionSchema.parse(value);
  const item = raw.items.data[0];
  if (!item) throw new Error(`Abonnement sans formule : ${raw.id}`);
  const end = raw.current_period_end ?? item.current_period_end;
  return {
    id: raw.id,
    customerId: raw.customer,
    userId: z.string().uuid().safeParse(raw.metadata["user_id"]).data ?? null,
    plan: item.price.metadata.plan,
    interval: item.price.recurring.interval,
    monthlyCredits: item.price.metadata.monthly_credits,
    status: readStatus(raw.status),
    createdAt: new Date(raw.created * 1000),
    startedAt: new Date(raw.billing_cycle_anchor * 1000),
    currentPeriodEnd: end === undefined ? null : new Date(end * 1000),
    cancelAtPeriodEnd: raw.cancel_at_period_end,
  };
}
