import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Échec de chargement : dit ce qui manque et permet de réessayer. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border border-border/60 bg-card/40 px-4 py-10 text-center text-sm text-muted-foreground"
    >
      <p>{message}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        <RotateCcw aria-hidden="true" /> Réessayer
      </Button>
    </div>
  );
}
