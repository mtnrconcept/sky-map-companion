import { createFileRoute } from "@tanstack/react-router";
import { GEAR, slugify } from "@/data/resources";
import { canonicalUrl, INDEXED_PATHS } from "@/lib/site";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: () => {
        const paths = [
          ...INDEXED_PATHS,
          ...GEAR.map(({ title }) => `/ressources/materiel/${slugify(title)}`),
        ];
        const urls = paths.map((path) => `<url><loc>${canonicalUrl(path)}</loc></url>`).join("");
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
          {
            headers: {
              "Content-Type": "application/xml; charset=utf-8",
              "Cache-Control": "public, max-age=3600, s-maxage=86400",
            },
          },
        );
      },
    },
  },
});
