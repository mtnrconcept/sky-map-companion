import { createFileRoute } from "@tanstack/react-router";

/**
 * The browser itself answers these addresses (see features/mosaic/seamless).
 * Only the all-sky preview, which it cannot intercept, arrives here: the deep
 * images are too small to have one.
 */
export const Route = createFileRoute("/api/mosaic/deep/$")({
  server: {
    handlers: {
      GET: () =>
        new Response("Not found", {
          status: 404,
          headers: { "Cache-Control": "public, max-age=86400, s-maxage=2592000" },
        }),
    },
  },
});
