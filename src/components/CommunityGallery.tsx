import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FlaskConical, ImageOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { ImageUploadCard } from "@/components/ImageUploadCard";
import { LoadError } from "@/components/LoadError";
import { SkyObjectPicker } from "@/components/SkyObjectPicker";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { SkyObject } from "@/lib/sky-objects";
import { timeAgo } from "@/lib/time-ago";

interface VisionAnalysis {
  astronomicalDetails?: { objectType?: string | null };
}

interface Discovery {
  description: string;
  confidence: number;
}

async function fetchImages() {
  const { data, error } = await supabase
    .from("user_images")
    .select("id, user_id, image_url, storage_path, object_name, uploaded_at, vision_analysis")
    .eq("is_ai_generated", false)
    .order("uploaded_at", { ascending: false })
    .limit(48);
  if (error) throw error;
  return data;
}

async function fetchDiscoveries() {
  const { data, error } = await supabase
    .from("image_comparisons")
    .select("discoveries")
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  return data
    .flatMap(({ discoveries }) => (discoveries ?? []) as unknown as Discovery[])
    .filter(({ confidence }) => confidence > 0.5)
    .slice(0, 3);
}

export function CommunityGallery({
  object,
  onObjectChange,
}: {
  /** Objet dont la personne veut partager une photo. */
  object: SkyObject | null;
  onObjectChange: (object: SkyObject) => void;
}) {
  const { user, loading } = useAuth();
  const queryClient = useQueryClient();
  const images = useQuery({
    queryKey: ["community-gallery"],
    queryFn: fetchImages,
    staleTime: 60_000,
    retry: 1,
  });
  const { data: discoveries = [] } = useQuery({
    queryKey: ["image-comparisons"],
    queryFn: fetchDiscoveries,
    staleTime: 120_000,
    retry: 1,
  });
  const remove = useMutation({
    mutationFn: async ({ id, storage_path }: { id: string; storage_path: string }) => {
      const file = await supabase.storage.from("user-images").remove([storage_path]);
      if (file.error) throw file.error;
      const { error } = await supabase.from("user_images").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Photo supprimée.");
      return queryClient.invalidateQueries({ queryKey: ["community-gallery"] });
    },
    onError: () => toast.error("La photo n'a pas pu être supprimée."),
  });

  return (
    <div className="space-y-6">
      {user ? (
        <section aria-label="Partager une photo" className="space-y-3">
          <SkyObjectPicker value={object} onChange={onObjectChange} />
          {object && <ImageUploadCard key={object.key} skyObject={object} />}
        </section>
      ) : (
        !loading && (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">
              <Link to="/auth" className="text-primary underline">
                Connectez-vous
              </Link>{" "}
              pour partager vos photos du ciel.
            </CardContent>
          </Card>
        )
      )}

      {discoveries.length > 0 && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="pt-4">
            <h2 className="mb-3 flex items-center gap-2 font-semibold text-primary">
              <FlaskConical className="size-4" aria-hidden="true" />
              Différences repérées entre vos photos
            </h2>
            <ul className="space-y-2">
              {discoveries.map((discovery) => (
                <li key={discovery.description} className="flex items-start gap-2 text-sm">
                  <Badge variant="secondary" className="mt-0.5 shrink-0 text-xs">
                    {Math.round(discovery.confidence * 100)} %
                  </Badge>
                  {discovery.description}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              Comparaison automatique par IA, à confirmer par une observation.
            </p>
          </CardContent>
        </Card>
      )}

      {images.isPending ? (
        <p role="status" className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Chargement de la galerie…</span>
        </p>
      ) : !images.data ? (
        <LoadError
          message="La galerie est indisponible pour le moment."
          onRetry={() => void images.refetch()}
        />
      ) : images.data.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-muted-foreground">
          <ImageOff className="size-10" aria-hidden="true" />
          <p>Aucune photo pour le moment. Partagez la première !</p>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {images.data.map((image) => {
            const type = (image.vision_analysis as VisionAnalysis | null)?.astronomicalDetails
              ?.objectType;
            return (
              <li
                key={image.id}
                className="relative aspect-square overflow-hidden rounded-lg bg-muted"
              >
                <a href={image.image_url} target="_blank" rel="noopener noreferrer">
                  <img
                    src={image.image_url}
                    alt={`${image.object_name}, photo de la communauté`}
                    className="size-full object-cover transition-transform duration-300 hover:scale-105"
                    loading="lazy"
                  />
                </a>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8 text-white">
                  <p className="truncate text-xs font-medium">{image.object_name}</p>
                  <p className="truncate text-[11px] text-white/80">
                    {type ? `${type} · ` : ""}
                    {timeAgo(image.uploaded_at)}
                  </p>
                </div>
                {user?.id === image.user_id && (
                  <ConfirmDelete
                    label="Supprimer la photo"
                    description="Elle sera retirée de la galerie et effacée définitivement."
                    disabled={remove.isPending}
                    onConfirm={() => remove.mutate(image)}
                    className="absolute right-1.5 top-1.5 bg-black/60 text-white hover:bg-black/80 hover:text-white"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
