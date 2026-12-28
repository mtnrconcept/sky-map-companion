import { z } from "zod";
import {
  missingPublisherDetails,
  PUBLISHER,
  SITE_IS_COMMERCIAL,
  TERMS_VERSION,
} from "@/config/site";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import { BILLING_INTERVALS, getPlan, PLAN_IDS } from "../domain/plans";
import { withdrawalDeadline, withdrawalRefundCents } from "../domain/withdrawal";
import { readCreditBalance } from "./credits.server";
import {
  createStripe,
  ensurePortal,
  ensurePrice,
  idSchema,
  isOurSubscription,
  isSignedByStripe,
  listOf,
  parseSubscription,
  type Stripe,
  type StripeSubscription,
} from "./stripe.server";

type Admin = ReturnType<typeof createAdminClient>;

const UNAVAILABLE = "Le paiement est momentanément indisponible. Rien n'a été débité.";
const CLOSED = "Les abonnements ne sont pas encore ouverts.";

/** Ce qu'il manque avant de pouvoir vendre. Vide : les abonnements sont ouverts. */
export function missingForBilling(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing: string[] = [];
  if (!env["STRIPE_SECRET_KEY"]) missing.push("clé de paiement (STRIPE_SECRET_KEY)");
  if (!env["STRIPE_WEBHOOK_SECRET"]) {
    missing.push("secret des messages de Stripe (STRIPE_WEBHOOK_SECRET)");
  }
  if (!env["LOVABLE_API_KEY"]) missing.push("clé de l'IA (LOVABLE_API_KEY)");
  if (!env["SUPABASE_URL"]) missing.push("base de données (SUPABASE_URL)");
  if (!SITE_IS_COMMERCIAL) {
    missing.push("images libres pour un usage payant (VITE_SITE_COMMERCIAL=1)");
  }
  return [...missing, ...missingPublisherDetails(PUBLISHER)];
}

function stripeFromEnvironment(): Stripe | null {
  const key = process.env["STRIPE_SECRET_KEY"];
  return key ? createStripe(key, process.env["STRIPE_API_URL"]) : null;
}

const siteUrl = (request: Request) =>
  (process.env["SITE_URL"] ?? new URL(request.url).origin).replace(/\/$/, "");

/** Exécute une action d'un abonné, avec un message clair en cas de panne. */
async function withBilling(
  request: Request,
  action: (context: {
    stripe: Stripe;
    admin: Admin;
    userId: string;
    email?: string;
  }) => Promise<Response>,
): Promise<Response> {
  try {
    const stripe = stripeFromEnvironment();
    if (!stripe) return noStoreJson({ code: "closed", error: CLOSED }, { status: 503 });
    const user = await authenticateRequest(request);
    if (!user) return noStoreJson({ code: "login", error: "Connectez-vous." }, { status: 401 });
    return await action({
      stripe,
      admin: createAdminClient(),
      userId: user.id,
      ...(user.email && { email: user.email }),
    });
  } catch (reason) {
    console.error("[billing]", reason);
    return noStoreJson({ code: "unavailable", error: UNAVAILABLE }, { status: 503 });
  }
}

async function findCustomer(admin: Admin, userId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("billing_customers")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (
    z.object({ stripe_customer_id: z.string() }).safeParse(data).data?.stripe_customer_id ?? null
  );
}

async function ensureCustomer(
  stripe: Stripe,
  admin: Admin,
  userId: string,
  email: string | undefined,
): Promise<string> {
  const known = await findCustomer(admin, userId);
  if (known) return known;
  const { id } = idSchema.parse(
    await stripe.post("customers", { email, metadata: { user_id: userId } }, `customer-${userId}`),
  );
  const { error } = await admin
    .from("billing_customers")
    .upsert({ user_id: userId, stripe_customer_id: id });
  if (error) throw error;
  return id;
}

/** Recopie un abonnement de Stripe, seule source de vérité, dans notre base. */
export async function saveSubscription(
  admin: Admin,
  subscription: StripeSubscription,
): Promise<boolean> {
  const { userId } = subscription;
  if (!userId || (await findCustomer(admin, userId)) !== subscription.customerId) return false;
  if (subscription.status !== "active") {
    // Un message en retard sur un ancien abonnement ne ferme pas le nouveau.
    const { data, error } = await admin
      .from("subscriptions")
      .select("stripe_subscription_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    const current = z
      .object({ stripe_subscription_id: z.string().nullable() })
      .safeParse(data).data;
    if (current && current.stripe_subscription_id !== subscription.id) return false;
  }
  const { error } = await admin.from("subscriptions").upsert({
    user_id: userId,
    plan: subscription.plan,
    billing_interval: subscription.interval,
    monthly_credits: subscription.monthlyCredits,
    status: subscription.status,
    source: "stripe",
    stripe_subscription_id: subscription.id,
    started_at: subscription.startedAt.toISOString(),
    current_period_end: subscription.currentPeriodEnd?.toISOString() ?? null,
    cancel_at_period_end: subscription.cancelAtPeriodEnd,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  return true;
}

/** Abonnements non terminés de cette personne, relus chez Stripe et enregistrés. */
async function refreshFromStripe(stripe: Stripe, admin: Admin, customerId: string) {
  const { data } = listOf(z.unknown()).parse(
    await stripe.get("subscriptions", { customer: customerId, limit: 10 }),
  );
  const subscriptions = data.map(parseSubscription);
  for (const subscription of subscriptions) await saveSubscription(admin, subscription);
  return subscriptions;
}

export function handleBillingStatus(): Response {
  const missing = missingForBilling();
  if (missing.length) console.info("[billing] closed, missing:", missing.join(", "));
  return noStoreJson({ open: missing.length === 0 });
}

const checkoutSchema = z.object({
  plan: z.enum(PLAN_IDS),
  interval: z.enum(BILLING_INTERVALS),
  termsVersion: z.literal(TERMS_VERSION),
  startNow: z.literal(true),
});

export async function handleCheckout(request: Request): Promise<Response> {
  if (missingForBilling().length) {
    return noStoreJson({ code: "closed", error: CLOSED }, { status: 503 });
  }
  const order = checkoutSchema.safeParse(await request.json().catch(() => null)).data;
  if (!order) {
    return noStoreJson(
      { error: "Acceptez les conditions, puis choisissez une formule." },
      { status: 400 },
    );
  }
  return withBilling(request, async ({ stripe, admin, userId, email }) => {
    const customer = await ensureCustomer(stripe, admin, userId, email);
    const active = await refreshFromStripe(stripe, admin, customer);
    if (active.length) {
      return noStoreJson(
        {
          code: "subscribed",
          error: "Vous avez déjà une formule : changez-la depuis votre compte.",
        },
        { status: 409 },
      );
    }
    // Deux onglets ouverts ne doivent pas créer deux abonnements.
    const open = listOf(idSchema).parse(
      await stripe.get("checkout/sessions", { customer, status: "open", limit: 10 }),
    );
    for (const { id } of open.data) await stripe.post(`checkout/sessions/${id}/expire`);

    const plan = getPlan(order.plan);
    const site = siteUrl(request);
    const automaticTax = process.env["STRIPE_AUTOMATIC_TAX"] === "1";
    const session = await stripe.post("checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: userId,
      line_items: [{ price: await ensurePrice(stripe, plan, order.interval), quantity: 1 }],
      locale: "fr",
      success_url: `${site}/compte?paiement=ok`,
      cancel_url: `${site}/formules`,
      subscription_data: {
        metadata: {
          user_id: userId,
          terms_version: order.termsVersion,
          start_requested_at: new Date().toISOString(),
        },
      },
      custom_text: {
        submit: {
          message:
            "Abonnement renouvelé automatiquement, résiliable à tout moment depuis votre compte. Droit de rétractation de 14 jours.",
        },
      },
      ...(automaticTax && {
        automatic_tax: { enabled: true },
        customer_update: { address: "auto" },
      }),
    });
    return noStoreJson({ url: z.object({ url: z.string().url() }).parse(session).url });
  });
}

export function handlePortal(request: Request): Promise<Response> {
  return withBilling(request, async ({ stripe, admin, userId }) => {
    const customer = await findCustomer(admin, userId);
    if (!customer) {
      return noStoreJson({ error: "Aucun abonnement payé avec ce compte." }, { status: 404 });
    }
    const site = siteUrl(request);
    const session = await stripe.post("billing_portal/sessions", {
      customer,
      configuration: await ensurePortal(stripe, site),
      locale: "fr",
      return_url: `${site}/compte`,
    });
    return noStoreJson({ url: z.object({ url: z.string().url() }).parse(session).url });
  });
}

/** Au retour du paiement : n'attend pas le message de Stripe, qui peut tarder. */
export function handleBillingRefresh(request: Request): Promise<Response> {
  return withBilling(request, async ({ stripe, admin, userId }) => {
    const customer = await findCustomer(admin, userId);
    if (customer) await refreshFromStripe(stripe, admin, customer);
    return noStoreJson({ balance: await readCreditBalance(userId) });
  });
}

const eventSchema = z.object({
  type: z.string(),
  data: z.object({
    object: z.object({ id: z.string(), subscription: z.string().nullish() }).passthrough(),
  }),
});

export async function handleStripeWebhook(request: Request): Promise<Response> {
  const secret = process.env["STRIPE_WEBHOOK_SECRET"];
  const stripe = stripeFromEnvironment();
  if (!secret || !stripe) return noStoreJson({ error: CLOSED }, { status: 503 });
  const body = await request.text();
  if (!isSignedByStripe(body, request.headers.get("stripe-signature"), secret)) {
    return noStoreJson({ error: "Signature refusée." }, { status: 400 });
  }
  const event = eventSchema.safeParse(JSON.parse(body)).data;
  if (!event) return noStoreJson({ error: "Message illisible." }, { status: 400 });
  const { id, subscription } = event.data.object;
  const subscriptionId = event.type.startsWith("customer.subscription.")
    ? id
    : event.type === "checkout.session.completed"
      ? subscription
      : null;
  if (!subscriptionId) return noStoreJson({ received: true });
  try {
    // Les messages peuvent arriver en double ou dans le désordre : on relit
    // l'état actuel au lieu de croire leur contenu.
    const current = await stripe.get(`subscriptions/${subscriptionId}`);
    // Le même compte Stripe peut vendre autre chose que ce site.
    if (!isOurSubscription(current)) return noStoreJson({ received: true, saved: false });
    const saved = await saveSubscription(createAdminClient(), parseSubscription(current));
    return noStoreJson({ received: true, saved });
  } catch (reason) {
    console.error("[billing] webhook", event.type, reason);
    // Stripe renverra le message plus tard.
    return noStoreJson({ error: "Réessayer." }, { status: 500 });
  }
}

const invoiceSchema = z.object({
  id: z.string(),
  amount_paid: z.number().int().min(0),
  payment_intent: z.string().nullish(),
});

export function handleWithdrawal(request: Request): Promise<Response> {
  return withBilling(request, async ({ stripe, admin, userId }) => {
    const customer = await findCustomer(admin, userId);
    const [subscription] = customer ? await refreshFromStripe(stripe, admin, customer) : [];
    if (!subscription) {
      return noStoreJson({ error: "Aucun abonnement en cours." }, { status: 404 });
    }
    if (withdrawalDeadline(subscription.createdAt) < new Date()) {
      return noStoreJson(
        { error: "Le délai de 14 jours est passé. Vous pouvez résilier à tout moment." },
        { status: 409 },
      );
    }
    const invoices = listOf(invoiceSchema)
      .parse(await stripe.get("invoices", { subscription: subscription.id, limit: 20 }))
      .data.filter((invoice) => invoice.amount_paid > 0);
    const paid = invoices.reduce((sum, invoice) => sum + invoice.amount_paid, 0);
    const balance = await readCreditBalance(userId);
    // La demande est gardée avant tout : si Stripe tombe en panne au milieu,
    // recommencer reprend le même calcul et ne rembourse jamais deux fois.
    const { error } = await admin.from("withdrawal_requests").upsert(
      {
        user_id: userId,
        stripe_subscription_id: subscription.id,
        plan: subscription.plan,
        paid_cents: paid,
        refund_cents: withdrawalRefundCents(
          paid,
          balance?.used ?? 0,
          subscription.monthlyCredits,
          subscription.interval,
        ),
      },
      { onConflict: "stripe_subscription_id", ignoreDuplicates: true },
    );
    if (error) throw error;
    const { data: recorded, error: readError } = await admin
      .from("withdrawal_requests")
      .select("refund_cents")
      .eq("stripe_subscription_id", subscription.id)
      .single();
    if (readError) throw readError;
    const refund = z.object({ refund_cents: z.number().int() }).parse(recorded).refund_cents;
    for (const invoice of invoices) {
      const amount = Math.min(
        invoice.amount_paid,
        Math.ceil((invoice.amount_paid * refund) / paid),
      );
      if (!invoice.payment_intent || amount === 0) continue;
      await stripe.post(
        "refunds",
        { payment_intent: invoice.payment_intent, amount, metadata: { reason: "withdrawal" } },
        `withdrawal-${subscription.id}-${invoice.id}`,
      );
    }
    await saveSubscription(
      admin,
      parseSubscription(await stripe.remove(`subscriptions/${subscription.id}`)),
    );
    const completedAt = new Date().toISOString();
    await admin
      .from("withdrawal_requests")
      .update({ status: "refunded", completed_at: completedAt })
      .eq("stripe_subscription_id", subscription.id);
    return noStoreJson({ refundCents: refund, paidCents: paid, completedAt });
  });
}

/** Avant de supprimer un compte : plus aucun prélèvement ne doit partir. */
export async function stopBilling(admin: Admin, userId: string): Promise<void> {
  const customer = await findCustomer(admin, userId);
  if (!customer) return;
  const stripe = stripeFromEnvironment();
  if (!stripe) throw new Error("Abonnement impossible à arrêter : clé de paiement absente");
  const { data } = listOf(idSchema).parse(
    await stripe.get("subscriptions", { customer, limit: 10 }),
  );
  for (const { id } of data) await stripe.remove(`subscriptions/${id}`);
}
