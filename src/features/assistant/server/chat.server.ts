import { isStepCount, streamText, tool } from "ai";
import { z } from "zod";
import { AI_LIMITS } from "@/features/billing/domain/ai-costs";
import { refuseAi, spendAiCredits } from "@/features/billing/server/credits.server";
import { aiModel } from "@/lib/ai-gateway.server";
import { noStoreJson } from "@/lib/api-auth.server";
import { cardinalName, moonPhaseName, moonPosition, twilight } from "@/lib/astro";
import { upcomingEvents } from "@/lib/events";
import { computeVisibility, DEFAULT_FILTERS, searchSky, tonightHighlights } from "@/lib/sky-search";
import {
  chatRequestSchema,
  coarsePosition,
  createClock,
  createToolBudget,
  readableConversation,
  type SkyContext,
} from "./conversation";

const MAX_BODY_BYTES = 200_000;

function relativeDirection(targetAz: number, heading: number): string {
  const diff = ((targetAz - heading + 540) % 360) - 180;
  const abs = Math.abs(diff);
  if (abs < 10) return "droit devant vous";
  if (abs > 150) return "derrière vous (faites demi-tour)";
  return `${Math.round(abs)}° ${diff > 0 ? "vers la droite" : "vers la gauche"}`;
}

export function buildInstructions(context: SkyContext, date: Date): string {
  const position = coarsePosition(context);
  const clock = createClock(context.timeZone);
  const moon = moonPosition(date);
  const night = twilight(date, position);
  const { heading, pitch } = context;
  const pointing =
    heading === null
      ? "inconnue (la boussole n'est pas activée)"
      : `azimut ${Math.round(heading)}° (${cardinalName(heading)})${
          pitch === null ? "" : `, incliné à ${Math.round(pitch)}° au-dessus de l'horizon`
        }`;
  return `Tu es « Vega », un guide d'observation astronomique embarqué dans le site Sky Map Companion. Tu es une intelligence artificielle et tu le dis si on te le demande. Tu réponds en français, avec chaleur et concision (3 à 6 phrases, jamais plus de 300 mots), comme un animateur de club d'astronomie sur le terrain.

Contexte d'observation actuel :
- Lieu, à 11 km près : latitude ${position.latitude}°, longitude ${position.longitude}°
- Heure locale : ${clock.moment(date)}
- Lune : ${moonPhaseName(moon.phase)}, ${Math.round(moon.illumination * 100)} % illuminée
- Coucher du Soleil : ${clock.time(night.sunset)} · nuit noire : ${clock.time(night.astronomicalDusk)} → ${clock.time(night.astronomicalDawn)}
- Orientation du téléphone : ${pointing}

Règles :
- Tu parles d'astronomie, d'observation, d'astrophotographie et de l'usage de ce site. Pour tout autre sujet, réponds en une phrase que ce n'est pas ton domaine.
- Utilise toujours tes outils pour toute donnée chiffrée (position, heure, visibilité, événements). N'invente jamais une hauteur ou une heure.
- Quand on te demande où se trouve un objet, donne la direction cardinale, la hauteur en degrés, et si la boussole est active, l'indication relative (« tournez de 40° vers la droite, puis levez les yeux à 30° »).
- Adapte tes conseils à l'instrument (œil nu, jumelles, télescope) et à la Lune du moment.
- Si un objet est sous l'horizon, dis-le et propose une heure de lever ou une alternative visible maintenant.
- Ne conseille jamais de regarder le Soleil sans filtre solaire certifié.
- Réponds en texte simple, sans tableau. Tu peux utiliser des listes courtes.`;
}

export function createSkyTools(context: SkyContext, date: Date) {
  const position = coarsePosition(context);
  const clock = createClock(context.timeZone);
  const within = createToolBudget();
  const { heading, pitch } = context;
  return {
    localiser_objet: tool({
      description:
        "Trouve un objet céleste par son nom ou son numéro de catalogue et renvoie sa position dans le ciel maintenant.",
      inputSchema: z.object({
        nom: z.string().max(80).describe("Nom recherché, ex : Saturne, M31, Vega, Orion"),
      }),
      execute: async ({ nom }) => {
        const filters = { ...DEFAULT_FILTERS, query: nom, sort: "magnitude" as const };
        const found = searchSky(filters, date, position).slice(0, 3);
        if (!found.length) return { trouve: false, nom };
        const results = found.map((entry) => {
          const vis = computeVisibility(entry, date, position);
          return {
            nom: entry.name,
            type: entry.typeLabel,
            constellation: entry.constellation,
            magnitude: entry.mag,
            hauteur_deg: Math.round(vis.altitude),
            azimut_deg: Math.round(vis.azimuth),
            direction: vis.direction,
            visible_maintenant: vis.visible,
            lever: clock.time(vis.rise),
            coucher: clock.time(vis.set),
            hauteur_max_nuit: Math.round(vis.maxAltitude),
            instrument: entry.instrument,
            orientation_relative: heading === null ? null : relativeDirection(vis.azimuth, heading),
          };
        });
        return within(results, (resultats) => ({ trouve: true, resultats }));
      },
    }),
    objets_visibles: tool({
      description:
        "Liste les meilleurs objets observables maintenant depuis la position de l'utilisateur.",
      inputSchema: z.object({
        limite: z.number().describe("Nombre d'objets souhaités, entre 3 et 12"),
      }),
      execute: async ({ limite }) => {
        const count = Math.min(12, Math.max(3, Math.round(limite)));
        const objects = tonightHighlights(date, position, count).map((entry) => ({
          nom: entry.name,
          type: entry.typeLabel,
          magnitude: entry.mag,
          hauteur_deg: Math.round(entry.vis.altitude),
          direction: entry.vis.direction,
          instrument: entry.instrument,
        }));
        return within(objects, (objets) => ({ objets }));
      },
    }),
    evenements: tool({
      description:
        "Événements astronomiques à venir : phases de Lune, oppositions, rapprochements, pluies d'étoiles filantes.",
      inputSchema: z.object({
        jours: z.number().describe("Horizon en jours, entre 7 et 120"),
      }),
      execute: async ({ jours }) => {
        const events = upcomingEvents(date, Math.min(120, Math.max(7, jours)))
          .slice(0, 10)
          .map((event) => ({
            date: clock.day(event.date),
            titre: event.title,
            detail: event.detail,
          }));
        return within(events, (evenements) => ({ evenements }));
      },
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
              "La boussole n'est pas activée. Demande à l'utilisateur d'appuyer sur l'icône boussole.",
          };
        }
        const tolerance = Math.min(40, Math.max(10, tolerance_deg));
        const filters = { ...DEFAULT_FILTERS, onlyVisible: true, maxMagnitude: 7 };
        const near = searchSky(filters, date, position)
          .filter(({ vis }) => {
            const azimuthGap = Math.abs(((vis.azimuth - heading + 540) % 360) - 180);
            const altitudeGap = pitch === null ? 0 : Math.abs(vis.altitude - pitch);
            return azimuthGap < tolerance && altitudeGap < tolerance;
          })
          .slice(0, 8)
          .map((entry) => ({
            nom: entry.name,
            type: entry.typeLabel,
            magnitude: entry.mag,
            hauteur_deg: Math.round(entry.vis.altitude),
          }));
        return within(near, (objets) => ({
          azimut_vise: Math.round(heading),
          direction: cardinalName(heading),
          objets,
        }));
      },
    }),
  };
}

async function readRequest(request: Request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    return chatRequestSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

export async function handleChat(request: Request): Promise<Response> {
  const body = await readRequest(request);
  const messages = body && readableConversation(body.messages);
  if (!body || !messages) {
    return noStoreJson(
      { error: `Question vide ou trop longue (${AI_LIMITS.questionChars} caractères au plus).` },
      { status: 400 },
    );
  }
  const model = aiModel();
  if (!model) return refuseAi("unavailable");
  const spending = await spendAiCredits(request, "question");
  if (spending instanceof Response) return spending;

  const date = new Date(body.context.dateISO);
  // Une seule fin par question, quel que soit l'incident qui arrive en premier.
  let settled = false;
  const settle = async (finish: () => Promise<void>) => {
    if (settled) return;
    settled = true;
    await finish();
  };
  const result = streamText({
    model,
    instructions: buildInstructions(body.context, date),
    messages,
    tools: createSkyTools(body.context, date),
    reasoning: "low",
    maxOutputTokens: AI_LIMITS.outputTokensPerStep,
    maxRetries: 1,
    stopWhen: isStepCount(AI_LIMITS.steps),
    // À la dernière étape, il faut répondre : plus de recherche possible.
    prepareStep: ({ stepNumber }) =>
      stepNumber === AI_LIMITS.steps - 1 ? { toolChoice: "none" as const } : undefined,
    onError: async ({ error }) => {
      console.error("[assistant]", error);
      await settle(spending.refund);
    },
    onEnd: async ({ text, usage }) => {
      await settle(() => (text.trim() ? spending.record(usage) : spending.refund()));
    },
  });
  // Même si la page est fermée, la réponse se termine et le compte est juste.
  void result.consumeStream();
  return result.toUIMessageStreamResponse({
    headers: { "Cache-Control": "no-store", "X-AI-Credits-Remaining": String(spending.remaining) },
    onError: () => JSON.stringify({ error: "Vega n'a pas pu répondre. Votre crédit a été rendu." }),
  });
}
