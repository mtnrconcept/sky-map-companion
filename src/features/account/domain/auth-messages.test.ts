import { describe, expect, it } from "vitest";
import { describeAuthError, safeReturnPath } from "./auth-messages";

describe("connexion", () => {
  it("explique les erreurs en français", () => {
    expect(describeAuthError({ code: "invalid_credentials" })).toMatch(/incorrect/);
    expect(describeAuthError(new Error("fetch failed"))).toMatch(/Réessayez/);
  });

  it.each(["/compte", "/profil/abc"])("revient à la page %s", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each(["https://exemple.test", "//exemple.test", "/\\exemple.test", "/a\\b", "", null])(
    "refuse d'envoyer ailleurs : %s",
    (path) => {
      expect(safeReturnPath(path)).toBeUndefined();
    },
  );
});
