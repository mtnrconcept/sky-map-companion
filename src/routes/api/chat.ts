import { createFileRoute } from "@tanstack/react-router";
import { stepCountIs, streamText } from "ai";
import { createAiModel } from "@/lib/ai-gateway.server";
import { assistantTools, chatRequestSchema, systemPrompt } from "@/lib/assistant.server";
import {
  clientAddress,
  createRateLimiter,
  isCrossSite,
  readJson,
} from "@/lib/request-guard.server";

const MAX_BODY_BYTES = 256_000;
const secondsToWait = createRateLimiter(20, 10 * 60_000);

/** Le texte de la réponse est montré tel quel à l'utilisateur. */
const refuse = (message: string, status: number, headers?: HeadersInit) =>
  new Response(message, { status, headers: { "Cache-Control": "no-store", ...headers } });

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (isCrossSite(request)) return refuse("Origine refusée.", 403);
        const parsed = chatRequestSchema.safeParse(await readJson(request, MAX_BODY_BYTES));
        if (!parsed.success) {
          return refuse("Question illisible. Rechargez la page puis réessayez.", 400);
        }
        const model = createAiModel();
        if (!model) {
          return refuse("Vega n'est pas disponible pour le moment. Réessayez plus tard.", 503);
        }
        const wait = secondsToWait(clientAddress(request));
        if (wait) {
          return refuse(
            `Vous avez posé beaucoup de questions. Réessayez dans ${Math.ceil(wait / 60)} min.`,
            429,
            { "Retry-After": String(wait) },
          );
        }

        const { context, messages } = parsed.data;
        const result = streamText({
          model,
          system: systemPrompt(context),
          messages,
          tools: assistantTools(context),
          stopWhen: stepCountIs(6),
          maxOutputTokens: 2000,
          abortSignal: request.signal,
          onError: ({ error }) => console.error("[chat]", error),
        });
        return result.toUIMessageStreamResponse({
          headers: { "Cache-Control": "no-store" },
          onError: () => "Vega n'a pas pu répondre. Réessayez dans un instant.",
        });
      },
    },
  },
});
