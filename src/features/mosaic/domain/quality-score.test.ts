import { describe, expect, test } from "vitest";
import { qualifyImage } from "./quality-score";

const valid = {
  matchedStars: 80,
  wcsRmsPx: 0.5,
  usableCoverage: 0.9,
  fwhmArcsec: 2.1,
  pixelScaleArcsec: 1.5,
  eccentricity: 0.35,
  saturatedFraction: 0.002,
  clippedBlackFraction: 0.001,
  signalToNoise: 30,
  metadataComplete: true,
  licenceAccepted: true,
};

describe("qualifyImage", () => {
  test("accepts an explainable high-quality frame", () => {
    expect(qualifyImage(valid)).toMatchObject({
      eligible: true,
      resolutionClass: "high-definition",
    });
  });

  test("blocks insufficient WCS matches regardless of total score", () => {
    expect(qualifyImage({ ...valid, matchedStars: 12 }).blockers).toContain(
      "insufficient-reference-stars",
    );
  });

  test("does not reward artificial upscaling", () => {
    expect(
      qualifyImage({ ...valid, nativePixelScaleArcsec: 6, pixelScaleArcsec: 1.5 }),
    ).toMatchObject({ resolutionClass: "wide-field", eligible: false });
  });

  test("treats elimination thresholds as inclusive", () => {
    expect(qualifyImage({ ...valid, wcsRmsPx: 1.5 }).blockers).toContain("wcs-error-too-high");
    expect(qualifyImage({ ...valid, saturatedFraction: 0.02 }).blockers).toContain(
      "excessive-saturation",
    );
    expect(qualifyImage({ ...valid, clippedBlackFraction: 0.01 }).blockers).toContain(
      "black-clipping",
    );
  });

  test.each([
    ["200/1000 Newtonian", 0.78, 3.1, "high-definition"],
    ["reduced C8", 0.61, 3, "high-definition"],
    ["small refractor", 2.4, 6.2, "detailed"],
    ["135 mm lens", 5.7, 14, "wide-field"],
    ["75 mm lens", 11.8, 35, "discovery"],
  ])("accepts correctly sampled stars from a %s", (_name, scale, fwhm, resolutionClass) => {
    expect(qualifyImage({ ...valid, pixelScaleArcsec: scale, fwhmArcsec: fwhm })).toMatchObject({
      eligible: true,
      resolutionClass,
    });
  });

  test("refuses a missed focus and lowers the class of a softer image", () => {
    expect(qualifyImage({ ...valid, pixelScaleArcsec: 0.78, fwhmArcsec: 7 }).blockers).toContain(
      "poor-fwhm",
    );
    expect(qualifyImage({ ...valid, pixelScaleArcsec: 0.6, fwhmArcsec: 4.5 }).resolutionClass).toBe(
      "detailed",
    );
  });
});
