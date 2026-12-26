import { createFileRoute } from "@tanstack/react-router";
import { DSS2_PUBLIC_HIPS_URL } from "@/features/mosaic/domain/hips-surveys";

const HIPS_FILE = /^(properties|Moc\.fits|Norder\d{1,2}\/(Allsky|Dir\d{1,10}\/Npix\d{1,10})\.jpg)$/;

/**
 * The DSS2 background is prepared in the browser, which answers these addresses
 * itself (see features/mosaic/sharpen). Only the requests it cannot intercept,
 * such as the all-sky preview, arrive here: the published DSS2 answers them.
 */
export const Route = createFileRoute("/api/mosaic/dss2/$")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const path = params._splat ?? "";
        if (!HIPS_FILE.test(path)) {
          return new Response("Not found", {
            status: 404,
            headers: { "Cache-Control": "public, max-age=86400, s-maxage=2592000" },
          });
        }
        return new Response(null, {
          status: 308,
          headers: {
            Location: `${DSS2_PUBLIC_HIPS_URL}/${path}`,
            "Cache-Control": "public, max-age=2592000, s-maxage=31536000",
            "Access-Control-Allow-Origin": "*",
          },
        });
      },
    },
  },
});
