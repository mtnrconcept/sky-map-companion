import { describe, expect, it } from "vitest";
import { monthlyRevenueCents, worstCostCents } from "./ai-costs";
import {
  AI_ACTIONS,
  BILLING_INTERVALS,
  describePrice,
  getPlan,
  isBillingInterval,
  isPlanId,
  PLANS,
  type AiAction,
} from "./plans";

const worstCostPerCredit = Math.max(
  ...(Object.keys(AI_ACTIONS) as AiAction[]).map(
    (action) => worstCostCents(action) / AI_ACTIONS[action].credits,
  ),
);

describe("prix des formules", () => {
  it.each(PLANS.flatMap((plan) => BILLING_INTERVALS.map((interval) => ({ plan, interval }))))(
    "ne perd pas d'argent, tous crédits utilisés au coût maximal : $plan.id, $interval",
    ({ plan, interval }) => {
      expect(monthlyRevenueCents(plan, interval)).toBeGreaterThan(
        plan.monthlyCredits * worstCostPerCredit,
      );
    },
  );

  it("offre environ deux mois sur l'année", () => {
    for (const { priceCents } of PLANS) {
      expect(priceCents.year / priceCents.month).toBeCloseTo(10, 0);
    }
  });

  it("donne plus de crédits quand on paie plus, jamais plus cher le crédit", () => {
    for (let index = 1; index < PLANS.length; index += 1) {
      const cheaper = PLANS[index - 1]!;
      const dearer = PLANS[index]!;
      expect(dearer.monthlyCredits).toBeGreaterThan(cheaper.monthlyCredits);
      const perCredit = (plan: typeof dearer) => plan.priceCents.month / plan.monthlyCredits;
      expect(perCredit(dearer)).toBeLessThanOrEqual(perCredit(cheaper) + 0.01);
    }
  });

  it("reconnaît les formules et les périodes", () => {
    expect(isPlanId("expert")).toBe(true);
    expect(isPlanId("gratuit")).toBe(false);
    expect(isBillingInterval("year")).toBe(true);
    expect(isBillingInterval("week")).toBe(false);
    expect(describePrice(getPlan("observateur"), "year").replace(/\s/g, " ")).toBe(
      "49,90 € par an",
    );
  });
});
