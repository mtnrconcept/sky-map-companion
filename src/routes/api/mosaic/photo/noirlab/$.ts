import { createFileRoute } from "@tanstack/react-router";
import { relayPhotoTile } from "@/features/mosaic/seamless/noirlab-relay";

export const Route = createFileRoute("/api/mosaic/photo/noirlab/$")({
  server: { handlers: { GET: ({ params }) => relayPhotoTile(params._splat ?? "") } },
});
