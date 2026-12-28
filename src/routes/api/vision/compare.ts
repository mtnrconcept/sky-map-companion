import { createFileRoute } from "@tanstack/react-router";
import { handlePhotoComparison } from "@/features/community/server/photo-analysis.server";

export const Route = createFileRoute("/api/vision/compare")({
  server: { handlers: { POST: ({ request }) => handlePhotoComparison(request) } },
});
