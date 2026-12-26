import {
  bisect,
  moonPosition,
  planetPosition,
  startOfDay,
  sunPosition,
  PLANET_NAMES,
  DEG,
  RAD,
  type PlanetName,
} from "@/lib/astro";

export type EventKind = "lune" | "planete" | "conjonction" | "meteores" | "saison";

export interface SkyEvent {
  id: string;
  date: Date;
  kind: EventKind;
  title: string;
  detail: string;
  /** 1 = spectaculaire, 3 = discret */
  rank: 1 | 2 | 3;
}

const PLANET_LABELS: Record<PlanetName, string> = {
  mercure: "Mercure",
  venus: "Vénus",
  mars: "Mars",
  jupiter: "Jupiter",
  saturne: "Saturne",
  uranus: "Uranus",
  neptune: "Neptune",
};

function separation(a: { ra: number; dec: number }, b: { ra: number; dec: number }): number {
  const d =
    Math.sin(a.dec * DEG) * Math.sin(b.dec * DEG) +
    Math.cos(a.dec * DEG) * Math.cos(b.dec * DEG) * Math.cos((a.ra - b.ra) * DEG);
  return Math.acos(Math.max(-1, Math.min(1, d))) * RAD;
}

const SHOWERS: { name: string; month: number; day: number; zhr: number; detail: string }[] = [
  {
    name: "Quadrantides",
    month: 1,
    day: 3,
    zhr: 110,
    detail: "Pic bref de quelques heures, radiant dans le Bouvier.",
  },
  {
    name: "Lyrides",
    month: 4,
    day: 22,
    zhr: 18,
    detail: "Météores rapides issus de la comète Thatcher.",
  },
  {
    name: "Êta Aquarides",
    month: 5,
    day: 6,
    zhr: 50,
    detail: "Poussières de la comète de Halley, meilleures avant l'aube.",
  },
  {
    name: "Delta Aquarides",
    month: 7,
    day: 30,
    zhr: 25,
    detail: "Longue activité estivale, radiant bas au sud.",
  },
  {
    name: "Perséides",
    month: 8,
    day: 12,
    zhr: 100,
    detail: "La pluie la plus populaire de l'été, radiant dans Persée.",
  },
  {
    name: "Draconides",
    month: 10,
    day: 8,
    zhr: 10,
    detail: "Observables dès le début de soirée, parfois en sursaut.",
  },
  {
    name: "Orionides",
    month: 10,
    day: 21,
    zhr: 20,
    detail: "Seconde pluie issue de la comète de Halley.",
  },
  {
    name: "Léonides",
    month: 11,
    day: 17,
    zhr: 15,
    detail: "Météores très rapides, tempêtes historiques tous les 33 ans.",
  },
  {
    name: "Géminides",
    month: 12,
    day: 14,
    zhr: 150,
    detail: "La plus riche de l'année, météores lents et colorés.",
  },
  {
    name: "Ursides",
    month: 12,
    day: 22,
    zhr: 10,
    detail: "Petite pluie discrète autour du solstice.",
  },
];

const PHASES = [
  {
    phase: 0,
    title: "Nouvelle lune",
    detail: "Ciel le plus sombre du mois : idéal pour le ciel profond.",
    rank: 1,
  },
  {
    phase: 0.25,
    title: "Premier quartier",
    detail:
      "Lune visible en soirée, couchée vers minuit : les cratères sont en plein relief le long du terminateur.",
    rank: 3,
  },
  {
    phase: 0.5,
    title: "Pleine lune",
    detail:
      "Lune très lumineuse toute la nuit : choisissez les planètes et les étoiles doubles plutôt que le ciel profond.",
    rank: 1,
  },
  {
    phase: 0.75,
    title: "Dernier quartier",
    detail: "La Lune ne se lève que vers minuit : la première moitié de la nuit reste sombre.",
    rank: 3,
  },
] as const;

const SEASONS = [
  {
    longitude: 0,
    title: "Équinoxe de printemps",
    detail: "Le jour et la nuit ont la même durée ; les nuits raccourcissent.",
  },
  {
    longitude: 90,
    title: "Solstice d'été",
    detail: "Nuit la plus courte de l'année dans l'hémisphère nord.",
  },
  {
    longitude: 180,
    title: "Équinoxe d'automne",
    detail: "Le jour et la nuit ont la même durée ; les nuits rallongent.",
  },
  {
    longitude: 270,
    title: "Solstice d'hiver",
    detail: "Nuit la plus longue de l'année dans l'hémisphère nord.",
  },
] as const;

const OUTER_PLANETS = ["mars", "jupiter", "saturne", "uranus", "neptune"] as const;
const INNER_PLANETS = ["mercure", "venus"] as const;

const HOUR = 3_600_000;
const STEP = 6 * HOUR;
/** Plus près du Soleil, chercher l'astre serait inutile et dangereux pour les yeux. */
const MIN_SUN_DISTANCE = 12;

/** Écart signé à un angle cible, entre −180 et 180. */
const offsetFrom = (angle: number, target: number) =>
  ((((angle - target + 180) % 360) + 360) % 360) - 180;

/** Événements astronomiques à venir sur `days` jours, dans l'ordre. */
export function upcomingEvents(from: Date, days = 120, timeZone?: string): SkyEvent[] {
  const events: SkyEvent[] = [];
  const start = from.getTime();
  const end = start + days * 86_400_000;
  const push = (id: string, event: Omit<SkyEvent, "id">) => {
    const ms = event.date.getTime();
    if (ms >= start && ms <= end)
      events.push({ ...event, id: `${id}-${event.date.toISOString().slice(0, 10)}` });
  };
  /** Instant où l'écart à la cible passe par zéro dans l'intervalle, s'il y passe. */
  const crossing = (lo: number, hi: number, offset: (ms: number) => number): Date | null => {
    const before = offset(lo);
    const after = offset(hi);
    return before < 0 && after >= 0 && after - before < 90 ? bisect(lo, hi, offset) : null;
  };

  const sunLon = (ms: number) => sunPosition(new Date(ms)).lon;
  const phaseAngle = (ms: number) => moonPosition(new Date(ms)).phase * 360;
  const planetLon = (planet: PlanetName, ms: number) => planetPosition(planet, new Date(ms)).lon;

  let previous = snapshot(start - STEP);
  let current = snapshot(start);
  for (let ms = start; ms <= end; ms += STEP) {
    const next = snapshot(ms + STEP);

    for (const { phase, title, detail, rank } of PHASES) {
      const date = crossing(ms, ms + STEP, (t) => offsetFrom(phaseAngle(t), phase * 360));
      if (date) push(`moon-${title}`, { date, kind: "lune", title, detail, rank });
    }

    for (const { longitude, title, detail } of SEASONS) {
      const date = crossing(ms, ms + STEP, (t) => offsetFrom(sunLon(t), longitude));
      if (date) push(`season-${longitude}`, { date, kind: "saison", title, detail, rank: 3 });
    }

    // Vue de la Terre, la planète passe à l'opposé du Soleil : l'écart de
    // longitude décroît jusqu'à 180° puis en dessous.
    for (const planet of OUTER_PLANETS) {
      const date = crossing(
        ms,
        ms + STEP,
        (t) => -offsetFrom(planetLon(planet, t) - sunLon(t), 180),
      );
      if (!date) continue;
      push(`opp-${planet}`, {
        date,
        kind: "planete",
        title: `Opposition ${planet === "uranus" ? "d'" : "de "}${PLANET_LABELS[planet]}`,
        detail: `${PLANET_LABELS[planet]} est au plus près de la Terre et visible toute la nuit : la meilleure période pour l'observer.`,
        rank: 1,
      });
    }

    for (const planet of INNER_PLANETS) {
      const elongation = (snap: Snap) => separation(snap.sun, snap[planet]);
      if (elongation(current) < elongation(previous) || elongation(current) < elongation(next)) {
        continue;
      }
      const date = extremum(ms - STEP, ms + STEP, (t) => {
        const snap = snapshot(t);
        return -separation(snap.sun, snap[planet]);
      });
      const angle = separation(snapshot(date.getTime()).sun, snapshot(date.getTime())[planet]);
      if (angle < MIN_SUN_DISTANCE) continue;
      const evening = offsetFrom(planetLon(planet, date.getTime()) - sunLon(date.getTime()), 0) > 0;
      push(`elong-${planet}`, {
        date,
        kind: "planete",
        title: `${PLANET_LABELS[planet]} au plus loin du Soleil`,
        detail: `Élongation maximale de ${angle.toFixed(0)}° : à chercher ${
          evening ? "à l'ouest après le coucher" : "à l'est avant le lever"
        } du Soleil, une fois celui-ci sous l'horizon.`,
        rank: 2,
      });
    }

    for (const [i, a] of BODIES.entries()) {
      for (const b of BODIES.slice(i + 1)) {
        const gap = (snap: Snap) => separation(snap[a], snap[b]);
        const now = gap(current);
        if (now > 6 || now > gap(previous) || now >= gap(next)) continue;
        const date = extremum(ms - STEP, ms + STEP, (t) => gap(snapshot(t)));
        const closest = snapshot(date.getTime());
        const angle = gap(closest);
        const sunDistance = Math.min(
          separation(closest.sun, closest[a]),
          separation(closest.sun, closest[b]),
        );
        if (angle > 3 || sunDistance < MIN_SUN_DISTANCE) continue;
        push(`conj-${a}-${b}`, {
          date,
          kind: "conjonction",
          title: `Rapprochement ${BODY_LABELS[a]} – ${BODY_LABELS[b]}`,
          detail: `Séparation minimale d'environ ${angle.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}° : les deux astres tiennent dans le même champ de jumelles.${
            sunDistance < 30
              ? " Le Soleil est proche : attendez qu'il soit sous l'horizon avant de sortir un instrument."
              : ""
          }`,
          rank: angle < 1 ? 1 : 2,
        });
      }
    }

    previous = current;
    current = next;
  }

  const year = from.getUTCFullYear();
  for (const y of [year, year + 1]) {
    for (const s of SHOWERS) {
      const day = startOfDay(new Date(Date.UTC(y, s.month - 1, s.day, 12)), timeZone);
      const date = new Date(day.getTime() + 2 * HOUR);
      const moonlight = Math.round(moonPosition(date).illumination * 100);
      push(`shower-${s.name}`, {
        date,
        kind: "meteores",
        title: `Maximum des ${s.name}`,
        detail: `${s.detail} Jusqu'à ${s.zhr} météores par heure sous un ciel parfait. Lune éclairée à ${moonlight} %${moonlight > 60 ? " : elle masquera les plus faibles." : "."}`,
        rank: s.zhr >= 80 ? 1 : 2,
      });
    }
  }

  return events.sort((a, b) => a.date.getTime() - b.date.getTime());
}

const BODIES = ["lune", ...PLANET_NAMES] as const;
type Body = (typeof BODIES)[number];
const BODY_LABELS: Record<Body, string> = { lune: "Lune", ...PLANET_LABELS };

type Snap = Record<Body | "sun", { ra: number; dec: number }>;

function snapshot(ms: number): Snap {
  const date = new Date(ms);
  const planet = (name: PlanetName) => planetPosition(name, date);
  return {
    sun: sunPosition(date),
    lune: moonPosition(date),
    mercure: planet("mercure"),
    venus: planet("venus"),
    mars: planet("mars"),
    jupiter: planet("jupiter"),
    saturne: planet("saturne"),
    uranus: planet("uranus"),
    neptune: planet("neptune"),
  };
}

/** Minimum de `f` entre deux instants, à la minute près. */
function extremum(lo: number, hi: number, f: (ms: number) => number): Date {
  while (hi - lo > 60_000) {
    const third = (hi - lo) / 3;
    if (f(lo + third) < f(hi - third)) hi -= third;
    else lo += third;
  }
  return new Date((lo + hi) / 2);
}

export const EVENT_LABELS: Record<EventKind, string> = {
  lune: "Lune",
  planete: "Planètes",
  conjonction: "Rapprochements",
  meteores: "Étoiles filantes",
  saison: "Saisons",
};
