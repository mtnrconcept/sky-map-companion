/**
 * Moteur astronomique : temps sidéral, conversions de coordonnées,
 * positions du Soleil, de la Lune et des planètes (éléments orbitaux
 * keplériens et perturbations principales, méthode de Paul Schlyter), phases
 * lunaires, levers/couchers.
 * Précision vérifiée face à une éphéméride indépendante (voir astro.test.ts) :
 * moins de 5 minutes d'arc — largement suffisant pour pointer un instrument
 * amateur.
 */

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export interface GeoPosition {
  latitude: number;
  longitude: number;
}

export interface Equatorial {
  ra: number; // degrés
  dec: number; // degrés
  /**
   * Parallaxe horizontale en degrés, pour un astre assez proche pour que la
   * position de l'observateur sur Terre compte (la Lune : jusqu'à 1°).
   */
  parallax?: number;
}

export interface Horizontal {
  alt: number; // degrés au-dessus de l'horizon
  az: number; // degrés depuis le nord, sens horaire
}

const J2000 = 2451545;
const EARTH_RADIUS_KM = 6378.14;
/** Rotation de la Terre par rapport aux étoiles, en degrés par jour. */
const SIDEREAL_DEG_PER_DAY = 360.98564736629;

const rev = (x: number) => ((x % 360) + 360) % 360;
const sind = (x: number) => Math.sin(x * DEG);
const cosd = (x: number) => Math.cos(x * DEG);
const asind = (x: number) => Math.asin(Math.max(-1, Math.min(1, x))) * RAD;
const acosd = (x: number) => Math.acos(Math.max(-1, Math.min(1, x))) * RAD;
const atan2d = (y: number, x: number) => Math.atan2(y, x) * RAD;

/** Nombre de jours depuis le 0.0 janvier 2000 (échelle de Schlyter). */
export function dayNumber(date: Date): number {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const ut =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600 +
    date.getUTCMilliseconds() / 3600000;
  const t =
    367 * y -
    Math.floor((7 * (y + Math.floor((m + 9) / 12))) / 4) +
    Math.floor((275 * m) / 9) +
    d -
    730530;
  return t + ut / 24;
}

export function julianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Obliquité de l'écliptique en degrés. */
export function obliquity(d: number): number {
  return 23.4393 - 3.563e-7 * d;
}

/** Temps sidéral local en degrés (temps sidéral moyen de Greenwich, IAU 1982). */
export function localSiderealTime(date: Date, longitude: number): number {
  const days = julianDay(date) - J2000;
  const centuries = days / 36525;
  return rev(
    280.46061837 + SIDEREAL_DEG_PER_DAY * days + 0.000387933 * centuries * centuries + longitude,
  );
}

/**
 * Prépare le passage des coordonnées J2000 (catalogues) à celles de la date.
 * La précession déplace les étoiles d'environ 0,014° par an, soit 0,37° en 2026.
 */
export function precessionFromJ2000(date: Date): (eq: Equatorial) => Equatorial {
  const t = (julianDay(date) - J2000) / 36525;
  const zeta = (t * (2306.2181 + t * (0.30188 + t * 0.017998))) / 3600;
  const z = (t * (2306.2181 + t * (1.09468 + t * 0.018203))) / 3600;
  const theta = (t * (2004.3109 - t * (0.42665 + t * 0.041833))) / 3600;
  const cosTheta = cosd(theta);
  const sinTheta = sind(theta);
  return ({ ra, dec }) => {
    const a = cosd(dec) * sind(ra + zeta);
    const b = cosTheta * cosd(dec) * cosd(ra + zeta) - sinTheta * sind(dec);
    const c = sinTheta * cosd(dec) * cosd(ra + zeta) + cosTheta * sind(dec);
    return { ra: rev(atan2d(a, b) + z), dec: asind(c) };
  };
}

export function equatorialToHorizontal(eq: Equatorial, lst: number, latitude: number): Horizontal {
  const ha = rev(lst - eq.ra);
  const sinAlt = sind(eq.dec) * sind(latitude) + cosd(eq.dec) * cosd(latitude) * cosd(ha);
  const geocentricAlt = asind(sinAlt);
  const alt = eq.parallax ? geocentricAlt - eq.parallax * cosd(geocentricAlt) : geocentricAlt;
  const az = rev(
    atan2d(
      -sind(ha) * cosd(eq.dec),
      sind(eq.dec) * cosd(latitude) - cosd(eq.dec) * sind(latitude) * cosd(ha),
    ),
  );
  return { alt, az };
}

function eclipticToEquatorial(
  lon: number,
  lat: number,
  r: number,
  ecl: number,
): Equatorial & { distance: number } {
  const x = r * cosd(lon) * cosd(lat);
  const y = r * sind(lon) * cosd(lat);
  const z = r * sind(lat);
  const xe = x;
  const ye = y * cosd(ecl) - z * sind(ecl);
  const ze = y * sind(ecl) + z * cosd(ecl);
  return {
    ra: rev(atan2d(ye, xe)),
    dec: asind(ze / Math.sqrt(xe * xe + ye * ye + ze * ze)),
    distance: r,
  };
}

interface Elements {
  N: number;
  i: number;
  w: number;
  a: number;
  e: number;
  M: number;
}

const PLANET_ELEMENTS: Record<string, (d: number) => Elements> = {
  mercure: (d) => ({
    N: 48.3313 + 3.24587e-5 * d,
    i: 7.0047 + 5.0e-8 * d,
    w: 29.1241 + 1.01444e-5 * d,
    a: 0.387098,
    e: 0.205635 + 5.59e-10 * d,
    M: 168.6562 + 4.0923344368 * d,
  }),
  venus: (d) => ({
    N: 76.6799 + 2.4659e-5 * d,
    i: 3.3946 + 2.75e-8 * d,
    w: 54.891 + 1.38374e-5 * d,
    a: 0.72333,
    e: 0.006773 - 1.302e-9 * d,
    M: 48.0052 + 1.6021302244 * d,
  }),
  mars: (d) => ({
    N: 49.5574 + 2.11081e-5 * d,
    i: 1.8497 - 1.78e-8 * d,
    w: 286.5016 + 2.92961e-5 * d,
    a: 1.523688,
    e: 0.093405 + 2.516e-9 * d,
    M: 18.6021 + 0.5240207766 * d,
  }),
  jupiter: (d) => ({
    N: 100.4542 + 2.76854e-5 * d,
    i: 1.303 - 1.557e-7 * d,
    w: 273.8777 + 1.64505e-5 * d,
    a: 5.20256,
    e: 0.048498 + 4.469e-9 * d,
    M: 19.895 + 0.0830853001 * d,
  }),
  saturne: (d) => ({
    N: 113.6634 + 2.3898e-5 * d,
    i: 2.4886 - 1.081e-7 * d,
    w: 339.3939 + 2.97661e-5 * d,
    a: 9.55475,
    e: 0.055546 - 9.499e-9 * d,
    M: 316.967 + 0.0334442282 * d,
  }),
  uranus: (d) => ({
    N: 74.0005 + 1.3978e-5 * d,
    i: 0.7733 + 1.9e-8 * d,
    w: 96.6612 + 3.0565e-5 * d,
    a: 19.18171 - 1.55e-8 * d,
    e: 0.047318 + 7.45e-9 * d,
    M: 142.5905 + 0.011725806 * d,
  }),
  neptune: (d) => ({
    N: 131.7806 + 3.0173e-5 * d,
    i: 1.77 - 2.55e-7 * d,
    w: 272.8461 - 6.027e-6 * d,
    a: 30.05826 + 3.313e-8 * d,
    e: 0.008606 + 2.15e-9 * d,
    M: 260.2471 + 0.005995147 * d,
  }),
};

function eccentricAnomaly(M: number, e: number): number {
  let E = M + RAD * e * sind(M) * (1 + e * cosd(M));
  for (let k = 0; k < 12; k++) {
    const dE = (E - RAD * e * sind(E) - M) / (1 - e * cosd(E));
    E -= dE;
    if (Math.abs(dE) < 1e-8) break;
  }
  return E;
}

function heliocentric(el: Elements) {
  const E = eccentricAnomaly(rev(el.M), el.e);
  const xv = el.a * (cosd(E) - el.e);
  const yv = el.a * (Math.sqrt(1 - el.e * el.e) * sind(E));
  const v = atan2d(yv, xv);
  const r = Math.sqrt(xv * xv + yv * yv);
  const lon = v + el.w;
  const x = r * (cosd(el.N) * cosd(lon) - sind(el.N) * sind(lon) * cosd(el.i));
  const y = r * (sind(el.N) * cosd(lon) + cosd(el.N) * sind(lon) * cosd(el.i));
  const z = r * sind(lon) * sind(el.i);
  return { x, y, z, r };
}

export function sunPosition(date: Date): Equatorial & {
  distance: number;
  lon: number;
  x: number;
  y: number;
} {
  const d = dayNumber(date);
  const w = 282.9404 + 4.70935e-5 * d;
  const e = 0.016709 - 1.151e-9 * d;
  const M = rev(356.047 + 0.9856002585 * d);
  const E = M + RAD * e * sind(M) * (1 + e * cosd(M));
  const xv = cosd(E) - e;
  const yv = Math.sqrt(1 - e * e) * sind(E);
  const v = atan2d(yv, xv);
  const r = Math.sqrt(xv * xv + yv * yv);
  const lon = rev(v + w);
  const ecl = obliquity(d);
  const eq = eclipticToEquatorial(lon, 0, r, ecl);
  return {
    ...eq,
    lon,
    x: r * cosd(lon),
    y: r * sind(lon),
  };
}

export function moonPosition(date: Date): Equatorial & {
  distance: number;
  phase: number; // 0 = nouvelle lune, 0.5 = pleine lune
  illumination: number; // 0 → 1
} {
  const d = dayNumber(date);
  const N = rev(125.1228 - 0.0529538083 * d);
  const i = 5.1454;
  const w = rev(318.0634 + 0.1643573223 * d);
  const a = 60.2666;
  const e = 0.0549;
  const M = rev(115.3654 + 13.0649929509 * d);
  const { x, y, z } = heliocentric({ N, i, w, a, e, M });
  let lon = rev(atan2d(y, x));
  let lat = asind(z / Math.sqrt(x * x + y * y + z * z));
  let r = Math.sqrt(x * x + y * y + z * z);

  // Perturbations principales
  const sun = sunPosition(date);
  const Ms = rev(356.047 + 0.9856002585 * d);
  const Ls = rev(sun.lon);
  const Lm = rev(N + w + M);
  const D = rev(Lm - Ls);
  const F = rev(Lm - N);

  lon +=
    -1.274 * sind(M - 2 * D) +
    0.658 * sind(2 * D) -
    0.186 * sind(Ms) -
    0.059 * sind(2 * M - 2 * D) -
    0.057 * sind(M - 2 * D + Ms) +
    0.053 * sind(M + 2 * D) +
    0.046 * sind(2 * D - Ms) +
    0.041 * sind(M - Ms) -
    0.035 * sind(D) -
    0.031 * sind(M + Ms) -
    0.015 * sind(2 * F - 2 * D) +
    0.011 * sind(M - 4 * D);
  lat +=
    -0.173 * sind(F - 2 * D) -
    0.055 * sind(M - F - 2 * D) -
    0.046 * sind(M + F - 2 * D) +
    0.033 * sind(F + 2 * D) +
    0.017 * sind(2 * M + F);
  r += -0.58 * cosd(M - 2 * D) - 0.46 * cosd(2 * D);

  const ecl = obliquity(d);
  const eq = eclipticToEquatorial(rev(lon), lat, r, ecl);
  const elong = rev(lon - Ls);
  const phaseAngle = 180 - elong;
  const illumination = (1 + cosd(phaseAngle)) / 2;
  return {
    ra: eq.ra,
    dec: eq.dec,
    parallax: asind(1 / r),
    distance: r * EARTH_RADIUS_KM,
    phase: rev(elong) / 360,
    illumination,
  };
}

export function planetPosition(
  name: keyof typeof PLANET_ELEMENTS,
  date: Date,
): Equatorial & { lon: number; distance: number; magnitude: number } {
  const d = dayNumber(date);
  const el = PLANET_ELEMENTS[name]!(d);
  const p = perturbed(name, d, heliocentric({ ...el, M: rev(el.M) }));
  const sun = sunPosition(date);
  const x = p.x + sun.x;
  const y = p.y + sun.y;
  const z = p.z;
  const r = Math.sqrt(x * x + y * y + z * z);
  const lon = rev(atan2d(y, x));
  const lat = asind(z / r);
  const ecl = obliquity(d);
  const eq = eclipticToEquatorial(lon, lat, r, ecl);
  return {
    ra: eq.ra,
    dec: eq.dec,
    lon,
    distance: r,
    magnitude:
      approxMagnitude(name, p.r, r, sun.distance) +
      (name === "saturne" ? saturnRingMagnitude(d, lon, lat) : 0),
  };
}

/** Attractions mutuelles de Jupiter, Saturne et Uranus (jusqu'à 0,8°). */
function perturbed(name: string, d: number, p: ReturnType<typeof heliocentric>) {
  if (name !== "jupiter" && name !== "saturne" && name !== "uranus") return p;
  const mj = rev(PLANET_ELEMENTS["jupiter"]!(d).M);
  const ms = rev(PLANET_ELEMENTS["saturne"]!(d).M);
  const mu = rev(PLANET_ELEMENTS["uranus"]!(d).M);
  let lon = atan2d(p.y, p.x);
  let lat = asind(p.z / p.r);
  if (name === "jupiter") {
    lon +=
      -0.332 * sind(2 * mj - 5 * ms - 67.6) -
      0.056 * sind(2 * mj - 2 * ms + 21) +
      0.042 * sind(3 * mj - 5 * ms + 21) -
      0.036 * sind(mj - 2 * ms) +
      0.022 * cosd(mj - ms) +
      0.023 * sind(2 * mj - 3 * ms + 52) -
      0.016 * sind(mj - 5 * ms - 69);
  } else if (name === "saturne") {
    lon +=
      0.812 * sind(2 * mj - 5 * ms - 67.6) -
      0.229 * cosd(2 * mj - 4 * ms - 2) +
      0.119 * sind(mj - 2 * ms - 3) +
      0.046 * sind(2 * mj - 6 * ms - 69) +
      0.014 * sind(mj - 3 * ms + 32);
    lat += -0.02 * cosd(2 * mj - 4 * ms - 2) + 0.018 * sind(2 * mj - 6 * ms - 49);
  } else {
    lon +=
      0.04 * sind(ms - 2 * mu + 6) + 0.035 * sind(ms - 3 * mu + 33) - 0.015 * sind(mj - mu + 20);
  }
  return {
    x: p.r * cosd(lon) * cosd(lat),
    y: p.r * sind(lon) * cosd(lat),
    z: p.r * sind(lat),
    r: p.r,
  };
}

/** Éclat à 1 UA du Soleil et de la Terre, puis effet de la phase. */
const PLANET_MAGNITUDES: Record<string, { base: number; phase: (angle: number) => number }> = {
  mercure: { base: -0.36, phase: (fv) => 0.027 * fv + 2.2e-13 * fv ** 6 },
  venus: { base: -4.34, phase: (fv) => 0.013 * fv + 4.2e-7 * fv ** 3 },
  mars: { base: -1.51, phase: (fv) => 0.016 * fv },
  jupiter: { base: -9.25, phase: (fv) => 0.014 * fv },
  saturne: { base: -9, phase: (fv) => 0.044 * fv },
  uranus: { base: -7.15, phase: (fv) => 0.001 * fv },
  neptune: { base: -6.9, phase: (fv) => 0.001 * fv },
};

function approxMagnitude(
  name: string,
  helioDist: number,
  geoDist: number,
  sunDist: number,
): number {
  const cosPhase =
    (helioDist * helioDist + geoDist * geoDist - sunDist * sunDist) / (2 * helioDist * geoDist);
  const model = PLANET_MAGNITUDES[name];
  if (!model) return 0;
  return model.base + 5 * Math.log10(helioDist * geoDist) + model.phase(acosd(cosPhase));
}

/** Les anneaux de Saturne ajoutent jusqu'à une magnitude quand ils sont ouverts. */
function saturnRingMagnitude(d: number, geoLon: number, geoLat: number): number {
  const tilt = 28.06;
  const node = 169.51 + 3.82e-5 * d;
  const sinB = Math.abs(
    sind(geoLat) * cosd(tilt) - cosd(geoLat) * sind(tilt) * sind(geoLon - node),
  );
  return -2.6 * sinB + 1.2 * sinB * sinB;
}

export const PLANET_NAMES = [
  "mercure",
  "venus",
  "mars",
  "jupiter",
  "saturne",
  "uranus",
  "neptune",
] as const;

export type PlanetName = (typeof PLANET_NAMES)[number];

/** Altitude d'un objet à un instant donné, coordonnées de la date. */
export function altitudeAt(eq: Equatorial, date: Date, pos: GeoPosition): number {
  const lst = localSiderealTime(date, pos.longitude);
  return equatorialToHorizontal(eq, lst, pos.latitude).alt;
}

/** Hauteur du centre de l'astre à son lever, réfraction comprise. */
export const STAR_HORIZON = -0.567;
/** Même chose pour le Soleil et la Lune, dont le bord supérieur apparaît d'abord. */
export const DISC_HORIZON = -0.833;

const DAY_MS = 86_400_000;

/** Minuit du jour civil contenant `date`, dans le fuseau donné ou celui de l'appareil. */
export function startOfDay(date: Date, timeZone?: string): Date {
  if (!timeZone) {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    return start;
  }
  const offset = (at: Date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(at);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
      part("second"),
    );
    return wall - Math.floor(at.getTime() / 1000) * 1000;
  };
  const wall = date.getTime() + offset(date);
  const midnight = Math.floor(wall / DAY_MS) * DAY_MS;
  // Le décalage de minuit diffère de celui de `date` un jour de changement d'heure.
  const guess = new Date(midnight - offset(date));
  return new Date(midnight - offset(guess));
}

export interface RiseSet {
  rise: Date | null;
  set: Date | null;
  transit: Date | null;
  maxAltitude: number;
  alwaysUp: boolean;
  neverUp: boolean;
}

/**
 * Premiers lever, coucher et passage au méridien des 24 h qui suivent `start`.
 * Un objet fixe se calcule directement ; un astre mobile est échantillonné.
 */
export function riseSetTimes(
  eq: Equatorial | ((d: Date) => Equatorial),
  start: Date,
  pos: GeoPosition,
  horizon = STAR_HORIZON,
): RiseSet {
  return typeof eq === "function"
    ? movingRiseSet(eq, start, pos, horizon)
    : fixedRiseSet(eq, start, pos, horizon);
}

function fixedRiseSet(eq: Equatorial, start: Date, pos: GeoPosition, horizon: number): RiseSet {
  const lst = localSiderealTime(start, pos.longitude);
  /** Prochain instant où l'angle horaire de l'objet vaut `ha`. */
  const when = (ha: number) =>
    new Date(start.getTime() + (rev(eq.ra + ha - lst) / SIDEREAL_DEG_PER_DAY) * DAY_MS);
  const cosH0 =
    (sind(horizon) - sind(pos.latitude) * sind(eq.dec)) / (cosd(pos.latitude) * cosd(eq.dec));
  const crosses = Math.abs(cosH0) <= 1;
  const h0 = crosses ? acosd(cosH0) : 0;
  return {
    rise: crosses ? when(-h0) : null,
    set: crosses ? when(h0) : null,
    transit: when(0),
    maxAltitude: 90 - Math.abs(pos.latitude - eq.dec),
    alwaysUp: cosH0 < -1,
    neverUp: cosH0 > 1,
  };
}

function movingRiseSet(
  at: (d: Date) => Equatorial,
  start: Date,
  pos: GeoPosition,
  horizon: number,
): RiseSet {
  const stepMs = 10 * 60_000;
  const sample = (ms: number) => {
    const t = new Date(ms);
    const eq = at(t);
    const lst = localSiderealTime(t, pos.longitude);
    return {
      alt: equatorialToHorizontal(eq, lst, pos.latitude).alt,
      ha: rev(lst - eq.ra + 180) - 180,
    };
  };
  let rise: Date | null = null;
  let set: Date | null = null;
  let transit: Date | null = null;
  const t0 = start.getTime();
  let previous = sample(t0);
  let maxAltitude = previous.alt;
  let minAltitude = previous.alt;

  for (let ms = t0 + stepMs; ms <= t0 + DAY_MS; ms += stepMs) {
    const current = sample(ms);
    if (!rise && previous.alt < horizon && current.alt >= horizon) {
      rise = bisect(ms - stepMs, ms, (t) => sample(t).alt - horizon);
    }
    if (!set && previous.alt >= horizon && current.alt < horizon) {
      set = bisect(ms - stepMs, ms, (t) => horizon - sample(t).alt);
    }
    if (!transit && previous.ha < 0 && current.ha >= 0 && current.ha < 90) {
      transit = bisect(ms - stepMs, ms, (t) => sample(t).ha);
      maxAltitude = Math.max(maxAltitude, sample(transit.getTime()).alt);
    }
    maxAltitude = Math.max(maxAltitude, current.alt);
    minAltitude = Math.min(minAltitude, current.alt);
    previous = current;
  }

  return {
    rise,
    set,
    transit,
    maxAltitude,
    alwaysUp: minAltitude >= horizon,
    neverUp: maxAltitude < horizon,
  };
}

/** Instant où `f`, négative en `lo` et positive en `hi`, s'annule (à la seconde près). */
export function bisect(lo: number, hi: number, f: (ms: number) => number): Date {
  while (hi - lo > 1000) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return new Date((lo + hi) / 2);
}

export interface TwilightInfo {
  sunset: Date | null;
  sunrise: Date | null;
  nauticalDusk: Date | null;
  astronomicalDusk: Date | null;
  astronomicalDawn: Date | null;
}

/**
 * Crépuscules de la nuit en cours ou à venir, de midi solaire à midi solaire :
 * le coucher et l'aube renvoyés appartiennent toujours à la même nuit.
 */
export function twilight(date: Date, pos: GeoPosition): TwilightInfo {
  const solarShift = (pos.longitude / 360) * DAY_MS;
  const solarNoon =
    Math.floor((date.getTime() + solarShift - DAY_MS / 2) / DAY_MS) * DAY_MS +
    DAY_MS / 2 -
    solarShift;
  const start = new Date(solarNoon);
  const day = riseSetTimes(sunPosition, start, pos, DISC_HORIZON);
  const nautical = riseSetTimes(sunPosition, start, pos, -12);
  const astro = riseSetTimes(sunPosition, start, pos, -18);
  return {
    sunset: day.set,
    sunrise: day.rise,
    nauticalDusk: nautical.set,
    astronomicalDusk: astro.set,
    astronomicalDawn: astro.rise,
  };
}

export function moonPhaseName(phase: number): string {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.03 || p > 0.97) return "Nouvelle lune";
  if (p < 0.22) return "Premier croissant";
  if (p < 0.28) return "Premier quartier";
  if (p < 0.47) return "Gibbeuse croissante";
  if (p < 0.53) return "Pleine lune";
  if (p < 0.72) return "Gibbeuse décroissante";
  if (p < 0.78) return "Dernier quartier";
  return "Dernier croissant";
}

export function formatTime(d: Date | null, timeZone?: string): string {
  if (!d) return "—";
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone });
}

export function formatDegrees(v: number): string {
  return `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(1)}°`;
}

export function cardinalName(az: number): string {
  const names = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSO",
    "SO",
    "OSO",
    "O",
    "ONO",
    "NO",
    "NNO",
  ];
  return names[Math.round(rev(az) / 22.5) % 16]!;
}

const TOWARDS = [
  "vers le nord",
  "vers le nord-est",
  "vers l'est",
  "vers le sud-est",
  "vers le sud",
  "vers le sud-ouest",
  "vers l'ouest",
  "vers le nord-ouest",
];

export function towards(az: number): string {
  return TOWARDS[Math.round((((az % 360) + 360) % 360) / 45) % 8]!;
}
