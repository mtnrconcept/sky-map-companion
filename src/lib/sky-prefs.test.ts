import { expect, test } from "vitest";
import { parsePrefs } from "./sky-prefs";

test("réglages valides relus tels quels", () => {
  const prefs = {
    location: { name: "Sion", latitude: 46.23, longitude: 7.36, timeZone: "Europe/Zurich" },
    nightMode: true,
    showLines: false,
    showLabels: true,
    showDaylight: false,
  };
  expect(parsePrefs(JSON.stringify(prefs))).toEqual(prefs);
});

test.each([null, "", "{", "null", "42", "[]"])("réglages illisibles (%s) ignorés", (raw) => {
  expect(parsePrefs(raw)).toEqual({});
});

test("valeurs altérées écartées une à une", () => {
  expect(
    parsePrefs(
      JSON.stringify({
        location: { latitude: 120, longitude: 7 },
        nightMode: "oui",
        showLines: false,
      }),
    ),
  ).toEqual({ showLines: false });
  expect(
    parsePrefs(
      JSON.stringify({ location: { latitude: 1, longitude: 2, timeZone: "Mars/Olympus" } }),
    ),
  ).toEqual({ location: { name: "Lieu choisi", latitude: 1, longitude: 2, timeZone: undefined } });
});
