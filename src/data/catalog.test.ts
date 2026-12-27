import { expect, test } from "vitest";
import { constellationNames, constellations, deepSky, deepSkyById, stars } from "./catalog";

test("chaque objet et chaque étoile appartient à une constellation connue", () => {
  expect(deepSky.filter((o) => !constellationNames[o.con]).map((o) => o.id)).toEqual([]);
  expect(stars.filter((s) => !constellationNames[s.c])).toEqual([]);
});

test("objets autrefois rangés dans la constellation voisine", () => {
  const expected = { M3: "CVn", M16: "Ser", M33: "Tri", M50: "Mon", M83: "Hya", M87: "Vir" };
  for (const [id, constellation] of Object.entries(expected)) {
    expect(deepSkyById.get(id)?.con).toBe(constellation);
  }
});

test("textes en français courant, sans résidu d'import", () => {
  const texts = [
    ...constellations.map((c) => c.n),
    ...deepSky.flatMap((o) => [o.name, o.description]),
    ...stars.flatMap((s) => [s.n, s.b]),
  ];
  const faulty =
    /undefined|correspondante|[\u2000-\u200a]|\bde l’[^AEIOUYHÉÈÊŒaeiouyhéèêœ]|\bde la É/;
  expect(texts.filter((text) => faulty.test(text))).toEqual([]);
  const english = /\b(Cluster|Nebula|Galaxy|Veil|Sword|Bird|Star asterism|Christmas|Pearl)\b/;
  expect(deepSky.filter((o) => english.test(o.name)).map((o) => o.name)).toEqual([]);
});

test("coordonnées valides et identifiants uniques", () => {
  for (const { ra, dec } of [...deepSky, ...stars.map((s) => ({ ra: s.r, dec: s.d }))]) {
    expect(ra >= 0 && ra < 360 && Math.abs(dec) <= 90).toBe(true);
  }
  expect(deepSkyById.size).toBe(deepSky.length);
});
