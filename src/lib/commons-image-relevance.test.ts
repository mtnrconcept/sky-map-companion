import { describe, expect, test } from "vitest";
import {
  commonsPhotoMatchesObject,
  isAllowedCommonsAssetUrl,
  resizeCommonsThumb,
} from "./commons-image-relevance";

describe("Wikimedia object image relevance", () => {
  test("accepts compact and spaced catalog identifiers", () => {
    expect(
      commonsPhotoMatchesObject("Veil Nebula - NGC6960.jpg", "Western Veil Nebula", [
        "C34",
        "NGC 6960",
      ]),
    ).toBe(true);
    expect(commonsPhotoMatchesObject("M31 Andromeda Galaxy.jpg", "", ["M31", "NGC 224"])).toBe(
      true,
    );
  });

  test.each([
    ["M101 Pinwheel Galaxy.jpg", "M1", false],
    ["NGC 70 group.jpg", "NGC 7", false],
    ["NGC 7000.jpg", "NGC 700", false],
    ["Messier 1 Crab.jpg", "M1", true],
    ["Hubble M1.jpg", "M1", true],
    ["M 001.jpg", "M1", true],
    ["ESO-NGC253.jpg", "NGC 253", true],
  ])("%s identifies %s: %s", (title, term, expected) => {
    expect(commonsPhotoMatchesObject(title, "", [term])).toBe(expected);
  });

  test("resizes thumbnails and leaves originals untouched", () => {
    const base = "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/98/A_12px-b.jpg";
    expect(resizeCommonsThumb(`${base}/1920px-A_12px-b.jpg?utm_source=x`, 330)).toBe(
      `${base}/330px-A_12px-b.jpg?utm_source=x`,
    );
    expect(resizeCommonsThumb("https://x/thumb/a.tif/lossy-page1-1920px-a.tif.jpg", 500)).toBe(
      "https://x/thumb/a.tif/lossy-page1-500px-a.tif.jpg",
    );
    const original = "https://upload.wikimedia.org/wikipedia/commons/9/98/A.jpg";
    expect(resizeCommonsThumb(original, 330)).toBe(original);
  });

  test("rejects an unrelated astronomical image", () => {
    expect(
      commonsPhotoMatchesObject("Orion Nebula M42.jpg", "Deep-sky photograph", ["NGC 6960", "C34"]),
    ).toBe(false);
  });

  test("rejects charts and diagrams even when the identifier matches", () => {
    expect(commonsPhotoMatchesObject("NGC 6960 finder chart.png", "Star chart", ["NGC 6960"])).toBe(
      false,
    );
  });

  test("requires official Wikimedia Commons asset origins", () => {
    expect(isAllowedCommonsAssetUrl("https://upload.wikimedia.org/example.jpg", "image")).toBe(
      true,
    );
    expect(
      isAllowedCommonsAssetUrl("https://commons.wikimedia.org/wiki/File:Example.jpg", "page"),
    ).toBe(true);
    expect(isAllowedCommonsAssetUrl("https://thumb.wikimedia.org/example.jpg", "image")).toBe(true);
    expect(isAllowedCommonsAssetUrl("https://example.com/example.jpg", "image")).toBe(false);
    expect(isAllowedCommonsAssetUrl("javascript:alert(1)", "page")).toBe(false);
  });
});
