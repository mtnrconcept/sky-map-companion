import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

const { createAiModel, authenticateRequest, createAdminClient } = vi.hoisted(() => ({
  createAiModel: vi.fn(),
  authenticateRequest: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock("@/lib/ai-gateway.server", () => ({ createAiModel }));
vi.mock("@/lib/api-auth.server", async (original) => ({
  ...(await original<object>()),
  authenticateRequest,
  createAdminClient,
}));

import { Route as chatRoute } from "@/routes/api/chat";
import { Route as analyzeRoute } from "@/routes/api/vision/analyze";
import { Route as compareRoute } from "@/routes/api/vision/compare";
import { parseModelJson, sniffImageType, VisionUnavailableError } from "./vision-analysis.server";

type Handler = (context: { request: Request }) => Promise<Response>;
const handler = (route: unknown): Handler =>
  (route as { options: { server: { handlers: { POST: Handler } } } }).options.server.handlers.POST;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

describe("/api/chat", () => {
  let client = 0;
  const ask = (body: unknown, headers: Record<string, string> = {}) =>
    handler(chatRoute)({
      request: new Request("https://sky.test/api/chat", {
        method: "POST",
        headers: { "x-real-ip": `test-${client}`, ...headers },
        body: JSON.stringify(body),
      }),
    });
  const question = {
    context: {
      latitude: 46.2,
      longitude: 6.14,
      locationName: "Genève",
      dateISO: "2026-12-26T20:00:00.000Z",
      timeZone: "Europe/Zurich",
      heading: null,
      pitch: null,
    },
    messages: [{ role: "user", parts: [{ type: "text", text: "Où est Saturne ?" }] }],
  };
  const replying = (...steps: object[][]) => {
    let call = 0;
    return new MockLanguageModelV4({
      doStream: async () =>
        ({
          stream: simulateReadableStream({
            chunks: [{ type: "stream-start", warnings: [] }, ...steps[call++]!],
          }),
        }) as never,
    });
  };

  beforeEach(() => {
    client++;
  });

  test("interroge le ciel réel puis transmet la réponse", async () => {
    const model = replying(
      [
        {
          type: "tool-call",
          toolCallId: "1",
          toolName: "localiser_objet",
          input: '{"nom":"Saturne"}',
        },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
      ],
      [
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "Regardez au sud-ouest." },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ],
    );
    createAiModel.mockReturnValue(model);
    const response = await ask(question);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Regardez au sud-ouest.");
    expect(JSON.stringify(model.doStreamCalls[1]?.prompt)).toContain("vers le sud-ouest");
  });

  test("clé absente : message clair, sans détail technique", async () => {
    const response = await ask(question);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(
      "Vega n'est pas disponible pour le moment. Réessayez plus tard.",
    );
  });

  test("requête invalide ou venue d'un autre site refusée avant tout appel payant", async () => {
    expect((await ask({ messages: question.messages })).status).toBe(400);
    expect((await ask({ ...question, padding: "a".repeat(300_000) })).status).toBe(400);
    expect((await ask(question, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(createAiModel).not.toHaveBeenCalled();
  });

  test("abus freiné après vingt questions", async () => {
    createAiModel.mockReturnValue(
      new MockLanguageModelV4({
        doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }) as never,
      }),
    );
    for (let i = 0; i < 20; i++) expect((await ask(question)).status).toBe(200);
    const refused = await ask(question);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const seeing = (answer: object) =>
  new MockLanguageModelV4({
    doGenerate: async () =>
      ({
        content: [{ type: "text", text: `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`` }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      }) as never,
  });
const photo = { isAiGenerated: false, confidence: 0.9, isAstronomyPhoto: true, reasons: [] };

describe("/api/vision/analyze", () => {
  const upload = vi.fn();
  const remove = vi.fn();
  const insert = vi.fn();
  let user = 0;

  beforeEach(() => {
    authenticateRequest.mockResolvedValue({ id: `user-${user++}` });
    upload.mockResolvedValue({ error: null });
    insert.mockResolvedValue({ error: null });
    createAdminClient.mockReturnValue({
      storage: {
        from: () => ({
          upload,
          remove,
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
        }),
      },
      from: () => ({ insert }),
    });
    createAiModel.mockReturnValue(seeing(photo));
  });

  const share = (bytes: Uint8Array<ArrayBuffer> = JPEG, objectId = "dso:M31") => {
    const body = new FormData();
    body.set("image", new Blob([bytes], { type: "image/jpeg" }));
    body.set("objectId", objectId);
    return handler(analyzeRoute)({
      request: new Request("https://sky.test/api/vision/analyze", { method: "POST", body }),
    });
  };

  test("photo valide : enregistrée au nom de la personne connectée", async () => {
    expect((await share()).status).toBe(201);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        object_id: "dso:M31",
        object_name: "Galaxie d’Andromède",
        mime_type: "image/jpeg",
        user_id: expect.stringMatching(/^user-/),
        storage_path: expect.stringMatching(/^user-\d+\/[\w-]+\.jpg$/),
      }),
    );
  });

  test("sans connexion, rien n'est analysé", async () => {
    authenticateRequest.mockResolvedValue(null);
    expect((await share()).status).toBe(401);
    expect(createAiModel).not.toHaveBeenCalled();
  });

  test.each([
    ["objet inconnu", JPEG, "dso:XX", 400],
    ["fichier déguisé en image", new TextEncoder().encode("<svg onload=alert(1)>"), "dso:M31", 415],
    ["image trop lourde", new Uint8Array(4_000_001), "dso:M31", 413],
  ])("%s refusé avant l'analyse", async (_, bytes, objectId, status) => {
    expect((await share(bytes, objectId)).status).toBe(status);
    expect(createAiModel).not.toHaveBeenCalled();
  });

  test.each([
    ["image générée par IA", { ...photo, isAiGenerated: true, confidence: 0.92 }],
    ["photo sans rapport", { ...photo, isAstronomyPhoto: false }],
  ])("%s : jamais publiée", async (_, answer) => {
    createAiModel.mockReturnValue(seeing(answer));
    expect((await share()).status).toBe(422);
    expect(upload).not.toHaveBeenCalled();
  });

  test("analyse en panne : la photo n'est pas acceptée par défaut", async () => {
    createAiModel.mockReturnValue(null);
    expect((await share()).status).toBe(503);
    expect(upload).not.toHaveBeenCalled();
  });

  test("échec de l'enregistrement : le fichier envoyé est retiré", async () => {
    insert.mockResolvedValue({ error: { message: "panne" } });
    expect((await share()).status).toBe(503);
    expect(remove).toHaveBeenCalledOnce();
  });
});

test("/api/vision/compare exige une connexion", async () => {
  authenticateRequest.mockResolvedValue(null);
  const response = await handler(compareRoute)({
    request: new Request("https://sky.test/api/vision/compare", { method: "POST", body: "{}" }),
  });
  expect(response.status).toBe(401);
});

test("sniffImageType et parseModelJson", () => {
  expect(sniffImageType(JPEG)).toBe("image/jpeg");
  expect(sniffImageType(new TextEncoder().encode("RIFF0000WEBPVP8 "))).toBe("image/webp");
  expect(sniffImageType(new Uint8Array())).toBeNull();
  const schema = z.object({ a: z.number() });
  expect(parseModelJson('Voici : {"a":1}', schema)).toEqual({ a: 1 });
  expect(() => parseModelJson("désolé", schema)).toThrow(VisionUnavailableError);
});
