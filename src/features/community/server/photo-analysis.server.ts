import { generateText } from "ai";
import { z } from "zod";
import { AI_LIMITS } from "@/features/billing/domain/ai-costs";
import type { AiAction } from "@/features/billing/domain/plans";
import { refuseAi, spendAiCredits } from "@/features/billing/server/credits.server";
import { aiModel } from "@/lib/ai-gateway.server";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import {
  parseModelJson,
  photoAnalysisSchema,
  photoComparisonSchema,
  USER_IMAGES_BUCKET,
} from "../domain/photos";

type Admin = ReturnType<typeof createAdminClient>;

const requestSchema = z.object({ imageId: z.string().uuid() });
const photoSchema = z.object({
  id: z.string(),
  object_id: z.string(),
  object_name: z.string(),
  storage_path: z.string(),
  mime_type: z.string(),
  vision_analysis: z.unknown(),
});
type Photo = z.infer<typeof photoSchema>;
const PHOTO_COLUMNS = "id, object_id, object_name, storage_path, mime_type, vision_analysis";

export const ANALYSIS_PROMPT = `Tu aides un astrophotographe amateur. Regarde sa photo du ciel et réponds UNIQUEMENT par un objet JSON valide, en français, sans texte autour :
{"summary":string,"objectType":string|null,"visibleFeatures":string[],"advice":string[],"artificialScore":number}
- summary : deux phrases sur ce que l'on voit vraiment.
- objectType : le type d'objet, ou null si tu n'es pas sûr.
- visibleFeatures : détails réellement visibles, 6 au plus.
- advice : conseils concrets de prise de vue ou de traitement, 4 au plus.
- artificialScore : de 0 (photo réelle) à 1 (image fabriquée par ordinateur ou par une IA).
Ne décris jamais un détail que tu ne vois pas.`;

export const COMPARISON_PROMPT = `Tu aides des astrophotographes amateurs. Compare ces photos du même objet, prises par des personnes et avec du matériel différents. Réponds UNIQUEMENT par un objet JSON valide, en français, sans texte autour :
{"summary":string,"differences":[{"description":string,"cause":"ciel"|"materiel"|"traitement"|"inconnue"}],"advice":string[]}
- summary : deux phrases.
- differences : différences réellement visibles, 6 au plus. La cause est presque toujours le matériel ou le traitement ; écris "ciel" seulement si un astre a bougé ou changé d'éclat, et dis alors que c'est à vérifier.
- advice : conseils concrets, 4 au plus.
Ne décris jamais un détail que tu ne vois pas.`;

async function readImageId(request: Request): Promise<string | null> {
  try {
    return requestSchema.safeParse(await request.json()).data?.imageId ?? null;
  } catch {
    return null;
  }
}

/** Les octets viennent de notre stockage : aucune adresse donnée par le visiteur n'est lue. */
async function loadPhoto(admin: Admin, photo: Photo) {
  const { data, error } = await admin.storage.from(USER_IMAGES_BUCKET).download(photo.storage_path);
  if (error) throw error;
  return {
    type: "file" as const,
    data: new Uint8Array(await data.arrayBuffer()),
    mediaType: photo.mime_type,
  };
}

async function askAboutPhotos<Schema extends z.ZodType>(
  request: Request,
  action: AiAction,
  prompt: string,
  photos: readonly Photo[],
  schema: Schema,
  save: (admin: Admin, answer: z.infer<Schema>) => Promise<void>,
): Promise<Response> {
  const model = aiModel();
  if (!model) return refuseAi("unavailable");
  const spending = await spendAiCredits(request, action);
  if (spending instanceof Response) return spending;
  try {
    const files = await Promise.all(photos.map((photo) => loadPhoto(spending.admin, photo)));
    const { text, usage } = await generateText({
      model,
      reasoning: "low",
      maxOutputTokens: AI_LIMITS.photoOutputTokens,
      maxRetries: 1,
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, ...files] }],
    });
    const answer = parseModelJson(text, schema);
    if (!answer) throw new Error("Réponse illisible du modèle");
    await save(spending.admin, answer);
    await spending.record(usage);
    return noStoreJson({ result: answer, remaining: spending.remaining });
  } catch (reason) {
    console.error(`[${action}]`, reason);
    await spending.refund();
    return refuseAi("unavailable");
  }
}

async function ownPhoto(request: Request): Promise<{ admin: Admin; photo: Photo } | Response> {
  const imageId = await readImageId(request);
  if (!imageId) return noStoreJson({ error: "Photo inconnue." }, { status: 400 });
  const user = await authenticateRequest(request);
  if (!user) return refuseAi("login");
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("user_images")
    .select(PHOTO_COLUMNS)
    .eq("id", imageId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return noStoreJson({ error: "Cette photo n'est pas la vôtre." }, { status: 404 });
  return { admin, photo: photoSchema.parse(data) };
}

export async function handlePhotoAnalysis(request: Request): Promise<Response> {
  try {
    const owned = await ownPhoto(request);
    if (owned instanceof Response) return owned;
    const { photo } = owned;
    // Déjà analysée : on ne fait pas payer deux fois la même réponse.
    const known = photoAnalysisSchema.safeParse(photo.vision_analysis);
    if (known.success) return noStoreJson({ result: known.data });
    return await askAboutPhotos(
      request,
      "analysis",
      ANALYSIS_PROMPT,
      [photo],
      photoAnalysisSchema,
      async (admin, answer) => {
        const { error } = await admin
          .from("user_images")
          .update({ vision_analysis: answer, ai_detection_score: answer.artificialScore })
          .eq("id", photo.id);
        if (error) throw error;
      },
    );
  } catch (reason) {
    console.error("[photo-analysis]", reason);
    return refuseAi("unavailable");
  }
}

export async function handlePhotoComparison(request: Request): Promise<Response> {
  try {
    const owned = await ownPhoto(request);
    if (owned instanceof Response) return owned;
    const { admin, photo } = owned;
    const { data, error } = await admin
      .from("user_images")
      .select(PHOTO_COLUMNS)
      .eq("object_id", photo.object_id)
      .is("hidden_at", null)
      .neq("id", photo.id)
      .order("uploaded_at", { ascending: false })
      .limit(AI_LIMITS.comparedPhotos - 1);
    if (error) throw error;
    const photos = [photo, ...z.array(photoSchema).parse(data)];
    if (photos.length < 2) {
      return noStoreJson(
        { error: "Il faut au moins deux photos de cet objet pour les comparer." },
        { status: 409 },
      );
    }
    return await askAboutPhotos(
      request,
      "comparison",
      COMPARISON_PROMPT,
      photos,
      photoComparisonSchema,
      async (client, answer) => {
        const { error: insertError } = await client.from("image_comparisons").insert({
          object_id: photo.object_id,
          image_ids: photos.map(({ id }) => id),
          differences_detected: answer.differences,
          analysis_metadata: { summary: answer.summary, advice: answer.advice },
        });
        if (insertError) throw insertError;
      },
    );
  } catch (reason) {
    console.error("[photo-comparison]", reason);
    return refuseAi("unavailable");
  }
}
