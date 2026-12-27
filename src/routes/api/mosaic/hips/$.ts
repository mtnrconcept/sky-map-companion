import { createFileRoute } from "@tanstack/react-router";
import { createAdminClient } from "@/lib/api-auth.server";
import {
  buildGlobalMosaicProperties,
  parseGlobalMosaicTilePath,
  splitGlobalMosaicPath,
} from "@/features/mosaic/domain/global-hips";
import { encodeMocFits } from "@/features/mosaic/domain/moc";
import { currentGlobalCoverage } from "@/features/mosaic/server/global-coverage.server";

const LIVE_CACHE_CONTROL = "public, max-age=60, s-maxage=300, stale-while-revalidate=900";
/** Only for "r-<revision>/" addresses: a new publication gets a new address. */
const VERSIONED_CACHE_CONTROL = "public, max-age=604800, s-maxage=31536000, immutable";
const PROPERTIES_CACHE_CONTROL = "public, max-age=3600, s-maxage=3600";

function unavailable(message: string): Response {
  return new Response(message, { status: 503, headers: { "Cache-Control": "no-store" } });
}

function isPublishedTilePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("hips/") &&
    value.endsWith(".webp") &&
    !value.includes("..")
  );
}

export const Route = createFileRoute("/api/mosaic/hips/$")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { revision, path } = splitGlobalMosaicPath(params._splat ?? "");
        const cacheControl = revision ? VERSIONED_CACHE_CONTROL : LIVE_CACHE_CONTROL;
        if (path === "properties") {
          return new Response(buildGlobalMosaicProperties(), {
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": PROPERTIES_CACHE_CONTROL,
            },
          });
        }

        if (path === "Moc.fits") {
          try {
            const coverage = await currentGlobalCoverage(createAdminClient);
            return new Response(encodeMocFits(coverage.cells), {
              headers: {
                "Content-Type": "application/fits",
                "Cache-Control":
                  revision === coverage.revision ? VERSIONED_CACHE_CONTROL : LIVE_CACHE_CONTROL,
                "X-Sky-Map-Revision": coverage.revision,
              },
            });
          } catch (error) {
            console.error("[global-mosaic] coverage unavailable", error);
            return unavailable("Sky Map coverage unavailable");
          }
        }

        // Norder3/Allsky.webp is deliberately absent. The stored preview is
        // painted in opaque red and would hide the photographic sky beneath
        // it; without it Aladin loads the few transparent low-order tiles.
        const tile = parseGlobalMosaicTilePath(path);
        if (!tile) return new Response("HiPS resource not found", { status: 404 });

        let data: unknown;
        try {
          const found = await createAdminClient().rpc("resolve_global_mosaic_tile", {
            p_order: tile.order,
            p_index: tile.index,
          });
          if (found.error) return unavailable("Sky Map tile lookup unavailable");
          data = found.data;
        } catch (error) {
          console.error("[global-mosaic] tile lookup unavailable", error);
          return unavailable("Sky Map tile lookup unavailable");
        }

        const row = (data as { tile_path?: unknown }[] | null)?.[0];
        if (!row || !isPublishedTilePath(row.tile_path)) {
          // Missing means transparent: the photographic background shows through.
          return new Response("No Sky Map data in this cell", {
            status: 404,
            headers: { "Cache-Control": cacheControl, "X-Sky-Map-Coverage": "uncovered" },
          });
        }
        const supabaseUrl = process.env["SUPABASE_URL"]?.replace(/\/$/, "");
        if (!supabaseUrl) return unavailable("Sky Map storage is unavailable");
        return new Response(null, {
          status: 307,
          headers: {
            Location: `${supabaseUrl}/storage/v1/object/public/astro-derived/${row.tile_path}`,
            "Cache-Control": cacheControl,
            "X-Sky-Map-Coverage": "covered",
          },
        });
      },
    },
  },
});
