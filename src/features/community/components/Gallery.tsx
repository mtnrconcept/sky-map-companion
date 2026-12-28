import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { publicImageUrl } from "../hooks";
import { usePhotos, type Photo, type PhotoObject } from "../usePhotos";
import { PhotoDialog } from "./PhotoDialog";
import { PhotoUploadDialog } from "./PhotoUploadDialog";

export function Gallery({
  object,
  onClearObject,
}: {
  object: PhotoObject | null;
  onClearObject: () => void;
}) {
  const { user } = useAuth();
  const photos = usePhotos(object?.key ?? null);
  const [shown, setShown] = useState<Photo | null>(null);
  const [uploading, setUploading] = useState(false);
  const list = photos.data?.pages.flat() ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {user ? (
          <Button size="sm" onClick={() => setUploading(true)}>
            <Upload className="size-4" />
            Envoyer une photo
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline">
            <Link to="/auth" search={{ retour: "/communaute" }}>
              Se connecter pour envoyer une photo
            </Link>
          </Button>
        )}
        {object && (
          <Button size="sm" variant="secondary" onClick={onClearObject}>
            {object.name}
            <X className="size-3.5" />
          </Button>
        )}
      </div>
      {photos.isError && (
        <p className="py-10 text-sm text-destructive">Les photos ne se chargent pas.</p>
      )}
      {photos.isSuccess && !list.length && (
        <p className="py-10 text-sm text-muted-foreground">
          {object ? `Pas encore de photo de ${object.name}.` : "Pas encore de photo."} La première
          pourrait être la vôtre.
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {list.map((photo) => (
          <li key={photo.id}>
            <button className="group w-full text-left" onClick={() => setShown(photo)}>
              <img
                src={publicImageUrl(photo.storage_path)}
                alt=""
                loading="lazy"
                className="aspect-square w-full rounded-lg bg-muted object-cover transition-opacity group-hover:opacity-85"
              />
              <span className="mt-1.5 block truncate text-sm">{photo.object_name}</span>
            </button>
          </li>
        ))}
      </ul>
      {photos.hasNextPage && (
        <Button
          className="mt-6"
          variant="outline"
          disabled={photos.isFetchingNextPage}
          onClick={() => void photos.fetchNextPage()}
        >
          Afficher plus de photos
        </Button>
      )}
      {shown && <PhotoDialog photo={shown} onClose={() => setShown(null)} />}
      {uploading && <PhotoUploadDialog object={object} onClose={() => setUploading(false)} />}
    </div>
  );
}
