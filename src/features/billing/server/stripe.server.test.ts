import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { getPlan } from "../domain/plans";
import {
  createStripe,
  encodeForm,
  ensurePrice,
  isOurSubscription,
  isSignedByStripe,
  parseSubscription,
} from "./stripe.server";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("échanges avec Stripe", () => {
  it("écrit les formulaires comme Stripe les attend", () => {
    const form = encodeForm({ mode: "subscription", items: [{ price: "p&1" }], vide: undefined });
    expect(decodeURIComponent(form)).toBe("mode=subscription&items[0][price]=p&1");
    expect(form).toContain("p%261");
  });

  it("fixe la version et transmet le message d'erreur", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      json({ error: { type: "card_error", code: "card_declined", message: "Refusée" } }, 402),
    );
    const stripe = createStripe("sk_test", "https://stripe.test", fetcher);
    await expect(stripe.post("refunds", { amount: 1 }, "cle")).rejects.toMatchObject({
      status: 402,
      code: "card_declined",
    });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      "Stripe-Version": "2024-06-20",
      "Idempotency-Key": "cle",
    });
  });
});

describe("signature des messages", () => {
  const body = '{"type":"x"}';
  const sign = (secret: string, at: number) =>
    `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;

  it("accepte un message récent et bien signé", () => {
    expect(isSignedByStripe(body, sign("secret", 1000), "secret", 1010)).toBe(true);
  });

  it.each([
    ["mauvais secret", sign("autre", 1000), 1010],
    ["trop ancien", sign("secret", 1000), 1400],
    ["absent", null, 1010],
    ["illisible", "t=1000,v1=zz", 1010],
    ["vide", "", 1010],
  ])("refuse : %s", (_name, header, now) => {
    expect(isSignedByStripe(body, header, "secret", now)).toBe(false);
  });

  it("refuse un contenu modifié", () => {
    expect(isSignedByStripe(`${body} `, sign("secret", 1000), "secret", 1010)).toBe(false);
  });
});

describe("prix", () => {
  const plan = getPlan("passionne");

  it("réutilise le prix existant", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      json({ data: [{ id: "price_1", unit_amount: 999, currency: "eur", product: "p" }] }),
    );
    const stripe = createStripe("sk", "https://stripe.test", fetcher);
    expect(await ensurePrice(stripe, plan, "month")).toBe("price_1");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("en crée un nouveau quand le tarif du site a changé", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") return json({ id: "price_2" });
      return String(url).includes("/products/")
        ? json({ id: "skymap_passionne" })
        : json({ data: [{ id: "price_1", unit_amount: 899, currency: "eur", product: "p" }] });
    });
    const stripe = createStripe("sk", "https://stripe.test", fetcher);
    expect(await ensurePrice(stripe, plan, "month")).toBe("price_2");
    const sent = new URLSearchParams(String(fetcher.mock.calls.at(-1)?.[1]?.body));
    expect(Object.fromEntries(sent)).toMatchObject({
      unit_amount: "999",
      tax_behavior: "inclusive",
      transfer_lookup_key: "true",
      "metadata[plan]": "passionne",
      "metadata[monthly_credits]": "200",
    });
  });
});

describe("lecture d'un abonnement", () => {
  const raw = {
    id: "sub_1",
    customer: "cus_1",
    status: "active",
    created: 1_800_000_000,
    billing_cycle_anchor: 1_800_000_000,
    cancel_at_period_end: false,
    metadata: { user_id: "94b42b6a-1ff4-4e35-8f14-6dbd947a8d5d" },
    items: {
      data: [
        {
          current_period_end: 1_802_592_000,
          price: {
            recurring: { interval: "month" },
            metadata: { plan: "expert", monthly_credits: "400" },
          },
        },
      ],
    },
  };

  it("lit la formule sur le prix, où qu'il ait été changé", () => {
    expect(parseSubscription(raw)).toMatchObject({
      plan: "expert",
      interval: "month",
      monthlyCredits: 400,
      status: "active",
      currentPeriodEnd: new Date(1_802_592_000_000),
    });
  });

  it.each([
    ["trialing", "active"],
    ["past_due", "past_due"],
    ["unpaid", "past_due"],
    ["incomplete", "past_due"],
    ["canceled", "ended"],
    ["incomplete_expired", "ended"],
  ])("traduit l'état %s en %s", (status, expected) => {
    expect(parseSubscription({ ...raw, status }).status).toBe(expected);
  });

  it("reconnaît ce qui ne vient pas de ce site", () => {
    expect(isOurSubscription(raw)).toBe(true);
    expect(isOurSubscription({ ...raw, metadata: {} })).toBe(false);
  });
});
