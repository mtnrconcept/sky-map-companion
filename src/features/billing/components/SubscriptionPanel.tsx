import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { SITE_NAME } from "@/config/site";
import { callApi, errorMessage } from "@/lib/api-client";
import type { CreditBalance } from "../domain/balance";
import { describePrice, formatPrice, getPlan } from "../domain/plans";
import { withdrawalDeadline } from "../domain/withdrawal";
import { CREDITS_KEY, useCredits } from "../hooks";

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

interface Receipt {
  refundCents: number;
  paidCents: number;
  completedAt: string;
}

function downloadReceipt(receipt: Receipt, name: string, contact: string, plan: string) {
  const text = [
    `${SITE_NAME} : accusé de réception de rétractation`,
    `Date et heure : ${new Date(receipt.completedAt).toLocaleString("fr-FR")}`,
    `Nom : ${name}`,
    `E-mail : ${contact}`,
    `Contrat : abonnement ${plan}`,
    `Déclaration : je me rétracte du contrat ci-dessus.`,
    `Montant payé : ${formatPrice(receipt.paidCents)}`,
    `Montant remboursé : ${formatPrice(receipt.refundCents)}, sur le moyen de paiement utilisé`,
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "retractation.txt";
  link.click();
  URL.revokeObjectURL(url);
}

function WithdrawalDialog({
  balance,
  email,
  onClose,
}: {
  balance: CreditBalance;
  email: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const plan = getPlan(balance.plan);
  const withdraw = useMutation({
    mutationFn: () => callApi<Receipt>("/api/billing/withdraw", { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CREDITS_KEY] }),
    onError: (reason) => toast.error(errorMessage(reason)),
  });
  const receipt = withdraw.data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {receipt ? "Rétractation enregistrée" : "Se rétracter du contrat"}
          </DialogTitle>
          <DialogDescription>
            {receipt
              ? `${formatPrice(receipt.refundCents)} vous sont remboursés sur votre moyen de paiement. L'abonnement est arrêté.`
              : `Votre abonnement ${plan.name} s'arrête tout de suite. Vous êtes remboursé, moins la part des crédits déjà utilisés (${balance.used}).`}
          </DialogDescription>
        </DialogHeader>
        {receipt ? (
          <Button onClick={() => downloadReceipt(receipt, name, email, plan.name)}>
            Télécharger l'accusé de réception
          </Button>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              withdraw.mutate();
            }}
          >
            <div>
              <Label htmlFor="withdraw-name">Votre nom</Label>
              <Input
                id="withdraw-name"
                required
                autoComplete="name"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Contrat : abonnement {plan.name}, commandé avec {email}.
            </p>
            <Button type="submit" className="w-full" disabled={withdraw.isPending}>
              {withdraw.isPending && <Loader2 className="size-4 animate-spin" />}
              Confirmer la rétractation
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function describeStatus(balance: CreditBalance): string {
  const end = balance.currentPeriodEnd && formatDay(balance.currentPeriodEnd);
  if (balance.status === "ended") return "Cet abonnement est terminé.";
  if (balance.status === "past_due") {
    return "Le dernier paiement a échoué : l'IA est en pause. Mettez votre carte à jour.";
  }
  if (!end) return "Formule active.";
  if (balance.cancelAtPeriodEnd) return `Résiliée : la formule reste ouverte jusqu'au ${end}.`;
  return balance.source === "stripe"
    ? `Prochain paiement le ${end}.`
    : `Formule ouverte jusqu'au ${end}.`;
}

export function SubscriptionPanel() {
  const { user, balance, loading, unavailable } = useCredits();
  const [withdrawing, setWithdrawing] = useState(false);
  const portal = useMutation({
    mutationFn: () => callApi<{ url: string }>("/api/billing/portal", { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (reason) => toast.error(errorMessage(reason)),
  });

  if (loading) return <p className="text-sm text-muted-foreground">Chargement…</p>;
  if (unavailable) {
    return <p className="text-sm text-destructive">Votre formule ne se charge pas.</p>;
  }

  const paid = balance?.source === "stripe";
  const running = balance !== null && balance.status !== "ended";
  const canWithdraw =
    paid && running && withdrawalDeadline(new Date(balance.startedAt)) > new Date();

  return (
    <div className="space-y-4">
      {running ? (
        <>
          <div>
            <p className="font-medium">
              {getPlan(balance.plan).name}
              {paid && `, ${describePrice(getPlan(balance.plan), balance.interval)}`}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{describeStatus(balance)}</p>
          </div>
          {balance.open && (
            <div>
              <Progress
                value={(balance.remaining / balance.credits) * 100}
                aria-label="Crédits restants"
              />
              <p className="mt-2 text-sm text-muted-foreground">
                {balance.remaining} crédits sur {balance.credits}. Nouveaux crédits le{" "}
                {formatDay(balance.renewsAt)}.
              </p>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Compte gratuit : tout le site est ouvert, sauf l'IA.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!running && (
          <Button asChild size="sm">
            <Link to="/formules">Voir les formules</Link>
          </Button>
        )}
        {paid && (
          <Button
            size="sm"
            variant="outline"
            disabled={portal.isPending}
            onClick={() => portal.mutate()}
          >
            {running ? "Changer, payer autrement ou résilier" : "Mes factures"}
          </Button>
        )}
        {canWithdraw && (
          <Button size="sm" variant="ghost" onClick={() => setWithdrawing(true)}>
            Se rétracter du contrat ici
          </Button>
        )}
      </div>
      {withdrawing && balance && (
        <WithdrawalDialog
          balance={balance}
          email={user?.email ?? ""}
          onClose={() => setWithdrawing(false)}
        />
      )}
    </div>
  );
}
