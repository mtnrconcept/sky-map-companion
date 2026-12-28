import { z } from "zod";
import type { ObservingLocation } from "@/lib/sky-store";

/**
 * Villes de GeoNames (CC BY 4.0, https://www.geonames.org), de la plus peuplée
 * à la moins peuplée : plus de 100 000 habitants dans le monde, plus de 5 000
 * dans les pays francophones voisins. La recherche se fait dans le navigateur :
 * le lieu tapé n'est envoyé à personne.
 */
import citiesUrl from "./cities.json?url";

export type City = [name: string, country: string, latitude: number, longitude: number];

const citiesSchema = z.array(z.tuple([z.string(), z.string(), z.number(), z.number()]));

let cities: Promise<City[]> | null = null;

export function loadCities(): Promise<City[]> {
  cities ??= fetch(citiesUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`cities ${response.status}`);
      return response.json();
    })
    .then((data: unknown) => citiesSchema.parse(data))
    .catch((reason: unknown) => {
      // Une panne de réseau ne doit pas condamner les essais suivants.
      cities = null;
      throw reason;
    });
  return cities;
}

const simplify = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Les villes dont le nom commence par le texte passent avant les autres. */
export function searchCities(list: readonly City[], query: string, limit = 8): City[] {
  const wanted = simplify(query);
  if (wanted.length < 2) return [];
  const starting: City[] = [];
  const containing: City[] = [];
  for (const city of list) {
    const name = simplify(city[0]);
    if (name.startsWith(wanted)) starting.push(city);
    else if (name.includes(` ${wanted}`)) containing.push(city);
    if (starting.length === limit) break;
  }
  return [...starting, ...containing].slice(0, limit);
}

export function countryName(code: string): string {
  return new Intl.DisplayNames(["fr"], { type: "region" }).of(code) ?? code;
}

/** Lit des coordonnées tapées à la main, avec un point ou une virgule. */
export function parsePlace(
  name: string,
  latitude: string,
  longitude: string,
): ObservingLocation | null {
  const read = (text: string) =>
    text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", "."));
  const lat = read(latitude);
  const lon = read(longitude);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  return { name: name.trim() || "Mon lieu", latitude: lat, longitude: lon };
}
