import { describe, expect, it } from "vitest";
import { describeCommunityError, timeAgo } from "./dates";

const now = Date.parse("2026-12-28T12:00:00Z");

describe("dates et refus de la communauté", () => {
  it.each([
    ["2026-12-28T11:59:40Z", "à l'instant"],
    ["2026-12-28T11:15:00Z", "il y a 45 min"],
    ["2026-12-28T02:00:00Z", "il y a 10 h"],
    ["2026-12-25T12:00:00Z", "il y a 3 j"],
    ["2026-11-02T12:00:00Z", "2 novembre 2026"],
  ])("écrit %s : %s", (iso, expected) => {
    expect(timeAgo(iso, now)).toBe(expected);
  });

  it("explique la limite d'envois", () => {
    expect(describeCommunityError({ message: "COMMUNITY_RATE_LIMIT" }, "Raté")).toMatch(/minutes/);
    expect(describeCommunityError(new Error("panne"), "Raté")).toBe("Raté");
  });
});
