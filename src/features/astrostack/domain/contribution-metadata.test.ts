import { describe, expect, test } from "vitest";
import {
  contributionMetadataSchema,
  failureMessage,
  frameFileProblem,
  MAX_FRAME_BYTES,
} from "./contribution-metadata";

describe("contributionMetadataSchema", () => {
  const base = { object_id: "M31", frame_type: "light", licence_code: "CC-BY-4.0" };
  test("métadonnées minimales acceptées", () => {
    expect(contributionMetadataSchema.safeParse(base).success).toBe(true);
  });
  test.each([
    { gain: 1.5 },
    { exposure_s: -3 },
    { focal_length_mm: 0 },
    { temperature_c: -300 },
    { gain: Number.NaN },
    { licence_code: "tous droits réservés" },
  ])("refuse %o", (change) => {
    expect(contributionMetadataSchema.safeParse({ ...base, ...change }).success).toBe(false);
  });
});

test.each([
  ["m31.FITS", 10, null],
  ["archive.zip", 10, "archive.zip : format non pris en charge."],
  ["sans-extension", 10, "sans-extension : format non pris en charge."],
  ["vide.nef", 0, "vide.nef : fichier vide."],
  ["enorme.nef", MAX_FRAME_BYTES + 1, "enorme.nef : plus de 5 Gio."],
])("fichier %s", (name, size, problem) => {
  expect(frameFileProblem({ name, size })).toBe(problem);
});

test("failureMessage reste lisible et ne reprend jamais un texte arbitraire", () => {
  expect(failureMessage("CALLEDPROCESSERROR")).toContain("position du champ");
  expect(failureMessage("<b>X</b>")).toBe("L'analyse a échoué : code bXb.");
  expect(failureMessage(null)).toBe("L'analyse a échoué.");
});
