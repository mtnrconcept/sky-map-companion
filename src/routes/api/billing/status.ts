import { createFileRoute } from "@tanstack/react-router";
import { handleBillingStatus } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/status")({
  server: { handlers: { GET: () => handleBillingStatus() } },
});
