import { createFileRoute } from "@tanstack/react-router";
import { handleStripeWebhook } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/webhook")({
  server: { handlers: { POST: ({ request }) => handleStripeWebhook(request) } },
});
