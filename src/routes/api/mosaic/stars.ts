import { createFileRoute } from "@tanstack/react-router";
import {
  angularDistanceDegrees,
  buildGaiaViewportQueries,
  buildNearestGaiaQuery,
  mergeGaiaStars,
  validateGaiaViewport,
  type GaiaStar,
} from "@/features/mosaic/domain/gaia-stars";
import { createGaiaCatalog } from "@/features/mosaic/server/gaia-catalog.server";

const CACHE_HEADER = "public, max-age=30, s-maxage=150, stale-while-revalidate=300";
const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function apiResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      ...JSON_HEADERS,
      "Cache-Control": status === 200 ? CACHE_HEADER : "no-store",
    },
  });
}

const askGaia = createGaiaCatalog();

export const Route = createFileRoute("/api/mosaic/stars")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const viewport = validateGaiaViewport(params);
        if (!viewport) return apiResponse({ error: "Champ céleste invalide." }, 400);

        if (params.get("mode") === "nearest") {
          const radius = Number(params.get("radius"));
          if (!Number.isFinite(radius) || radius < 0.001 || radius > 0.07) {
            return apiResponse({ error: "Rayon de sélection invalide." }, 400);
          }
          try {
            const [nearby] = await askGaia((source) => [
              buildNearestGaiaQuery(viewport.ra, viewport.dec, radius, source),
            ]);
            if (nearby?.status !== "fulfilled") throw new Error("Gaia indisponible");
            const candidate = nearby.value
              .map((star) => ({ star, distance: angularDistanceDegrees(star, viewport) }))
              .sort((a, b) => a.distance - b.distance)[0];
            return apiResponse({
              star: candidate && candidate.distance <= radius ? candidate.star : null,
              catalog: "Gaia DR3",
            });
          } catch {
            return apiResponse({ error: "Identification Gaia temporairement indisponible." }, 503);
          }
        }

        if (params.has("mode")) return apiResponse({ error: "Mode invalide." }, 400);

        const results = await askGaia((source) =>
          buildGaiaViewportQueries(viewport.ra, viewport.dec, viewport.fov, source),
        );
        const successful = results.filter(
          (item): item is PromiseFulfilledResult<GaiaStar[]> => item.status === "fulfilled",
        );
        if (successful.length === 0) {
          return apiResponse({ error: "Catalogue Gaia temporairement indisponible." }, 503);
        }
        return apiResponse({
          stars: mergeGaiaStars(successful.map((item) => item.value)),
          partial: successful.length !== results.length,
          catalog: "Gaia DR3",
        });
      },
    },
  },
});
