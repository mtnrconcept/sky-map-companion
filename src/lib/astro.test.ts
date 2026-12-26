import { describe, expect, test } from "vitest";
import {
  altitudeAt,
  DISC_HORIZON,
  equatorialToHorizontal,
  formatTime,
  localSiderealTime,
  moonPosition,
  planetPosition,
  precessionFromJ2000,
  riseSetTimes,
  startOfDay,
  sunPosition,
  twilight,
  type Equatorial,
  type PlanetName,
} from "./astro";

const GENEVA = { latitude: 46.2044, longitude: 6.1432 };

/**
 * Valeurs calculées avec astropy 8 pour Genève, sans réfraction : positions
 * [ascension droite, déclinaison, hauteur, azimut] ; pour les étoiles, les deux
 * premières sont les coordonnées J2000 du catalogue.
 */
const REFERENCE = [
  {
    date: "2024-02-29T23:30:00Z",
    lst: 157.913,
    bodies: {
      sun: [342.345, -7.491, -51.1, 352.99],
      moon: [217.113, -16.921, 6.5, 124.03],
      mercure: [344.323, -8.526, -51.92, 349.69],
      venus: [319.143, -16.571, -56.51, 33.98],
      mars: [315.681, -17.96, -56.3, 40.45],
      jupiter: [39.176, 14.355, -8.24, 300.87],
      saturne: [342.063, -9.358, -52.98, 353.19],
      uranus: [47.208, 17.354, -1.05, 296.75],
      neptune: [357.492, -2.412, -42.99, 332.76],
    },
    stars: {
      Vega: [279.2347, 38.7837, 9.805, 42.393],
      Sirius: [101.2872, -16.7161, 9.164, 233.851],
    },
  },
  {
    date: "2026-08-12T17:46:00Z",
    lst: 233.836,
    bodies: {
      sun: [142.447, 14.801, 9.68, 281.33],
      moon: [142.824, 15.615, 9.54, 281.65],
      mercure: [127.631, 19.575, 3.43, 294.99],
      venus: [184.964, -3.386, 24.31, 235.6],
      mars: [91.001, 23.689, -12.42, 325.5],
      jupiter: [132.125, 18.338, 5.38, 291.0],
      saturne: [14.358, 3.34, -29.42, 46.78],
      uranus: [63.448, 21.039, -22.19, 350.31],
      neptune: [4.3, 0.335, -26.42, 58.16],
    },
    stars: {
      Vega: [279.2347, 38.7837, 56.049, 85.85],
      Sirius: [101.2872, -16.7161, -40.811, 290.53],
    },
  },
  {
    date: "2026-12-26T23:50:00Z",
    lst: 99.132,
    bodies: {
      sun: [275.685, -23.335, -66.96, 8.11],
      moon: [139.098, 16.312, 44.67, 118.63],
      mercure: [272.131, -24.766, -67.84, 17.06],
      venus: [227.069, -14.163, -36.1, 71.16],
      mars: [161.937, 11.008, 26.63, 102.38],
      jupiter: [149.242, 13.468, 36.85, 111.17],
      saturne: [8.481, 0.962, 0.24, 271.14],
      uranus: [60.419, 20.512, 49.35, 244.06],
      neptune: [2.083, -0.602, -5.31, 274.68],
    },
    stars: {
      Vega: [279.2347, 38.7837, -4.989, 359.747],
      Sirius: [101.2872, -16.7161, 27.012, 177.351],
    },
  },
  {
    date: "2027-07-15T04:10:00Z",
    lst: 1.44,
    bodies: {
      sun: [114.288, 21.561, 0.88, 59.0],
      moon: [252.217, -26.896, -32.76, 263.16],
      mercure: [92.123, 20.61, 14.26, 74.95],
      venus: [106.138, 23.028, 6.93, 63.73],
      mars: [180.13, 0.391, -43.39, 1.8],
      jupiter: [150.291, 13.094, -24.42, 33.59],
      saturne: [26.265, 8.209, 46.45, 142.91],
      uranus: [66.692, 21.606, 32.35, 91.77],
      neptune: [6.67, 1.337, 44.9, 172.61],
    },
    stars: {
      Vega: [279.2347, 38.7837, 31.854, 294.714],
      Sirius: [101.2872, -16.7161, -18.952, 94.703],
    },
  },
] as unknown as {
  date: string;
  lst: number;
  bodies: Record<string, [number, number, number, number]>;
  stars: Record<string, [number, number, number, number]>;
}[];

const angleGap = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

function position(name: string, date: Date): Equatorial {
  if (name === "sun") return sunPosition(date);
  if (name === "moon") return moonPosition(date);
  return planetPosition(name as PlanetName, date);
}

describe.each(REFERENCE)("ciel de Genève le $date", ({ date: iso, lst, bodies, stars }) => {
  const date = new Date(iso);
  const sidereal = localSiderealTime(date, GENEVA.longitude);

  test("temps sidéral juste à une minute d'arc près, à toute heure", () => {
    expect(angleGap(sidereal, lst)).toBeLessThan(1 / 60);
  });

  test.each(Object.entries(bodies))("position de %s", (name, [ra, dec, alt, az]) => {
    const tolerance = name === "moon" ? 0.1 : 0.05;
    const eq = position(name, date);
    expect(angleGap(eq.ra, ra) * Math.cos((dec * Math.PI) / 180)).toBeLessThan(tolerance);
    expect(Math.abs(eq.dec - dec)).toBeLessThan(tolerance);
    const local = equatorialToHorizontal(eq, sidereal, GENEVA.latitude);
    expect(Math.abs(local.alt - alt)).toBeLessThan(tolerance);
    expect(angleGap(local.az, az) * Math.cos((alt * Math.PI) / 180)).toBeLessThan(tolerance);
  });

  test.each(Object.entries(stars))("précession appliquée à %s", (_, [ra, dec, alt, az]) => {
    const local = equatorialToHorizontal(
      precessionFromJ2000(date)({ ra, dec }),
      sidereal,
      GENEVA.latitude,
    );
    expect(Math.abs(local.alt - alt)).toBeLessThan(0.02);
    expect(angleGap(local.az, az) * Math.cos((alt * Math.PI) / 180)).toBeLessThan(0.02);
  });
});

describe("levers et couchers", () => {
  /** Écart en minutes entre l'heure trouvée et l'heure de référence (UTC). */
  const minutesFrom = (found: Date | null, iso: string) =>
    Math.abs(found!.getTime() - Date.parse(iso)) / 60_000;

  test("Soleil et Lune à la minute près, Lune suivie dans sa course", () => {
    const start = new Date("2026-12-26T23:00:00Z");
    const sun = riseSetTimes(sunPosition, start, GENEVA, DISC_HORIZON);
    expect(minutesFrom(sun.rise, "2026-12-27T07:17:30Z")).toBeLessThan(1.5);
    expect(minutesFrom(sun.set, "2026-12-27T15:55:30Z")).toBeLessThan(1.5);
    const moon = riseSetTimes(moonPosition, start, GENEVA, DISC_HORIZON);
    expect(minutesFrom(moon.rise, "2026-12-27T20:26:30Z")).toBeLessThan(2);
    expect(minutesFrom(moon.set, "2026-12-27T09:50:30Z")).toBeLessThan(2);
    expect(moon.maxAltitude).toBeCloseTo(58.94, 0);
  });

  test("un objet fixe franchit l'horizon aux heures annoncées et culmine entre les deux", () => {
    const start = new Date("2026-12-26T23:00:00Z");
    const sirius = { ra: 101.6, dec: -16.75 };
    const { rise, set, transit, maxAltitude } = riseSetTimes(sirius, start, GENEVA);
    expect(altitudeAt(sirius, rise!, GENEVA)).toBeCloseTo(-0.567, 2);
    expect(altitudeAt(sirius, set!, GENEVA)).toBeCloseTo(-0.567, 2);
    expect(altitudeAt(sirius, transit!, GENEVA)).toBeCloseTo(maxAltitude, 3);
    for (const time of [rise!, set!, transit!]) {
      expect(time.getTime() - start.getTime()).toBeGreaterThanOrEqual(0);
      expect(time.getTime() - start.getTime()).toBeLessThanOrEqual(86_400_000);
    }
  });

  test("étoile circumpolaire et étoile invisible", () => {
    const start = new Date("2026-12-26T23:00:00Z");
    expect(riseSetTimes({ ra: 38, dec: 89 }, start, GENEVA)).toMatchObject({
      alwaysUp: true,
      rise: null,
      set: null,
    });
    expect(riseSetTimes({ ra: 187, dec: -63 }, start, GENEVA)).toMatchObject({
      neverUp: true,
      rise: null,
    });
  });
});

describe("twilight", () => {
  test("après minuit, l'aube annoncée est celle de la nuit en cours", () => {
    const evening = twilight(new Date("2026-12-26T20:00:00Z"), GENEVA);
    const night = twilight(new Date("2026-12-27T02:00:00Z"), GENEVA);
    expect(night.astronomicalDusk?.toISOString()).toBe(evening.astronomicalDusk?.toISOString());
    expect(evening.astronomicalDawn!.getTime()).toBeGreaterThan(
      evening.astronomicalDusk!.getTime(),
    );
    expect(evening.sunrise?.toISOString().slice(0, 16)).toBe("2026-12-27T07:17");
  });

  test("pas de nuit noire à Oslo en juin", () => {
    const oslo = twilight(new Date("2027-06-21T20:00:00Z"), { latitude: 59.9, longitude: 10.7 });
    expect(oslo.astronomicalDusk).toBeNull();
    expect(oslo.sunset).not.toBeNull();
  });
});

test("startOfDay suit le fuseau demandé, changements d'heure compris", () => {
  const start = (iso: string, zone: string) => startOfDay(new Date(iso), zone).toISOString();
  expect(start("2026-12-26T02:00:00Z", "America/New_York")).toBe("2026-12-25T05:00:00.000Z");
  expect(start("2026-03-29T10:00:00Z", "Europe/Zurich")).toBe("2026-03-28T23:00:00.000Z");
  expect(start("2026-10-25T10:00:00Z", "Europe/Zurich")).toBe("2026-10-24T22:00:00.000Z");
});

test("formatTime donne l'heure du fuseau de l'observateur", () => {
  expect(formatTime(new Date("2026-12-26T18:52:00Z"), "Europe/Zurich")).toBe("19:52");
});

test("éclat réaliste des planètes", () => {
  const magnitude = (name: PlanetName, iso: string) =>
    planetPosition(name, new Date(iso)).magnitude;
  expect(magnitude("venus", "2026-12-26T00:00:00Z")).toBeCloseTo(-4.5, 0);
  expect(magnitude("jupiter", "2027-02-11T00:00:00Z")).toBeCloseTo(-2.6, 0);
  // Anneaux ouverts : sans leur contribution, Saturne serait donnée à 0,9.
  expect(magnitude("saturne", "2032-12-24T00:00:00Z")).toBeCloseTo(-0.3, 0);
});
