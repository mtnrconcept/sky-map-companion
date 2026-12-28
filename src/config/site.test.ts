import { describe, expect, it } from "vitest";
import { missingPublisherDetails, readCommercial, readPublisher, SITE_AUTHOR } from "./site";

describe("réglages du site", () => {
  it("signale ce qui manque avant de vendre", () => {
    const publisher = readPublisher({ VITE_PUBLISHER_EMAIL: "pas-une-adresse" });
    expect(publisher.name).toBe(SITE_AUTHOR);
    expect(missingPublisherDetails(publisher)).toHaveLength(3);
  });

  it("est complet avec une adresse, un pays et un e-mail", () => {
    const publisher = readPublisher({
      VITE_PUBLISHER_ADDRESS: " 1 rue du Ciel ",
      VITE_PUBLISHER_COUNTRY: "Suisse",
      VITE_PUBLISHER_EMAIL: "contact@example.test",
    });
    expect(publisher.address).toBe("1 rue du Ciel");
    expect(missingPublisherDetails(publisher)).toEqual([]);
  });

  it("n'est commercial que sur demande explicite", () => {
    expect(readCommercial({})).toBe(false);
    expect(readCommercial({ VITE_SITE_COMMERCIAL: "true" })).toBe(false);
    expect(readCommercial({ VITE_SITE_COMMERCIAL: "1" })).toBe(true);
  });
});
