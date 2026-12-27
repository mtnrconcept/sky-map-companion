import { expect, test, vi } from "vitest";
import { noStoreJson, withDatabase } from "./api-auth.server";
import { withSecurityHeaders } from "./security-headers.server";
import { canonicalUrl, SITE_URL } from "./site";

test("une seule adresse de référence par page", () => {
  expect(canonicalUrl("/")).toBe(`${SITE_URL}/`);
  expect(canonicalUrl("/explorer/")).toBe(`${SITE_URL}/explorer`);
});

test("les protections s'ajoutent sans toucher à la réponse de la route", async () => {
  const response = withSecurityHeaders(
    new Response("corps", {
      status: 418,
      headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" },
    }),
  );
  expect(response.status).toBe(418);
  expect(await response.text()).toBe("corps");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'self'");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

test("une redirection garde sa destination", () => {
  const response = withSecurityHeaders(Response.redirect("https://exemple.test/tuile", 307));
  expect([response.status, response.headers.get("Location")]).toEqual([
    307,
    "https://exemple.test/tuile",
  ]);
});

test("une base injoignable répond 503 sans détail interne", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const request = new Request("https://exemple.test/api/mosaic/stats");
  const failing = await withDatabase(() => Promise.reject(new Error("secret interne")))({
    request,
  });
  expect(failing.status).toBe(503);
  expect(await failing.text()).not.toContain("secret interne");
  expect(log).toHaveBeenCalled();
  log.mockRestore();

  const working = await withDatabase(async () => noStoreJson({ ok: true }))({ request });
  expect(await working.json()).toEqual({ ok: true });
});
