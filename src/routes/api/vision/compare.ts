import { createFileRoute } from "@tanstack/react-router";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import { createRateLimiter, isCrossSite, readJson } from "@/lib/request-guard.server";
import { findSkyObject } from "@/lib/sky-objects";
import { compareImages, VisionUnavailableError } from "@/lib/vision-analysis.server";

const HOUR = 60 * 60_000;
const MAX_IMAGES = 6;
const secondsToWait = createRateLimiter(10, HOUR);

/** Compare les dernières photos d'un objet, au plus une fois par heure et par objet. */
export const Route = createFileRoute("/api/vision/compare")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (isCrossSite(request))
          return noStoreJson({ error: "Origine refusée." }, { status: 403 });
        try {
          const user = await authenticateRequest(request);
          if (!user) return noStoreJson({ error: "Connexion requise." }, { status: 401 });
          const body = (await readJson(request, 1000)) as { objectId?: unknown } | null;
          const object = findSkyObject(String(body?.objectId ?? ""), new Date());
          if (!object) return noStoreJson({ error: "Objet inconnu." }, { status: 400 });
          if (secondsToWait(user.id)) {
            return noStoreJson(
              { error: "Trop de comparaisons. Réessayez plus tard." },
              { status: 429 },
            );
          }

          const admin = createAdminClient();
          const [images, latest] = await Promise.all([
            admin
              .from("user_images")
              .select("id, image_url, mime_type")
              .eq("object_id", object.key)
              .eq("is_ai_generated", false)
              .order("uploaded_at", { ascending: false })
              .limit(MAX_IMAGES),
            admin
              .from("image_comparisons")
              .select("id")
              .eq("object_id", object.key)
              .gte("created_at", new Date(Date.now() - HOUR).toISOString())
              .limit(1),
          ]);
          if (images.error) throw images.error;
          if (latest.error) throw latest.error;
          if (images.data.length < 2 || latest.data.length > 0) {
            return noStoreJson({ compared: false });
          }

          const comparison = await compareImages(
            images.data.map(({ image_url, mime_type }) => ({
              url: String(image_url),
              mediaType: String(mime_type),
            })),
            object.name,
          );
          const saved = await admin.from("image_comparisons").insert({
            object_id: object.key,
            image_ids: images.data.map(({ id }) => id),
            differences_detected: comparison.differences,
            discoveries: comparison.discoveries,
            confidence_score: comparison.overallSimilarity,
            analysis_metadata: { recommendations: comparison.recommendations },
          });
          if (saved.error) throw saved.error;
          return noStoreJson({ compared: true });
        } catch (error) {
          console.error("[vision/compare]", error);
          const status = error instanceof VisionUnavailableError ? 503 : 500;
          return noStoreJson({ error: "Comparaison indisponible pour le moment." }, { status });
        }
      },
    },
  },
});
