import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AI_ACTIONS } from "@/features/billing/domain/plans";
import { CREDITS_KEY, useCredits } from "@/features/billing/hooks";
import { ContentMenu } from "@/features/moderation/components/ContentMenu";
import { callApi, errorMessage } from "@/lib/api-client";
import { photoAnalysisSchema, type PhotoAnalysis, type PhotoComparison } from "../domain/photos";
import { publicImageUrl, usePublicProfile } from "../hooks";
import { PHOTOS_KEY, useDeletePhoto, type Photo } from "../usePhotos";
import { Author } from "./Author";

const CAUSES: Record<PhotoComparison["differences"][number]["cause"], string> = {
  ciel: "le ciel",
  materiel: "le matériel",
  traitement: "le traitement",
  inconnue: "cause inconnue",
};

/** Au-delà, l'avis dit que la photo ressemble à une image fabriquée. */
const ARTIFICIAL_WARNING = 0.65;

function List({ title, items }: { title: string; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-3">
      <p className="font-medium">{title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function Analysis({ analysis }: { analysis: PhotoAnalysis }) {
  return (
    <section className="text-sm leading-relaxed">
      <p>{analysis.summary}</p>
      <List title="Visible sur la photo" items={analysis.visibleFeatures} />
      <List title="Pour la prochaine fois" items={analysis.advice} />
      {analysis.artificialScore > ARTIFICIAL_WARNING && (
        <p className="mt-3">Cette image pourrait être fabriquée par ordinateur.</p>
      )}
    </section>
  );
}

function Comparison({ comparison }: { comparison: PhotoComparison }) {
  return (
    <section className="border-t border-border/60 pt-4 text-sm leading-relaxed">
      <p>{comparison.summary}</p>
      <List
        title="Différences"
        items={comparison.differences.map(
          ({ description, cause }) => `${description} (${CAUSES[cause]})`,
        )}
      />
      <List title="Conseils" items={comparison.advice} />
    </section>
  );
}

function AiTools({ photo }: { photo: Photo }) {
  const queryClient = useQueryClient();
  const { balance, loading } = useCredits();
  const [analysis, setAnalysis] = useState(
    photoAnalysisSchema.safeParse(photo.vision_analysis).data,
  );
  const ask = <Result,>(path: string) =>
    callApi<{ result: Result }>(path, { method: "POST", body: { imageId: photo.id } });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [CREDITS_KEY] });
    void queryClient.invalidateQueries({ queryKey: [PHOTOS_KEY] });
  };
  const analyse = useMutation({
    mutationFn: () => ask<PhotoAnalysis>("/api/vision/analyze"),
    onSuccess: ({ result }) => {
      setAnalysis(result);
      refresh();
    },
    onError: (reason) => toast.error(errorMessage(reason)),
  });
  const compare = useMutation({
    mutationFn: () => ask<PhotoComparison>("/api/vision/compare"),
    onSuccess: refresh,
    onError: (reason) => toast.error(errorMessage(reason)),
  });
  const busy = analyse.isPending || compare.isPending;

  return (
    <div className="space-y-4">
      {analysis && <Analysis analysis={analysis} />}
      {compare.data && <Comparison comparison={compare.data.result} />}
      {(analysis || compare.data) && (
        <p className="text-xs text-muted-foreground">Avis d'une IA : il peut être faux.</p>
      )}
      {balance?.open ? (
        <div className="flex flex-wrap gap-2">
          {!analysis && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => analyse.mutate()}>
              {analyse.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
              Analyser, {AI_ACTIONS.analysis.credits} crédit
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => compare.mutate()}>
            {compare.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            Comparer aux autres photos, {AI_ACTIONS.comparison.credits} crédits
          </Button>
        </div>
      ) : (
        !loading && (
          <p className="text-sm text-muted-foreground">
            L'analyse par l'IA fait partie des{" "}
            <Link to="/formules" className="text-primary underline">
              formules
            </Link>
            .
          </p>
        )
      )}
    </div>
  );
}

export function PhotoDialog({ photo, onClose }: { photo: Photo; onClose: () => void }) {
  const { user } = useCredits();
  const { data: author } = usePublicProfile(photo.user_id);
  const remove = useDeletePhoto();
  const own = user?.id === photo.user_id;
  const analysis = photoAnalysisSchema.safeParse(photo.vision_analysis).data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[94dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{photo.object_name}</DialogTitle>
          <DialogDescription className="sr-only">Photo d'un membre</DialogDescription>
        </DialogHeader>
        <img
          src={publicImageUrl(photo.storage_path)}
          alt={photo.object_name}
          className="max-h-[60dvh] w-full rounded-lg bg-black object-contain"
        />
        <div className="flex items-center justify-between gap-3">
          <Author
            id={photo.user_id}
            name={author?.display_name ?? null}
            avatarPath={author?.avatar_path ?? null}
            date={photo.uploaded_at}
          />
          {user && (
            <ContentMenu
              type="image"
              id={photo.id}
              own={own}
              onDelete={() =>
                remove.mutate(photo.id, {
                  onSuccess: onClose,
                  onError: () => toast.error("La photo n'a pas été supprimée."),
                })
              }
            />
          )}
        </div>
        {own ? (
          <AiTools photo={photo} />
        ) : (
          analysis && (
            <div>
              <Analysis analysis={analysis} />
              <p className="mt-3 text-xs text-muted-foreground">
                Avis d'une IA : il peut être faux.
              </p>
            </div>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
