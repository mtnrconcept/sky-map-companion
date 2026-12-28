import { createFileRoute } from "@tanstack/react-router";
import { handleCheckout } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/checkout")({
  server: { handlers: { POST: ({ request }) => handleCheckout(request) } },
});
