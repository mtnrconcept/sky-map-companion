import { randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import { createRateLimiter, isCrossSite } from "@/lib/request-guard.server";
import { findSkyObject } from "@/lib/sky-objects";
import { analyzeImage, sniffImageType, VisionUnavailableError } from "@/lib/vision-analysis.server";

const MAX_IMAGE_BYTES = 4_000_000;
const AI_CONFIDENCE_LIMIT = 0.65;
const secondsToWait = createRateLimiter(10, 60 * 60_000);

const refuse = (error: string, status: number, headers?: HeadersInit) =>
  noStoreJson({ error }, headers ? { status, headers } : { status });

/** Vérifie une photo puis l'ajoute à la galerie : rien n'est publié sans être passé par ici. */
export const Route = createFileRoute("/api/vision/analyze")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (isCrossSite(request)) return refuse("Origine refusée.", 403);
        if (Number(request.headers.get("content-length")) > MAX_IMAGE_BYTES + 10_000) {
          return refuse("L'image dépasse 4 Mo.", 413);
        }
        try {
          const user = await authenticateRequest(request);
          if (!user) return refuse("Connectez-vous pour partager une photo.", 401);

          const form = await request.formData().catch(() => null);
          const image = form?.get("image");
          const object = findSkyObject(String(form?.get("objectId") ?? ""), new Date());
          if (!(image instanceof Blob) || !object) return refuse("Photo ou objet manquant.", 400);
          if (image.size > MAX_IMAGE_BYTES) return refuse("L'image dépasse 4 Mo.", 413);
          const bytes = new Uint8Array(await image.arrayBuffer());
          const mediaType = sniffImageType(bytes);
          if (!mediaType) return refuse("Format d'image non reconnu.", 415);

          const wait = secondsToWait(user.id);
          if (wait) {
            return refuse("Limite de 10 photos par heure atteinte. Réessayez plus tard.", 429, {
              "Retry-After": String(wait),
            });
          }

          const analysis = await analyzeImage(bytes, mediaType, object.name);
          if (analysis.isAiGenerated && analysis.confidence > AI_CONFIDENCE_LIMIT) {
            return refuse(
              `Cette image semble générée par IA (certitude ${Math.round(analysis.confidence * 100)} %). Seules les vraies photographies sont acceptées.`,
              422,
            );
          }
          if (!analysis.isAstronomyPhoto) {
            return refuse("Cette image ne ressemble pas à une photographie du ciel.", 422);
          }

          const admin = createAdminClient();
          const bucket = admin.storage.from("user-images");
          const path = `${user.id}/${randomUUID()}.${mediaType === "image/webp" ? "webp" : "jpg"}`;
          const upload = await bucket.upload(path, bytes, {
            contentType: mediaType,
            cacheControl: "31536000",
          });
          if (upload.error) throw upload.error;
          const saved = await admin.from("user_images").insert({
            user_id: user.id,
            object_id: object.key,
            object_name: object.name,
            image_url: bucket.getPublicUrl(path).data.publicUrl,
            storage_path: path,
            file_size: bytes.byteLength,
            mime_type: mediaType,
            is_ai_generated: false,
            ai_detection_score: analysis.isAiGenerated
              ? analysis.confidence
              : 1 - analysis.confidence,
            vision_analysis: {
              astronomicalDetails: {
                objectType: analysis.objectType,
                identifiedFeatures: analysis.identifiedFeatures,
                technicalDetails: analysis.technicalDetails,
              },
            },
          });
          if (saved.error) {
            await bucket.remove([path]);
            throw saved.error;
          }
          return noStoreJson({ published: true }, { status: 201 });
        } catch (error) {
          console.error("[vision/analyze]", error);
          return error instanceof VisionUnavailableError
            ? refuse("L'analyse des photos est indisponible pour le moment.", 503)
            : refuse("La photo n'a pas pu être enregistrée. Réessayez plus tard.", 503);
        }
      },
    },
  },
});
