import { createFileRoute } from "@tanstack/react-router";
import { handleWithdrawal } from "@/features/billing/server/billing.server";

export const Route = createFileRoute("/api/billing/withdraw")({
  server: { handlers: { POST: ({ request }) => handleWithdrawal(request) } },
});
