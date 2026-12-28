import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { TERMS_VERSION } from "@/config/site";
import { callApi, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { WITHDRAWAL_DAYS } from "../domain/withdrawal";
import {
  BILLING_INTERVALS,
  describePrice,
  formatPrice,
  PLANS,
  type BillingInterval,
  type Plan,
} from "../domain/plans";
import { useBillingOpen, useCredits } from "../hooks";

const FREE_FEATURES = [
  "Carte du ciel et mosaïque complète",
  "Explorer, Cosmos Live et AstroStack",
  "Carnet, favoris et communauté",
];

function Features({ items }: { items: readonly string[] }) {
  return (
    <ul className="mt-5 space-y-2 text-sm">
      {items.map((item) => (
        <li key={item} className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-primary" />
          {item}
        </li>
      ))}
    </ul>
  );
}

function OrderDialog({
  plan,
  interval,
  onClose,
}: {
  plan: Plan;
  interval: BillingInterval;
  onClose: () => void;
}) {
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [startNow, setStartNow] = useState(false);
  const checkout = useMutation({
    mutationFn: () =>
      callApi<{ url: string }>("/api/billing/checkout", {
        method: "POST",
        body: { plan: plan.id, interval, termsVersion: TERMS_VERSION, startNow },
      }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (reason) => toast.error(errorMessage(reason)),
  });
  const period = interval === "month" ? "mois" : "an";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Formule {plan.name}</DialogTitle>
          <DialogDescription>
            {describePrice(plan, interval)}, taxes comprises. L'abonnement se renouvelle chaque{" "}
            {period} jusqu'à sa résiliation, possible à tout moment depuis votre compte.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <p>
            Vous recevez {plan.monthlyCredits} crédits d'IA par mois. Ceux qui restent à la fin du
            mois ne sont pas reportés.
          </p>
          <div className="flex gap-3">
            <Checkbox
              id="order-terms"
              checked={termsAccepted}
              onCheckedChange={(checked) => setTermsAccepted(checked === true)}
            />
            <Label htmlFor="order-terms" className="block leading-relaxed font-normal">
              J'accepte les{" "}
              <Link to="/conditions" target="_blank" className="text-primary underline">
                conditions d'utilisation et de vente
              </Link>
              .
            </Label>
          </div>
          <div className="flex gap-3">
            <Checkbox
              id="order-start"
              checked={startNow}
              onCheckedChange={(checked) => setStartNow(checked === true)}
            />
            <Label htmlFor="order-start" className="block leading-relaxed font-normal">
              Je demande que le service commence tout de suite. Je garde {WITHDRAWAL_DAYS} jours
              pour me rétracter ; seuls les crédits déjà utilisés seront alors retenus.
            </Label>
          </div>
        </div>
        <Button
          disabled={!termsAccepted || !startNow || checkout.isPending}
          onClick={() => checkout.mutate()}
        >
          {checkout.isPending && <Loader2 className="size-4 animate-spin" />}
          Commander et payer {formatPrice(plan.priceCents[interval])}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

export function PlanCards() {
  const [interval, setInterval] = useState<BillingInterval>("month");
  const [ordered, setOrdered] = useState<Plan | null>(null);
  const { user, balance } = useCredits();
  const { open, loading } = useBillingOpen();
  const subscribed = balance !== null && balance.status !== "ended";

  const action = (plan: Plan) => {
    if (subscribed) {
      const current = balance.plan === plan.id;
      return (
        <Button asChild variant={current ? "secondary" : "outline"} className="w-full">
          <Link to="/compte">{current ? "Ma formule" : "Changer de formule"}</Link>
        </Button>
      );
    }
    if (!open) {
      return (
        <Button variant="outline" className="w-full" disabled>
          {loading ? "Chargement…" : "Ouverture prochaine"}
        </Button>
      );
    }
    if (!user) {
      return (
        <Button asChild className="w-full">
          <Link to="/auth" search={{ retour: "/formules" }}>
            Créer un compte
          </Link>
        </Button>
      );
    }
    return (
      <Button className="w-full" onClick={() => setOrdered(plan)}>
        Choisir {plan.name}
      </Button>
    );
  };

  return (
    <div>
      <div
        className="inline-flex rounded-lg border border-border p-1"
        role="group"
        aria-label="Durée"
      >
        {BILLING_INTERVALS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={interval === option}
            onClick={() => setInterval(option)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm",
              interval === option ? "bg-primary text-primary-foreground" : "text-muted-foreground",
            )}
          >
            {option === "month" ? "Par mois" : "Par an, deux mois offerts"}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <section className="flex flex-col rounded-xl border border-border p-5">
          <h2 className="font-semibold">Gratuit</h2>
          <p className="mt-1 min-h-10 text-sm text-muted-foreground">Pour découvrir le ciel</p>
          <p className="mt-4 text-2xl font-semibold">{formatPrice(0)}</p>
          <p className="mt-1 text-sm text-muted-foreground">sans IA</p>
          <Features items={FREE_FEATURES} />
        </section>
        {PLANS.map((plan) => (
          <section
            key={plan.id}
            className="flex flex-col rounded-xl border border-border bg-card/40 p-5"
          >
            <h2 className="font-semibold">{plan.name}</h2>
            <p className="mt-1 min-h-10 text-sm text-muted-foreground">{plan.audience}</p>
            <p className="mt-4 text-2xl font-semibold">{formatPrice(plan.priceCents[interval])}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              par {interval === "month" ? "mois" : "an"}, taxes comprises
            </p>
            <Features
              items={[
                `${plan.monthlyCredits} crédits d'IA par mois`,
                "Vega, votre guide du ciel",
                "Analyse et comparaison de vos photos",
                "Tout ce qui est gratuit",
              ]}
            />
            <div className="mt-auto pt-6">{action(plan)}</div>
          </section>
        ))}
      </div>
      {ordered && (
        <OrderDialog plan={ordered} interval={interval} onClose={() => setOrdered(null)} />
      )}
    </div>
  );
}
