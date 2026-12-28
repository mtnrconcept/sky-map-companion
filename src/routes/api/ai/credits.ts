import { createFileRoute } from "@tanstack/react-router";
import { handleCreditBalance } from "@/features/billing/server/credits.server";

export const Route = createFileRoute("/api/ai/credits")({
  server: { handlers: { GET: ({ request }) => handleCreditBalance(request) } },
});
