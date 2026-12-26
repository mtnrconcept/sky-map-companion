import { describe, expect, it } from "vitest";
import { authErrorMessage } from "./auth-errors";
import { timeAgo } from "./time-ago";

describe("timeAgo", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  it.each([
    ["2026-12-26T11:59:40Z", "à l'instant"],
    ["2026-12-26T12:00:30Z", "à l'instant"],
    ["2026-12-26T11:13:00Z", "il y a 47 min"],
    ["2026-12-25T13:00:00Z", "il y a 23 h"],
    ["2026-12-19T11:00:00Z", "il y a 7 j"],
    ["2026-10-05T12:00:00Z", "le 5 octobre 2026"],
  ])("%s", (iso, expected) => {
    expect(timeAgo(iso, now)).toBe(expected);
  });
});

describe("authErrorMessage", () => {
  it("explains known errors and never leaks a technical message", () => {
    expect(authErrorMessage({ code: "invalid_credentials" })).toMatch(/incorrect/);
    for (const error of [new Error("TypeError: fetch failed"), null, { code: "unexpected" }]) {
      expect(authErrorMessage(error)).toMatch(/^Le service de connexion est indisponible/);
    }
  });
});
