import { createFileRoute } from "@tanstack/react-router";
import { handlePortal } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/portal")({
  server: { handlers: { POST: ({ request }) => handlePortal(request) } },
});
