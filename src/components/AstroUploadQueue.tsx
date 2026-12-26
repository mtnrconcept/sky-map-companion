import type { UploadProgress } from "@/hooks/useAstroStack";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const STATUS = {
  uploading: { label: "Envoi", badge: "secondary" },
  qualifying: { label: "Analyse", badge: "secondary" },
  pending: { label: "Analyse en attente", badge: "outline" },
  qualified: { label: "Validée", badge: "default" },
  rejected: { label: "Refusée", badge: "destructive" },
  error: { label: "Échec", badge: "destructive" },
} as const;

export function AstroUploadQueue({ uploads }: { uploads: UploadProgress[] }) {
  if (uploads.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Aucun envoi en cours. Déposez vos poses depuis « Contribuer ».
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {uploads.map((upload) => {
        const { label, badge } = STATUS[upload.status];
        const active = upload.status === "uploading" || upload.status === "qualifying";
        const detail =
          upload.status === "pending"
            ? "L'analyse se poursuit sur nos serveurs : vous pouvez fermer cette page."
            : upload.detail;
        return (
          <li key={upload.id} className="space-y-2 rounded-lg border border-border bg-card/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex-1 truncate font-mono text-xs">{upload.filename}</span>
              <Badge variant={badge} className="shrink-0">
                {active ? `${label} · ${Math.round(upload.progress)} %` : label}
              </Badge>
            </div>
            {active && (
              <Progress
                value={upload.progress}
                className="h-1"
                aria-label={`${label} de ${upload.filename}`}
              />
            )}
            {detail && (
              <p
                className={cn(
                  "text-xs break-words",
                  upload.status === "pending" ? "text-muted-foreground" : "text-red-400",
                )}
              >
                {detail}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
