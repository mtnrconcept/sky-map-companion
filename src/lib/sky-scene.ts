import { constellations, deepSky, starColor, stars, TYPE_FAMILY } from "@/data/catalog";
import {
  dayNumber,
  DEG,
  equatorialToHorizontal,
  localSiderealTime,
  obliquity,
  precessionFromJ2000,
  RAD,
  type Equatorial,
  type GeoPosition,
} from "@/lib/astro";
import { findSkyObject, skyAt, solarSystemObjects, type ObjectKind } from "@/lib/sky-objects";
import { directionOf, type Direction } from "@/lib/sky-view";

interface Placed {
  direction: Direction;
  altitude: number;
}

export interface SceneStar extends Placed {
  key: string;
  name: string;
  magnitude: number;
  color: string;
}

export interface SceneDeepSky extends Placed {
  key: string;
  label: string;
  family: "nebuleuse" | "galaxie" | "amas";
  magnitude: number;
  sizeArcmin: number;
}

export interface SceneSolar extends Placed {
  key: string;
  name: string;
  kind: ObjectKind;
  magnitude: number;
}

/** Le ciel d'un lieu à un instant : tout est placé, il ne reste qu'à projeter. */
export interface SkyScene {
  sunAltitude: number;
  stars: SceneStar[];
  deepSky: SceneDeepSky[];
  solarSystem: SceneSolar[];
  constellations: (Placed & { name: string; lines: Direction[][] })[];
  ecliptic: Direction[];
}

export function buildSkyScene(date: Date, location: GeoPosition): SkyScene {
  const lst = localSiderealTime(date, location.longitude);
  const precess = precessionFromJ2000(date);
  const place = (eq: Equatorial): Placed => {
    const { alt, az } = equatorialToHorizontal(eq, lst, location.latitude);
    return { direction: directionOf(alt, az), altitude: alt };
  };
  const placeJ2000 = (ra: number, dec: number) => place(precess({ ra, dec }));

  const solarSystem = solarSystemObjects(date).map((object) => ({
    ...place(object),
    key: object.key,
    name: object.name,
    kind: object.kind,
    magnitude: object.mag ?? 3,
  }));

  const tilt = obliquity(dayNumber(date));
  const ecliptic = Array.from({ length: 181 }, (_, i) => {
    const lon = i * 2;
    const ra = Math.atan2(Math.cos(tilt * DEG) * Math.sin(lon * DEG), Math.cos(lon * DEG)) * RAD;
    const dec = Math.asin(Math.sin(tilt * DEG) * Math.sin(lon * DEG)) * RAD;
    return place({ ra, dec }).direction;
  });

  return {
    sunAltitude: solarSystem.find((object) => object.kind === "sun")!.altitude,
    solarSystem,
    ecliptic,
    stars: stars.map((star, index) => ({
      ...placeJ2000(star.r, star.d),
      key: `star:${index}`,
      name: star.n,
      magnitude: star.m,
      color: starColor(star.v),
    })),
    deepSky: deepSky.map((object) => ({
      ...placeJ2000(object.ra, object.dec),
      key: `dso:${object.id}`,
      label: object.id,
      family: TYPE_FAMILY[object.type] ?? "nebuleuse",
      magnitude: object.mag ?? 12,
      sizeArcmin: object.size || 8,
    })),
    constellations: constellations.map((constellation) => ({
      ...placeJ2000(constellation.r, constellation.d),
      name: constellation.n.toUpperCase(),
      lines: constellation.l.map((line) =>
        line.map(([ra = 0, dec = 0]) => placeJ2000(ra, dec).direction),
      ),
    })),
  };
}

/** Position d'un objet quelconque, y compris une étoile que la carte ne nomme pas. */
export function locateObject(key: string, date: Date, location: GeoPosition) {
  const object = findSkyObject(key, date);
  if (!object) return null;
  const lst = localSiderealTime(date, location.longitude);
  const { alt, az } = equatorialToHorizontal(skyAt(date)(object), lst, location.latitude);
  return { object, alt, az };
}

/** 0 en pleine nuit, 1 en plein jour. */
export function daylightAmount(sunAltitude: number): number {
  return Math.max(0, Math.min(1, (sunAltitude + 12) / 18));
}
