import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/** Ses tarifs servent à fixer le prix des formules : voir ai-costs.ts. */
const AI_MODEL = "google/gemini-3.6-flash";

export function createLovableAiGatewayProvider(apiKey: string, baseURL?: string) {
  return createOpenAICompatible({
    name: "lovable-ai-gateway",
    baseURL: baseURL ?? "https://ai.gateway.lovable.dev/v1",
    includeUsage: true,
    headers: {
      "Lovable-API-Key": apiKey,
      "X-Lovable-AIG-SDK": "vercel-ai-sdk",
    },
  });
}

/** Le modèle du site, ou rien si la clé d'IA n'est pas installée. */
export function aiModel() {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) return null;
  return createLovableAiGatewayProvider(apiKey, process.env["AI_GATEWAY_URL"])(AI_MODEL);
}
