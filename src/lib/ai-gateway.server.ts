import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/** Modèle multimodal de la passerelle, utilisé par l'assistant et l'analyse d'images. */
const MODEL = "google/gemini-3.8-flash";

/** Modèle prêt à l'emploi, ou null si la clé du serveur n'est pas configurée. */
export function createAiModel() {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) return null;
  return createOpenAICompatible({
    name: "lovable-ai-gateway",
    baseURL: "https://ai.gateway.lovable.dev/v1",
    headers: {
      "Lovable-API-Key": apiKey,
      "X-Lovable-AIG-SDK": "vercel-ai-sdk",
    },
  })(MODEL);
}
