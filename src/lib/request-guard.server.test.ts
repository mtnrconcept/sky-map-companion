import { describe, expect, test } from "vitest";
import { clientAddress, createRateLimiter, isCrossSite, readJson } from "./request-guard.server";

describe("createRateLimiter", () => {
  test("refuse au-delà de la limite puis accepte quand la fenêtre a glissé", () => {
    const wait = createRateLimiter(2, 60_000);
    expect(wait("a", 0)).toBe(0);
    expect(wait("a", 10_000)).toBe(0);
    expect(wait("a", 20_000)).toBe(40);
    expect(wait("b", 20_000)).toBe(0);
    expect(wait("a", 60_000)).toBe(0);
  });
});

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://sky.test/api", { method: "POST", body, headers });

describe("readJson", () => {
  test("lit un corps valide", async () => {
    expect(await readJson(post('{"a":"é"}'), 100)).toEqual({ a: "é" });
  });
  test.each([
    ["trop long", `"${"a".repeat(200)}"`],
    ["mal formé", "{"],
    ["vide", ""],
  ])("refuse un corps %s", async (_, body) => {
    expect(await readJson(post(body), 100)).toBeNull();
  });
});

test("isCrossSite", () => {
  expect(isCrossSite(post("", { "sec-fetch-site": "same-origin" }))).toBe(false);
  expect(isCrossSite(post(""))).toBe(false);
  expect(isCrossSite(post("", { "sec-fetch-site": "cross-site" }))).toBe(true);
});

test("clientAddress retient la première adresse transmise par l'hébergeur", () => {
  expect(clientAddress(post("", { "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe(
    "203.0.113.7",
  );
});
