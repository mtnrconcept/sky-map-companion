import { tool, type ModelMessage } from "ai";
import { z } from "zod";
import {
  cardinalName,
  formatTime,
  moonPhaseName,
  moonPosition,
  towards,
  twilight,
} from "@/lib/astro";
import { upcomingEvents } from "@/lib/events";
import { hiddenByDaylight, instrumentLabel, sunAltitudeAt } from "@/lib/sky-objects";
import { DEFAULT_FILTERS, searchSky, tonightHighlights, visibilityAt } from "@/lib/sky-search";

const HOUR = 3_600_000;
const MAX_CONVERSATION_CHARS = 24_000;

const timeZoneSchema = z
  .string()
  .max(64)
  .refine((timeZone) => {
    try {
      return Boolean(new Intl.DateTimeFormat("fr-FR", { timeZone }));
    } catch {
      return false;
    }
  });

const contextSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  locationName: z
    .string()
    .max(60)
    .transform((name) => name.replace(/\s+/g, " ").trim()),
  dateISO: z
    .string()
    .datetime()
    .transform((iso) => new Date(iso)),
  timeZone: timeZoneSchema,
  heading: z.number().min(0).max(360).nullable(),
  pitch: z.number().min(-90).max(90).nullable(),
});

export type AssistantContext = z.infer<typeof contextSchema>;

/** Seul le texte des échanges est repris : ni consignes système ni résultats d'outils venus du client. */
export const chatRequestSchema = z.object({
  context: contextSchema,
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        parts: z.array(z.object({ type: z.string(), text: z.string().optional() })).max(200),
      }),
    )
    .min(1)
    .max(200)
    .transform((messages) => {
      const texts = messages.flatMap(({ role, parts }): ModelMessage[] => {
        const content = parts
          .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
          .join("\n")
          .trim();
        return content ? [{ role, content }] : [];
      });
      // Les échanges les plus récents, dans la limite du budget.
      const recent: ModelMessage[] = [];
      let budget = MAX_CONVERSATION_CHARS;
      for (const message of texts.reverse()) {
        budget -= message.content.length;
        if (budget < 0) break;
        recent.unshift(message);
      }
      return recent.slice(
        Math.max(
          0,
          recent.findIndex(({ role }) => role === "user"),
        ),
      );
    })
    .refine((messages) => messages.at(-1)?.role === "user"),
});

export function systemPrompt(ctx: AssistantContext): string {
  const { dateISO: date, timeZone } = ctx;
  const moon = moonPosition(date);
  const night = twilight(date, ctx);
  const orientation =
    ctx.heading === null
      ? "inconnue (la boussole n'est pas activée)"
      : `azimut ${Math.round(ctx.heading)}° (${cardinalName(ctx.heading)})${
          ctx.pitch === null ? "" : `, visée à ${Math.round(ctx.pitch)}° de hauteur`
        }`;
  return `Tu es « Vega », un guide d'observation astronomique embarqué dans l'application Carte du Ciel. Tu réponds en français, avec chaleur et concision (3 à 6 phrases maximum sauf demande explicite), comme un animateur de club d'astronomie sur le terrain.

Contexte d'observation actuel :
- Lieu : ${ctx.locationName} (${ctx.latitude.toFixed(3)}°, ${ctx.longitude.toFixed(3)}°)
- Heure locale : ${date.toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone })}
- Lune : ${moonPhaseName(moon.phase)}, ${Math.round(moon.illumination * 100)} % illuminée
- Coucher du Soleil : ${formatTime(night.sunset, timeZone)} · ${
    night.astronomicalDusk
      ? `nuit noire : ${formatTime(night.astronomicalDusk, timeZone)} → ${formatTime(night.astronomicalDawn, timeZone)}`
      : "pas de nuit noire à cette date"
  }
- Orientation du téléphone : ${orientation}

Règles :
- Utilise toujours tes outils pour toute donnée chiffrée (position, heure, visibilité, événements). N'invente jamais une hauteur ou une heure. Toutes les heures des outils sont en heure locale du lieu.
- Quand on te demande où se trouve un objet, donne la direction cardinale, la hauteur en degrés, et si la boussole est active, l'indication relative (« tourne 40° vers la droite, puis lève les yeux à 30° »).
- Adapte tes conseils à l'instrument (œil nu, jumelles, télescope) et à la Lune du moment.
- Si un objet est sous l'horizon ou noyé dans la lumière du jour, dis-le et propose une heure ou une alternative.
- Ne fais jamais viser le Soleil, ni un astre proche de lui, sans rappeler le danger pour les yeux et la nécessité d'un filtre certifié.
- Réponse en texte simple, sans tableau, formule LaTeX, code ni image. Tu peux utiliser des listes courtes.`;
}

function relativeDirection(azimuth: number, heading: number): string {
  const turn = ((azimuth - heading + 540) % 360) - 180;
  const angle = Math.round(Math.abs(turn));
  if (angle < 10) return "droit devant vous";
  if (angle > 150) return "derrière vous (faites demi-tour)";
  return `${angle}° vers la ${turn > 0 ? "droite" : "gauche"}`;
}

/** Première heure bien sombre : maintenant s'il fait déjà nuit, sinon la prochaine soirée. */
export function eveningOf(ctx: Pick<AssistantContext, "latitude" | "longitude" | "dateISO">): Date {
  const now = ctx.dateISO;
  if (sunAltitudeAt(now, ctx) < -12) return now;
  const { nauticalDusk, sunset } = twilight(now, ctx);
  if (nauticalDusk) return new Date(nauticalDusk.getTime() + HOUR);
  // Hautes latitudes l'été : le ciel ne s'assombrit jamais complètement.
  return sunset ? new Date(sunset.getTime() + 2 * HOUR) : now;
}

export function assistantTools(ctx: AssistantContext) {
  const { dateISO: date, timeZone, heading, pitch } = ctx;
  const time = (value: Date | null) => (value ? formatTime(value, timeZone) : null);

  return {
    localiser_objet: tool({
      description:
        "Trouve un objet céleste par son nom ou son numéro de catalogue et renvoie sa position maintenant et ce soir.",
      inputSchema: z.object({
        nom: z.string().max(80).describe("Nom recherché, ex : Saturne, M31, Vega, Orion"),
      }),
      execute: async ({ nom }) => {
        const results = searchSky(
          { ...DEFAULT_FILTERS, query: nom, sort: "magnitude" },
          date,
          ctx,
          timeZone,
        );
        const evening = eveningOf(ctx);
        const tonight = visibilityAt(evening, ctx, timeZone);
        return {
          trouve: results.length > 0,
          resultats: results.slice(0, 3).map((object) => {
            const { vis } = object;
            const later = tonight(object);
            return {
              nom: object.name,
              type: object.typeLabel,
              constellation: object.constellation,
              magnitude: object.mag,
              instrument: instrumentLabel(object),
              maintenant: {
                hauteur_deg: Math.round(vis.altitude),
                direction: towards(vis.azimuth),
                azimut_deg: Math.round(vis.azimuth),
                sous_l_horizon: !vis.aboveHorizon,
                noye_dans_la_lumiere_du_jour: vis.aboveHorizon && !vis.visible,
                orientation_relative:
                  heading === null ? null : relativeDirection(vis.azimuth, heading),
              },
              ce_soir: {
                heure: time(evening),
                hauteur_deg: Math.round(later.altitude),
                direction: towards(later.azimuth),
                visible: later.visible,
              },
              lever: time(vis.rise),
              coucher: time(vis.set),
              culmination: time(vis.transit),
              hauteur_max_deg: Math.round(vis.maxAltitude),
              jamais_couche: vis.alwaysUp,
              jamais_leve_ici: vis.neverUp,
            };
          }),
        };
      },
    }),

    objets_visibles: tool({
      description:
        "Liste les meilleurs objets observables depuis la position de l'utilisateur, maintenant ou ce soir.",
      inputSchema: z.object({
        moment: z
          .enum(["maintenant", "ce_soir"])
          .describe("« ce_soir » dès que la question porte sur la soirée ou la nuit à venir"),
        limite: z.number().describe("Nombre d'objets souhaités, entre 3 et 15"),
      }),
      execute: async ({ moment, limite }) => {
        const when = moment === "ce_soir" ? eveningOf(ctx) : date;
        const count = Math.round(Math.min(15, Math.max(3, limite)));
        return {
          heure: time(when),
          il_fait_jour: hiddenByDaylight({ mag: 0 }, sunAltitudeAt(when, ctx)),
          objets: tonightHighlights(when, ctx, count, timeZone).map((object) => ({
            nom: object.name,
            type: object.typeLabel,
            magnitude: object.mag,
            hauteur_deg: Math.round(object.vis.altitude),
            direction: towards(object.vis.azimuth),
            instrument: instrumentLabel(object),
          })),
        };
      },
    }),

    evenements: tool({
      description:
        "Événements astronomiques à venir : phases de Lune, saisons, oppositions, rapprochements, pluies d'étoiles filantes.",
      inputSchema: z.object({
        jours: z.number().describe("Période en jours, entre 7 et 120"),
      }),
      execute: async ({ jours }) => ({
        evenements: upcomingEvents(date, Math.min(120, Math.max(7, jours)), timeZone)
          .slice(0, 15)
          .map((event) => ({
            date: event.date.toLocaleDateString("fr-FR", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone,
            }),
            heure: event.kind === "meteores" ? null : time(event.date),
            titre: event.title,
            detail: event.detail,
          })),
      }),
    }),

    ou_je_pointe: tool({
      description:
        "Indique quels objets se trouvent dans la direction où l'utilisateur pointe son téléphone.",
      inputSchema: z.object({
        tolerance_deg: z.number().describe("Rayon de recherche en degrés, 10 à 40"),
      }),
      execute: async ({ tolerance_deg }) => {
        if (heading === null) {
          return {
            erreur:
              "La boussole n'est pas activée. Demande à l'utilisateur d'appuyer sur « Activer la boussole ».",
          };
        }
        const tolerance = Math.min(40, Math.max(10, tolerance_deg));
        const near = searchSky({ ...DEFAULT_FILTERS, maxMagnitude: 7 }, date, ctx, timeZone)
          .filter(({ vis }) => vis.aboveHorizon)
          .map((object) => ({ object, gap: gapTo(object.vis, heading, pitch) }))
          .filter(({ gap }) => gap <= tolerance)
          .sort((a, b) => (a.object.mag ?? 9) - (b.object.mag ?? 9))
          .slice(0, 8);
        return {
          direction_visee: towards(heading),
          hauteur_visee_deg: pitch === null ? null : Math.round(pitch),
          objets: near.map(({ object, gap }) => ({
            nom: object.name,
            type: object.typeLabel,
            magnitude: object.mag,
            hauteur_deg: Math.round(object.vis.altitude),
            ecart_deg: Math.round(gap),
            visible: object.vis.visible,
          })),
        };
      },
    }),
  };
}

/** Écart entre un astre et la visée ; sans hauteur connue, seul l'azimut compte. */
function gapTo(vis: { altitude: number; azimuth: number }, heading: number, pitch: number | null) {
  const rad = Math.PI / 180;
  const turn = Math.abs(((vis.azimuth - heading + 540) % 360) - 180);
  if (pitch === null) return turn;
  const cos =
    Math.sin(vis.altitude * rad) * Math.sin(pitch * rad) +
    Math.cos(vis.altitude * rad) * Math.cos(pitch * rad) * Math.cos(turn * rad);
  return Math.acos(Math.max(-1, Math.min(1, cos))) / rad;
}
