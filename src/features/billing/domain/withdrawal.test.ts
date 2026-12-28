import { describe, expect, it } from "vitest";
import { withdrawalDeadline, withdrawalRefundCents } from "./withdrawal";

describe("rétractation", () => {
  it("laisse quatorze jours", () => {
    expect(withdrawalDeadline(new Date("2027-01-01T10:00:00Z")).toISOString()).toBe(
      "2027-01-15T10:00:00.000Z",
    );
  });

  it.each([
    [499, 0, 100, "month", 499],
    [499, 25, 100, "month", 375],
    [499, 100, 100, "month", 0],
    [499, 130, 100, "month", 0],
    [4990, 100, 100, "year", 4575],
    [0, 0, 100, "month", 0],
  ] as const)(
    "%i centimes payés, %i crédits utilisés sur %i par mois (%s)",
    (paid, used, credits, interval, refund) => {
      expect(withdrawalRefundCents(paid, used, credits, interval)).toBe(refund);
    },
  );
});
