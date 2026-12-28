import { createFileRoute } from "@tanstack/react-router";
import { handlePhotoAnalysis } from "@/features/community/server/photo-analysis.server";

export const Route = createFileRoute("/api/vision/analyze")({
  server: { handlers: { POST: ({ request }) => handlePhotoAnalysis(request) } },
});
