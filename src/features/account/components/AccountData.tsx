import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { callApi, errorMessage } from "@/lib/api-client";
import { DELETE_CONFIRMATION } from "../domain/deletion";

export function AccountData() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState("");

  const exportData = useMutation({
    mutationFn: () => callApi<unknown>("/api/account/export"),
    onSuccess: (data) => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "mes-donnees-carte-du-ciel.json";
      link.click();
      URL.revokeObjectURL(url);
    },
    onError: (reason) => toast.error(errorMessage(reason)),
  });

  const deleteAccount = useMutation({
    mutationFn: () =>
      callApi<{ deleted: true }>("/api/account/delete", {
        method: "POST",
        body: { confirmation },
      }),
    onSuccess: async () => {
      await supabase.auth.signOut({ scope: "local" });
      queryClient.clear();
      toast.success("Votre compte est supprimé.");
      await navigate({ to: "/" });
    },
    onError: (reason) => toast.error(errorMessage(reason)),
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Vous pouvez emporter une copie de tout ce que le site garde sur vous, ou tout effacer.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
        >
          {exportData.isPending ? "Préparation…" : "Télécharger mes données"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => setDeleting(true)}
        >
          Supprimer mon compte
        </Button>
      </div>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer votre compte ?</AlertDialogTitle>
            <AlertDialogDescription>
              Votre profil, vos photos, vos publications et votre carnet sont effacés pour toujours.
              Un abonnement en cours s'arrête tout de suite, sans remboursement : pour être
              remboursé dans les 14 jours, rétractez-vous d'abord.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div>
            <Label htmlFor="delete-confirmation">
              Recopiez {DELETE_CONFIRMATION} pour confirmer
            </Label>
            <Input
              id="delete-confirmation"
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Garder mon compte</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={confirmation !== DELETE_CONFIRMATION || deleteAccount.isPending}
              onClick={() => deleteAccount.mutate()}
            >
              {deleteAccount.isPending ? "Suppression…" : "Supprimer"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
