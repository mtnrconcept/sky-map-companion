import type { ModelMessage } from "ai";
import { z } from "zod";
import { AI_LIMITS } from "@/features/billing/domain/ai-costs";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  parts: z.array(z.object({ type: z.string(), text: z.string().optional() })).max(200),
});

export const chatRequestSchema = z.object({
  messages: z.array(messageSchema).min(1).max(500),
  context: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    dateISO: z.string().datetime(),
    timeZone: z.string().max(60).optional(),
    heading: z.number().min(0).max(360).nullable(),
    pitch: z.number().min(-90).max(90).nullable(),
  }),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type SkyContext = ChatRequest["context"];

/**
 * Ce que le modèle lira de la conversation : seulement du texte, les derniers
 * messages, et jamais plus que la limite qui borne le coût d'une question.
 * Rien si le dernier message n'est pas une question valable.
 */
export function readableConversation(messages: ChatRequest["messages"]): ModelMessage[] | null {
  const texts = messages.map(({ role, parts }) => ({
    role,
    content: parts
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n")
      .trim(),
  }));
  const question = texts.at(-1);
  if (question?.role !== "user" || !question.content) return null;
  if (question.content.length > AI_LIMITS.questionChars) return null;

  const kept = [question];
  let room = AI_LIMITS.conversationChars - question.content.length;
  for (const message of texts.slice(-AI_LIMITS.historyMessages, -1).reverse()) {
    if (!message.content) continue;
    if (message.content.length > room) break;
    room -= message.content.length;
    kept.unshift(message);
  }
  // Une conversation commence par la personne, pas par le modèle.
  while (kept[0]?.role === "assistant") kept.shift();
  return kept;
}

/** Onze kilomètres près : assez pour situer le ciel, pas pour situer quelqu'un. */
export function coarsePosition({ latitude, longitude }: SkyContext) {
  const round = (value: number) => Math.round(value * 10) / 10;
  return { latitude: round(latitude), longitude: round(longitude) };
}

/** Heures dans le fuseau de la personne : le serveur, lui, vit à l'heure UTC. */
export function createClock(timeZone: string | undefined) {
  const format = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: timeZone ?? "UTC" });
    } catch {
      return new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" });
    }
  };
  const time = format({ hour: "2-digit", minute: "2-digit" });
  const moment = format({ dateStyle: "full", timeStyle: "short" });
  const day = format({ day: "numeric", month: "long" });
  return {
    time: (date: Date | null) => (date ? time.format(date) : "—"),
    moment: (date: Date) => moment.format(date),
    day: (date: Date) => day.format(date),
  };
}

/** Les outils partagent une seule réserve de texte par question. */
export function createToolBudget(limit: number = AI_LIMITS.toolResultChars) {
  let left = limit;
  return function within<Item>(items: readonly Item[], wrap: (items: Item[]) => object): object {
    const kept: Item[] = [];
    for (const item of items) {
      const length = JSON.stringify(wrap([...kept, item])).length;
      if (length > left) break;
      kept.push(item);
    }
    const result = kept.length || !items.length ? wrap(kept) : { limite: "Trop de recherches." };
    left = Math.max(0, left - JSON.stringify(result).length);
    return result;
  };
}
