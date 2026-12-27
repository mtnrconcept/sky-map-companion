export interface ObservingLocation {
  name: string;
  latitude: number;
  longitude: number;
  /** Fuseau du lieu ; absent, les heures sont celles de l'appareil. */
  timeZone?: string | undefined;
}

export interface SkyPrefs {
  location: ObservingLocation;
  nightMode: boolean;
  showLines: boolean;
  showLabels: boolean;
  showDaylight: boolean;
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function isCoordinate(value: unknown, limit: 90 | 180): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}

function parseLocation(value: unknown): ObservingLocation | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, latitude, longitude, timeZone } = value as Record<string, unknown>;
  if (!isCoordinate(latitude, 90) || !isCoordinate(longitude, 180)) return null;
  return {
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "Lieu choisi",
    latitude,
    longitude,
    timeZone: typeof timeZone === "string" && isTimeZone(timeZone) ? timeZone : undefined,
  };
}

/** Lit les réglages enregistrés en écartant tout ce qui a été altéré ou vient d'une autre version. */
export function parsePrefs(raw: string | null): Partial<SkyPrefs> {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? "null");
  } catch {
    return {};
  }
  if (typeof stored !== "object" || stored === null) return {};
  const values = stored as Record<string, unknown>;
  const prefs: Partial<SkyPrefs> = {};
  const location = parseLocation(values["location"]);
  if (location) prefs.location = location;
  for (const key of ["nightMode", "showLines", "showLabels", "showDaylight"] as const) {
    const value = values[key];
    if (typeof value === "boolean") prefs[key] = value;
  }
  return prefs;
}
