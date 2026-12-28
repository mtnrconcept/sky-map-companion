import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { callApi } from "@/lib/api-client";
import type { CreditBalance } from "./domain/balance";

export const CREDITS_KEY = "ai-credits";

/** Formule et crédits de la personne connectée. `balance` nul : compte gratuit. */
export function useCredits() {
  const { user, loading } = useAuth();
  const query = useQuery({
    queryKey: [CREDITS_KEY, user?.id ?? null],
    enabled: !!user,
    queryFn: () => callApi<{ balance: CreditBalance | null }>("/api/ai/credits"),
    staleTime: 30_000,
  });
  return {
    user,
    balance: query.data?.balance ?? null,
    loading: loading || (!!user && query.isLoading),
    unavailable: query.isError,
  };
}

/** Les abonnements ne s'ouvrent que si tout est prêt côté serveur. */
export function useBillingOpen() {
  const query = useQuery({
    queryKey: ["billing-status"],
    queryFn: () => callApi<{ open: boolean }>("/api/billing/status"),
    staleTime: 300_000,
  });
  return { open: query.data?.open === true, loading: query.isLoading };
}
