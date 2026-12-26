import { describe, expect, it } from "vitest";
import {
  DEFAULT_HIPS_SURVEY_ID,
  DSS2_PUBLIC_HIPS_URL,
  canonicalHipsSurveyId,
  getHipsSurvey,
  hipsServiceUrlForSurvey,
  HIPS_SURVEYS,
  mocUrlForSurvey,
  surveyForLayer,
} from "./hips-surveys";
import { DEEP_SLOTS, isPictureSlot, LAYER_ORDER } from "./layer-plan";

const DSS2_ID = "CDS/P/DSS2/color";

describe("HiPS survey registry", () => {
  it("keeps stable unique public survey identifiers", () => {
    const identifiers = HIPS_SURVEYS.map((survey) => survey.id);
    expect(new Set(identifiers).size).toBe(identifiers.length);
    expect(identifiers).toContain("CDS/P/DSS2/color");
    expect(identifiers).toContain("CDS/P/PanSTARRS/DR1/color-i-r-g");
    expect(identifiers).toContain("CDS/P/DESI-Legacy-Surveys/DR10/color");
    expect(identifiers).toContain("CDS/P/Euclid/Q1/color");
    expect(identifiers).toContain("CDS/P/HST/color");
    expect(identifiers).toContain("CDS/P/HST/PHAT/color");
    expect(identifiers).toContain("CDS/P/2MASS/color");
  });

  it("preserves the manual default while using optical DSS2 as the all-sky base", () => {
    expect(DEFAULT_HIPS_SURVEY_ID).toBe("CDS/P/PanSTARRS/DR1/color-i-r-g");
    expect(surveyForLayer("dss2")?.id).toBe(DSS2_ID);
    expect(getHipsSurvey("unknown").id).toBe(DEFAULT_HIPS_SURVEY_ID);
  });

  it("maps the SDK's P/DSS2/color default to a real absolute HiPS mirror", () => {
    expect(canonicalHipsSurveyId("P/DSS2/color")).toBe(DSS2_ID);
    expect(hipsServiceUrlForSurvey("P/DSS2/color")).toBe(DSS2_PUBLIC_HIPS_URL);
    expect(hipsServiceUrlForSurvey(DSS2_ID)).toBe(DSS2_PUBLIC_HIPS_URL);
    expect(getHipsSurvey("P/DSS2/color").id).toBe(DSS2_ID);
    expect(hipsServiceUrlForSurvey("https://example.test/custom-hips")).toBe(
      "https://example.test/custom-hips",
    );
  });

  it("gives each public layer of the map exactly one survey", () => {
    const slots = HIPS_SURVEYS.flatMap((survey) => survey.layerSlot ?? []);
    expect(new Set(slots).size).toBe(slots.length);
    expect([...slots].sort()).toEqual(
      LAYER_ORDER.filter(
        (slot) =>
          !slot.startsWith("sky-map") &&
          slot !== "dss2-sharp" &&
          slot !== "deep" &&
          !isPictureSlot(slot),
      ).sort(),
    );
  });

  it("keeps the Hubble patchwork for comparison only", () => {
    expect(getHipsSurvey("CDS/P/HST/color").layerSlot).toBeUndefined();
  });

  it("reads the surveys laid under the pictures in the format they are published in", () => {
    expect(surveyForLayer("patch-north")?.extension).toBe("jpg");
    expect(surveyForLayer("patch-south")?.extension).toBeUndefined();
    expect(surveyForLayer("patch-sloan")?.extension).toBe("jpg");
  });

  it("credits every deep survey, as its licence requires", () => {
    for (const slot of DEEP_SLOTS.filter((name) => !isPictureSlot(name))) {
      const survey = surveyForLayer(slot);
      expect(survey?.credit?.text).toBeTruthy();
      expect(survey?.credit?.url).toMatch(/^https:\/\//);
    }
  });

  it("builds a CDS MocServer URL without trusting raw query fragments", () => {
    expect(mocUrlForSurvey("CDS/P/HST/PHAT/color")).toContain(
      "ID=CDS%2FP%2FHST%2FPHAT%2Fcolor&get=smoc",
    );
  });
});
