import { describe, expect, it } from "vitest";
import { fitInside, MAX_PHOTO_BYTES, refusePhoto } from "./prepare-photo";

describe("préparation d'une photo", () => {
  it.each([
    [6000, 4000, { width: 2400, height: 1600 }],
    [1000, 3000, { width: 800, height: 2400 }],
    [800, 600, { width: 800, height: 600 }],
    [9000, 1, { width: 2400, height: 1 }],
  ])("ramène %i × %i dans le carré sans agrandir", (width, height, expected) => {
    expect(fitInside(width, height, 2400)).toEqual(expected);
  });

  it("n'accepte que des images courantes et de taille raisonnable", () => {
    expect(refusePhoto({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(refusePhoto({ type: "image/svg+xml", size: 1000 })).toMatch(/JPEG/);
    expect(refusePhoto({ type: "image/png", size: MAX_PHOTO_BYTES + 1 })).toMatch(/60 Mo/);
  });
});
