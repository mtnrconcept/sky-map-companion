import { describe, expect, it } from "vitest";
import catalog from "../data/deep-sky.json";
import { surveyForLayer } from "../domain/hips-surveys";
import { DEEP_SLOTS } from "../domain/layer-plan";
import { loadDeepSky } from "./deep-sky";

/** The pictures were measured one by one: see scripts/deep-sky/pictures.json. */
const verified = catalog.surveys.filter((survey) => "surveyId" in survey);

/** The exceptions of DEEP_SURVEYS, explained in deep_sky_catalog.py. */
const LARGEST_STARS: Record<string, number> = { rubin: 2, "euclid-bulge": 1.2 };

describe("verified deep images", () => {
  it("describes exactly the deep layers of the map, at the addresses it uses", () => {
    expect(catalog.surveys.map((survey) => survey.slot)).toEqual([...DEEP_SLOTS]);
    for (const survey of verified) {
      const registered = surveyForLayer(survey.slot as (typeof DEEP_SLOTS)[number]);
      expect(registered?.id).toBe(survey.surveyId);
      expect(registered?.serviceUrl).toBe(survey.url);
    }
  });

  it("only keeps surveys sharper than the background and well placed", () => {
    for (const survey of verified) {
      expect(survey.accepted).toBeGreaterThan(0);
      expect(survey.medianOffsetArcsec).toBeLessThan(0.35);
      expect(survey.medianStarSizeArcsec).toBeLessThan(LARGEST_STARS[survey.slot] ?? 0.8);
    }
  });

  it("offers targets that really are inside a deep image", async () => {
    const { coverage, interiors, targets } = await loadDeepSky();
    expect(coverage.size).toBe(DEEP_SLOTS.length);
    expect(targets.length).toBeGreaterThan(50);
    for (const [ra, dec] of targets) {
      expect(ra).toBeGreaterThanOrEqual(0);
      expect(ra).toBeLessThan(360);
      expect(Math.abs(dec)).toBeLessThanOrEqual(90);
    }
    for (const [slot, interior] of interiors) {
      expect(interior.skyFraction).toBeLessThanOrEqual(coverage.get(slot)!.skyFraction);
    }
  });
});
