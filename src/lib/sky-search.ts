import {
  deepSky,
  stars,
  constellationNames,
  TYPE_FAMILY,
  TYPE_LABELS,
  type Instrument,
} from "@/data/catalog";
import {
  dsoToSkyObject,
  hiddenByDaylight,
  objectRiseSet,
  skyAt,
  solarSystemObjects,
  starToSkyObject,
  sunAltitudeAt,
  type SkyObject,
} from "@/lib/sky-objects";
import {
  equatorialToHorizontal,
  localSiderealTime,
  startOfDay,
  cardinalName,
  type GeoPosition,
} from "@/lib/astro";

export type Family = "planete" | "lune" | "soleil" | "etoile" | "amas" | "nebuleuse" | "galaxie";

export const FAMILY_LABELS: Record<Family, string> = {
  planete: "Planètes",
  lune: "Lune",
  soleil: "Soleil",
  etoile: "Étoiles",
  amas: "Amas",
  nebuleuse: "Nébuleuses",
  galaxie: "Galaxies",
};

export interface CatalogEntry extends SkyObject {
  family: Family;
  typeLabel: string;
  /** Mots recherchables, sans accents ni majuscules. */
  search: string;
  /** Désignations de catalogue sans espaces : « m31 », « messier31 », « ngc224 ». */
  designations: string[];
}

/** « L’Étoile de Mer » → « l etoile de mer » */
export function normalizeSearch(text: string): string {
  return text
    .replace(/[œŒ]/g, "oe")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+-]+/gu, " ")
    .trim();
}

const compact = (text: string) => normalizeSearch(text).replaceAll(" ", "");

const CATALOG_NAMES: Record<string, string> = { M: "Messier", C: "Caldwell", Mel: "Melotte" };

function designationsOf(names: string[]): string[] {
  const all = names.flatMap((name) => {
    const [, prefix = "", number = ""] = /^([A-Za-z]+) ?(\d+)/.exec(name) ?? [];
    const longPrefix = CATALOG_NAMES[prefix];
    return [name, `${prefix}${number}`, longPrefix ? `${longPrefix}${number}` : ""];
  });
  return [...new Set(all.map(compact).filter(Boolean))];
}

const GREEK: Record<string, string> = {
  α: "alpha",
  β: "beta",
  γ: "gamma",
  δ: "delta",
  ε: "epsilon",
  ζ: "zeta",
  η: "eta",
  θ: "theta",
  ι: "iota",
  κ: "kappa",
  λ: "lambda",
  μ: "mu",
  ν: "nu",
  ξ: "xi",
  ο: "omicron",
  π: "pi",
  ρ: "rho",
  σ: "sigma",
  τ: "tau",
  υ: "upsilon",
  φ: "phi",
  χ: "chi",
  ψ: "psi",
  ω: "omega",
};

/** Catalogue statique (objets profonds + étoiles nommées). */
export const staticCatalog: CatalogEntry[] = [
  ...deepSky.map((o): CatalogEntry => {
    const s = dsoToSkyObject(o);
    const typeLabel = TYPE_LABELS[o.type] ?? "Objet du ciel profond";
    return {
      ...s,
      family: TYPE_FAMILY[o.type] ?? "nebuleuse",
      typeLabel,
      search: normalizeSearch(`${o.id} ${o.designation} ${o.name} ${s.constellation} ${typeLabel}`),
      designations: designationsOf([o.id, ...s.photoMatchTerms]),
    };
  }),
  ...stars.flatMap((star, index): CatalogEntry[] => {
    const s = star.n ? starToSkyObject(index) : null;
    if (!s) return [];
    const letter = GREEK[star.b.charAt(0)] ?? "";
    return [
      {
        ...s,
        family: "etoile",
        typeLabel: "Étoile",
        search: normalizeSearch(`${s.name} ${letter} ${star.c} ${s.constellation}`),
        designations: [],
      },
    ];
  }),
];

export function fullCatalog(date: Date): CatalogEntry[] {
  const solar = solarSystemObjects(date).map((o): CatalogEntry => ({
    ...o,
    family: o.kind === "planet" ? "planete" : o.kind === "moon" ? "lune" : "soleil",
    typeLabel: o.kind === "planet" ? "Planète" : o.kind === "moon" ? "Satellite" : "Étoile",
    search: normalizeSearch(o.kind === "planet" ? `${o.name} planete` : o.name),
    designations: [],
  }));
  return [...solar, ...staticCatalog];
}

/** Pertinence, de la meilleure à la moins bonne ; null = sans rapport. */
function matchRank(entry: CatalogEntry, query: string): 0 | 1 | 2 | null {
  const joined = query.replaceAll(" ", "");
  const name = normalizeSearch(entry.name);
  const words = query.split(" ");
  if (entry.designations.includes(joined) || name === query) return 0;
  if (words.every((word) => name.includes(word))) return 1;
  if (words.every((word) => entry.search.includes(word))) return 2;
  return entry.designations.some((designation) => designation.startsWith(joined)) ? 2 : null;
}

/** Objets dont le nom correspond, les plus pertinents puis les plus brillants d'abord. */
export function findByName(text: string, date: Date, limit: number): CatalogEntry[] {
  const query = normalizeSearch(text);
  if (!query) return [];
  return fullCatalog(date)
    .flatMap((entry) => {
      const rank = matchRank(entry, query);
      return rank === null ? [] : [{ entry, rank }];
    })
    .sort((a, b) => a.rank - b.rank || (a.entry.mag ?? 99) - (b.entry.mag ?? 99))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

export interface Visibility {
  altitude: number;
  azimuth: number;
  direction: string;
  aboveHorizon: boolean;
  /** Au-dessus de l'horizon et assez brillant pour la clarté du ciel. */
  visible: boolean;
  rise: Date | null;
  set: Date | null;
  transit: Date | null;
  maxAltitude: number;
  alwaysUp: boolean;
  neverUp: boolean;
}

/** Prépare le calcul de visibilité pour une date, un lieu et un fuseau horaire. */
export function visibilityAt(date: Date, pos: GeoPosition, timeZone?: string) {
  const lst = localSiderealTime(date, pos.longitude);
  const locate = skyAt(date);
  const dayStart = startOfDay(date, timeZone);
  const sunAltitude = sunAltitudeAt(date, pos);
  return (object: SkyObject): Visibility => {
    const { alt, az } = equatorialToHorizontal(locate(object), lst, pos.latitude);
    return {
      ...objectRiseSet(object, dayStart, pos),
      altitude: alt,
      azimuth: az,
      direction: cardinalName(az),
      aboveHorizon: alt > 0,
      visible: alt > 0 && !hiddenByDaylight(object, sunAltitude),
    };
  };
}

export interface SearchFilters {
  query: string;
  families: Family[];
  instruments: Instrument[];
  maxMagnitude: number;
  minAltitude: number;
  onlyVisible: boolean;
  constellation: string;
  sort: "nom" | "magnitude" | "hauteur";
}

export const DEFAULT_FILTERS: SearchFilters = {
  query: "",
  families: [],
  instruments: [],
  maxMagnitude: 14,
  minAltitude: 0,
  onlyVisible: false,
  constellation: "",
  sort: "hauteur",
};

export interface SearchResult extends CatalogEntry {
  vis: Visibility;
}

export function searchSky(
  filters: SearchFilters,
  date: Date,
  pos: GeoPosition,
  timeZone?: string,
): SearchResult[] {
  const query = normalizeSearch(filters.query);
  const visibility = visibilityAt(date, pos, timeZone);
  const out: { entry: SearchResult; rank: number }[] = [];
  for (const entry of fullCatalog(date)) {
    if (filters.families.length && !filters.families.includes(entry.family)) continue;
    if (filters.instruments.length && !filters.instruments.includes(entry.instrument)) continue;
    if (entry.mag !== null && entry.mag > filters.maxMagnitude) continue;
    if (filters.constellation && entry.constellation !== filters.constellation) continue;
    const rank = query ? matchRank(entry, query) : 0;
    if (rank === null) continue;
    const vis = visibility(entry);
    if (filters.onlyVisible && !vis.visible) continue;
    if (filters.minAltitude > 0 && vis.altitude < filters.minAltitude) continue;
    out.push({ entry: { ...entry, vis }, rank });
  }
  const compare = (a: SearchResult, b: SearchResult) => {
    if (filters.sort === "nom") return a.name.localeCompare(b.name, "fr", { numeric: true });
    if (filters.sort === "magnitude") return (a.mag ?? 99) - (b.mag ?? 99);
    return b.vis.altitude - a.vis.altitude;
  };
  return out.sort((a, b) => a.rank - b.rank || compare(a.entry, b.entry)).map((x) => x.entry);
}

export const constellationOptions = Array.from(new Set(Object.values(constellationNames))).sort(
  (a, b) => a.localeCompare(b, "fr"),
);

/** Sélection « ce soir » : les objets les plus hauts, les plus brillants, les planètes d'abord. */
export function tonightHighlights(
  date: Date,
  pos: GeoPosition,
  limit = 12,
  timeZone?: string,
): SearchResult[] {
  const results = searchSky(
    { ...DEFAULT_FILTERS, onlyVisible: true, maxMagnitude: 10 },
    date,
    pos,
    timeZone,
  );
  return results
    .filter((r) => r.kind !== "sun")
    .map((r) => ({
      r,
      score: r.vis.altitude / 90 - (r.mag ?? 8) / 20 + (r.family === "planete" ? 0.6 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.r);
}
