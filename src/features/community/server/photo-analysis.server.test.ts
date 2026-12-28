import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rpc: vi.fn(),
  model: vi.fn(),
  photo: vi.fn(),
  others: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/api-auth.server", async (original) => ({
  ...(await original<typeof import("@/lib/api-auth.server")>()),
  authenticateRequest: mocks.auth,
  createAdminClient: () => {
    const chain: Record<string, unknown> = {
      maybeSingle: mocks.photo,
      limit: mocks.others,
      update: (values: unknown) => {
        mocks.update(values);
        return { eq: async () => ({ error: null }) };
      },
      insert: async (values: unknown) => {
        mocks.insert(values);
        return { error: null };
      },
    };
    for (const name of ["select", "eq", "is", "neq", "order"]) chain[name] = () => chain;
    return {
      rpc: mocks.rpc,
      from: () => chain,
      storage: { from: () => ({ download: mocks.download }) },
    };
  },
}));
vi.mock("@/lib/ai-gateway.server", () => ({ aiModel: mocks.model }));

import { AI_LIMITS } from "@/features/billing/domain/ai-costs";
import {
  ANALYSIS_PROMPT,
  COMPARISON_PROMPT,
  handlePhotoAnalysis,
  handlePhotoComparison,
} from "./photo-analysis.server";

const imageId = "94b42b6a-1ff4-4e35-8f14-6dbd947a8d5d";
const photo = {
  id: imageId,
  object_id: "M42",
  object_name: "Nébuleuse d'Orion",
  storage_path: "personne/M42/1.webp",
  mime_type: "image/webp",
  vision_analysis: null,
};
const analysis = {
  summary: "La nébuleuse d'Orion et ses ailes.",
  objectType: "nébuleuse",
  visibleFeatures: ["Trapèze"],
  advice: ["Poser moins longtemps sur le cœur."],
  artificialScore: 0.1,
};
const send = (handler: typeof handlePhotoAnalysis, body: unknown = { imageId }) =>
  handler(new Request("https://site.test/api", { method: "POST", body: JSON.stringify(body) }));

function answeringModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ id: "personne" });
  mocks.photo.mockResolvedValue({ data: photo, error: null });
  mocks.others.mockResolvedValue({ data: [{ ...photo, id: "autre" }], error: null });
  mocks.download.mockResolvedValue({ data: new Blob(["octets"]), error: null });
  mocks.rpc.mockResolvedValue({
    data: { ok: true, event_id: imageId, remaining: 10 },
    error: null,
  });
});

describe("analyse d'une photo", () => {
  it("n'analyse que ses propres photos", async () => {
    mocks.photo.mockResolvedValue({ data: null, error: null });
    expect((await send(handlePhotoAnalysis)).status).toBe(404);
    expect((await send(handlePhotoAnalysis, { imageUrl: "http://169.254.169.254/" })).status).toBe(
      400,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuse une personne sans formule", async () => {
    const model = answeringModel(JSON.stringify(analysis));
    mocks.model.mockReturnValue(model);
    mocks.rpc.mockResolvedValue({ data: { ok: false, reason: "no_subscription" }, error: null });
    expect((await send(handlePhotoAnalysis)).status).toBe(402);
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("enregistre la réponse, même entourée d'un bloc de code", async () => {
    mocks.model.mockReturnValue(answeringModel(`\`\`\`json\n${JSON.stringify(analysis)}\n\`\`\``));
    const response = await send(handlePhotoAnalysis);
    expect(await response.json()).toEqual({ result: analysis, remaining: 10 });
    expect(mocks.update).toHaveBeenCalledWith({
      vision_analysis: analysis,
      ai_detection_score: 0.1,
    });
  });

  it("ne fait pas payer deux fois la même analyse", async () => {
    mocks.photo.mockResolvedValue({ data: { ...photo, vision_analysis: analysis }, error: null });
    expect(await (await send(handlePhotoAnalysis)).json()).toEqual({ result: analysis });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rend le crédit et n'invente rien si la réponse est illisible", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.model.mockReturnValue(answeringModel("Je ne sais pas."));
    expect((await send(handlePhotoAnalysis)).status).toBe(503);
    expect(mocks.rpc).toHaveBeenLastCalledWith("refund_ai_credits", { p_event_id: imageId });
    expect(mocks.update).not.toHaveBeenCalledWith(expect.objectContaining({ vision_analysis: {} }));
  });
});

describe("comparaison de photos", () => {
  it("demande au moins deux photos, avant de retirer des crédits", async () => {
    mocks.others.mockResolvedValue({ data: [], error: null });
    expect((await send(handlePhotoComparison)).status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("retire deux crédits et enregistre les différences", async () => {
    const comparison = {
      summary: "Même nébuleuse, couleurs différentes.",
      differences: [{ description: "Rouge plus marqué", cause: "materiel" }],
      advice: [],
    };
    mocks.model.mockReturnValue(answeringModel(JSON.stringify(comparison)));
    const response = await send(handlePhotoComparison);
    expect(await response.json()).toEqual({ result: comparison, remaining: 10 });
    expect(mocks.rpc).toHaveBeenCalledWith("spend_ai_credits", {
      p_user_id: "personne",
      p_action: "comparison",
      p_credits: 2,
    });
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ object_id: "M42", image_ids: [imageId, "autre"] }),
    );
  });
});

it("tient dans la place prévue pour les consignes", () => {
  expect(ANALYSIS_PROMPT.length).toBeLessThanOrEqual(AI_LIMITS.photoInstructionChars);
  expect(COMPARISON_PROMPT.length).toBeLessThanOrEqual(AI_LIMITS.photoInstructionChars);
});
