import { createFileRoute } from "@tanstack/react-router";
import { handleBillingRefresh } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/refresh")({
  server: { handlers: { POST: ({ request }) => handleBillingRefresh(request) } },
});
