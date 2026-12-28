import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TERMS_VERSION } from "@/config/site";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { TermsLabel } from "./TermsLabel";

/** Pages à pouvoir lire avant de répondre, ou où l'on doit pouvoir tout effacer. */
const OPEN_PAGES = ["/conditions", "/confidentialite", "/mentions-legales", "/compte", "/auth"];

/**
 * Demande l'accord aux personnes connectées qui ne l'ont pas encore donné :
 * comptes anciens, connexion par Google, nouvelle version des conditions.
 */
export function TermsGate() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [accepted, setAccepted] = useState(false);
  const key = ["terms", user?.id ?? null];

  const { data: version } = useQuery({
    queryKey: key,
    enabled: !!user,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("terms_version")
        .eq("id", user?.id ?? "")
        .maybeSingle();
      if (error) throw error;
      return data?.terms_version ?? null;
    },
  });

  const accept = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("accept_terms", { p_version: TERMS_VERSION });
      if (error) throw error;
    },
    onSuccess: () => queryClient.setQueryData(key, TERMS_VERSION),
    onError: () => toast.error("Votre accord n'a pas été enregistré. Réessayez."),
  });

  if (!user || version === undefined || version === TERMS_VERSION) return null;
  if (OPEN_PAGES.includes(pathname)) return null;

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {version === null ? "Avant de continuer" : "Les conditions ont changé"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Votre accord est nécessaire pour utiliser votre compte.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex gap-3">
          <Checkbox
            id="gate-terms"
            checked={accepted}
            onCheckedChange={(checked) => setAccepted(checked === true)}
          />
          <TermsLabel htmlFor="gate-terms" />
        </div>
        <AlertDialogFooter>
          <Button variant="ghost" onClick={() => void supabase.auth.signOut()}>
            Me déconnecter
          </Button>
          <Button disabled={!accepted || accept.isPending} onClick={() => accept.mutate()}>
            Continuer
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
