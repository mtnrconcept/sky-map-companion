import { createFileRoute } from "@tanstack/react-router";
import {
  handleReportDecision,
  handleReportList,
} from "@/features/moderation/server/moderation.server";

export const Route = createFileRoute("/api/moderation")({
  server: {
    handlers: {
      GET: ({ request }) => handleReportList(request),
      POST: ({ request }) => handleReportDecision(request),
    },
  },
});
