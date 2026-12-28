import { createFileRoute } from "@tanstack/react-router";
import { handleAccountDeletion } from "@/features/account/server/account.server";

export const Route = createFileRoute("/api/account/delete")({
  server: { handlers: { POST: ({ request }) => handleAccountDeletion(request) } },
});
