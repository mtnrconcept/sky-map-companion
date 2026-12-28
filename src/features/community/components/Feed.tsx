import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ImagePlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { DATABASE_CONFIGURED } from "@/lib/database";
import { describeCommunityError } from "../domain/dates";
import { useFeed, useFeedActions } from "../useFeed";
import type { PhotoObject } from "../usePhotos";
import { PhotoUploadDialog } from "./PhotoUploadDialog";
import { PostCard } from "./PostCard";

const MAX_PHOTOS = 4;

function Composer() {
  const { publish } = useFeedActions();
  const [content, setContent] = useState("");
  const [photos, setPhotos] = useState<{ id: string; object: PhotoObject }[]>([]);
  const [uploading, setUploading] = useState(false);
  const send = () =>
    publish.mutate(
      {
        content: content.trim(),
        object: photos[0]?.object ?? null,
        imageIds: photos.map(({ id }) => id),
      },
      {
        onSuccess: () => {
          setContent("");
          setPhotos([]);
          toast.success("Publié");
        },
        onError: (reason) =>
          toast.error(describeCommunityError(reason, "La publication n'est pas partie.")),
      },
    );
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <Textarea
          aria-label="Votre publication"
          placeholder="Une observation, une question, une découverte…"
          rows={3}
          maxLength={4000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((photo) => (
            <Button
              key={photo.id}
              size="sm"
              variant="secondary"
              onClick={() => setPhotos(photos.filter(({ id }) => id !== photo.id))}
            >
              Photo de {photo.object.name}
              <X className="size-3.5" />
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            disabled={photos.length >= MAX_PHOTOS}
            onClick={() => setUploading(true)}
          >
            <ImagePlus className="size-4" />
            Ajouter une photo
          </Button>
          <Button
            size="sm"
            className="ml-auto"
            disabled={!content.trim() || publish.isPending}
            onClick={send}
          >
            Publier
          </Button>
        </div>
        {uploading && (
          <PhotoUploadDialog
            object={photos[0]?.object ?? null}
            onClose={() => setUploading(false)}
            onUploaded={(photo) => setPhotos((current) => [...current, photo])}
          />
        )}
      </CardContent>
    </Card>
  );
}

export function PostList({
  author,
  post,
  empty,
}: {
  author?: string;
  post?: string;
  empty: string;
}) {
  const feed = useFeed({ ...(author && { author }), ...(post && { post }) });
  const posts = feed.data?.pages.flat() ?? [];
  if (!DATABASE_CONFIGURED || feed.isError) {
    return <p className="py-10 text-sm text-destructive">Le fil ne se charge pas.</p>;
  }
  if (feed.isLoading) return <p className="py-10 text-sm text-muted-foreground">Chargement…</p>;
  if (!posts.length) return <p className="py-10 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-4">
      {posts.map((entry) => (
        <PostCard key={entry.post_id} post={entry} openComments={post !== undefined} />
      ))}
      {feed.hasNextPage && !post && (
        <Button
          variant="outline"
          disabled={feed.isFetchingNextPage}
          onClick={() => void feed.fetchNextPage()}
        >
          Afficher plus
        </Button>
      )}
    </div>
  );
}

export function Feed() {
  const { user } = useFeedActions();
  return (
    <div className="space-y-4">
      {user ? (
        <Composer />
      ) : (
        <p className="text-sm text-muted-foreground">
          <Link to="/auth" search={{ retour: "/communaute" }} className="text-primary underline">
            Connectez-vous
          </Link>{" "}
          pour publier, aimer et répondre.
        </p>
      )}
      <PostList empty="Pas encore de publication. La première pourrait être la vôtre." />
    </div>
  );
}
