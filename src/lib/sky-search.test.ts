import { describe, expect, test } from "vitest";
import {
  DEFAULT_FILTERS,
  normalizeSearch,
  searchSky,
  tonightHighlights,
  type SearchFilters,
} from "./sky-search";

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const NIGHT = new Date("2026-12-26T21:00:00Z");
const NOON = new Date("2026-12-26T12:00:00Z");

const search = (filters: Partial<SearchFilters>, date = NIGHT) =>
  searchSky({ ...DEFAULT_FILTERS, ...filters }, date, PARIS, "Europe/Paris");
const first = (query: string) => search({ query })[0]?.key;

describe("recherche par nom ou désignation", () => {
  test.each([
    ["Galaxie d'Andromède", "dso:M31"],
    ["m31", "dso:M31"],
    ["M 31", "dso:M31"],
    ["messier 31", "dso:M31"],
    ["ngc224", "dso:M31"],
    ["NGC 224", "dso:M31"],
    ["m1", "dso:M1"],
    ["caldwell 14", "dso:C14"],
    ["oeil noir", "dso:M64"],
    ["saturne", "planet:saturne"],
    ["venus", "planet:venus"],
  ])("« %s » trouve %s en premier", (query, key) => {
    expect(first(query)).toBe(key);
  });

  test("sans accents, les objets portant le nom passent avant ceux de la constellation", () => {
    const keys = search({ query: "andromede" }).map((r) => r.key);
    expect(keys.slice(0, 3).sort()).toEqual(["dso:M110", "dso:M31", "dso:M32"]);
    expect(keys.length).toBeGreaterThan(3);
  });

  test("étoile par nom et par lettre grecque", () => {
    expect(search({ query: "vega" })[0]?.name).toBe("Vega");
    expect(search({ query: "alpha lyr" })[0]?.name).toBe("Vega");
  });

  test("constellation écrite avec des espaces ordinaires", () => {
    expect(search({ query: "grand chien" }).some((r) => r.name === "Sirius")).toBe(true);
  });

  test("requête sans rapport", () => {
    expect(search({ query: "zzzz" })).toEqual([]);
  });

  test("normalizeSearch", () => {
    expect(normalizeSearch("  L’Œil-noir, d’ÉTÉ ")).toBe("l oeil-noir d ete");
  });
});

describe("filtres", () => {
  test("tout le catalogue est rendu, sans plafond silencieux", () => {
    expect(search({}).length).toBeGreaterThan(600);
  });

  test("catégorie, magnitude, hauteur et constellation se cumulent", () => {
    const results = search({
      families: ["amas"],
      maxMagnitude: 6,
      minAltitude: 30,
      constellation: "Taureau",
    });
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) {
      expect(result.family).toBe("amas");
      expect(result.mag!).toBeLessThanOrEqual(6);
      expect(result.vis.altitude).toBeGreaterThanOrEqual(30);
      expect(result.constellation).toBe("Taureau");
    }
  });

  test("tris par magnitude et par nom", () => {
    const mags = search({ sort: "magnitude", families: ["etoile"] }).map((r) => r.mag!);
    expect(mags).toEqual([...mags].sort((a, b) => a - b));
    expect(search({ sort: "nom", families: ["planete"] }).map((r) => r.name)).toEqual([
      "Jupiter",
      "Mars",
      "Mercure",
      "Neptune",
      "Saturne",
      "Uranus",
      "Vénus",
    ]);
  });
});

describe("« visibles maintenant »", () => {
  test("de nuit, seulement des objets levés", () => {
    const results = search({ onlyVisible: true });
    expect(results.length).toBeGreaterThan(200);
    expect(results.every((r) => r.vis.altitude > 0)).toBe(true);
  });

  test("en plein jour, ni étoile ni galaxie", () => {
    const results = search({ onlyVisible: true }, NOON);
    expect(results.map((r) => r.kind)).toEqual(expect.arrayContaining(["sun"]));
    expect(results.some((r) => r.kind === "star" || r.kind === "dso")).toBe(false);
    expect(search({ query: "altair" }, NOON)[0]?.vis).toMatchObject({
      aboveHorizon: true,
      visible: false,
    });
  });
});

test("les conseils du soir respectent la limite et ne proposent jamais le Soleil", () => {
  expect(tonightHighlights(NIGHT, PARIS, 5)).toHaveLength(5);
  expect(tonightHighlights(NOON, PARIS, 12).some((r) => r.kind === "sun")).toBe(false);
});
