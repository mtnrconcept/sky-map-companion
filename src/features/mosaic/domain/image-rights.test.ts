import { describe, expect, it } from "vitest";
import { creditsOf, mayShow, SHOWN_RIGHTS, type RightsStatus } from "./image-rights";
import { DEEP_SLOTS, type LayerSlot } from "./layer-plan";

const ORIGINALS: readonly LayerSlot[] = ["dss2", "dss2-sharp", ...DEEP_SLOTS];

describe("rights of the images", () => {
  it("names an owner, a licence and an official page for every source", () => {
    for (const slot of ORIGINALS) {
      const rights = creditsOf([slot]);
      expect(rights.length, slot).toBeGreaterThan(0);
      for (const { credit, creditUrl, licence, status } of rights) {
        expect(credit).not.toBe("");
        expect(creditUrl).toMatch(/^https:\/\//);
        expect(licence.includes("NC"), licence).toBe(status === "non-commercial");
        expect(licence === "licence non précisée").toBe(status === "unclear");
      }
    }
  });

  it("removes at once the images without a written licence", () => {
    const written = SHOWN_RIGHTS.filter((status): status is RightsStatus => status !== "unclear");
    expect(ORIGINALS.filter((slot) => !mayShow(slot, written))).toEqual([
      "patch-south",
      "cosmos-web",
    ]);
  });

  it("names the team of the mosaic of Andromeda", () => {
    expect(creditsOf(["panorama"])).toEqual([
      expect.objectContaining({
        credit: expect.stringContaining("B. Williams"),
        licence: "CC BY 4.0",
        status: "open",
      }),
    ]);
  });

  it("credits each owner once, including inside the merged layer", () => {
    const credits = creditsOf(["dss2", "dss2-sharp", "deep"]).map(({ credit }) => credit);
    expect(new Set(credits).size).toBe(credits.length);
    expect(credits.some((credit) => credit.startsWith("Digitized Sky Survey"))).toBe(true);
    expect(credits.some((credit) => credit.startsWith("ESA Euclid"))).toBe(true);
    expect(credits.filter((credit) => credit.startsWith("PS1"))).toHaveLength(1);
  });
});
