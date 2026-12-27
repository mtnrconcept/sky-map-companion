import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useImageUpload } from "@/hooks/useImageUpload";
import { PhotoError } from "@/lib/prepare-photo";
import type { SkyObject } from "@/lib/sky-objects";
import { cn } from "@/lib/utils";

export function ImageUploadCard({ skyObject }: { skyObject: Pick<SkyObject, "key" | "name"> }) {
  const upload = useImageUpload(skyObject.key);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const send = (file: File | undefined) => {
    if (!file || upload.isPending) return;
    setPreview(URL.createObjectURL(file));
    upload.mutate(file);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Votre photo : {skyObject.name}</CardTitle>
        <CardDescription>
          Elle est vérifiée automatiquement : seules les vraies photographies du ciel sont publiées,
          jamais les images générées par IA. Sa position GPS est retirée avant l'envoi.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {preview && (
          <img
            src={preview}
            alt={`Aperçu de votre photo de ${skyObject.name}`}
            className={cn(
              "max-h-64 w-full rounded-lg bg-muted object-contain",
              upload.isPending && "opacity-60",
            )}
          />
        )}
        {!upload.isPending && (
          <button
            type="button"
            className={cn(
              "flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
            )}
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              send(event.dataTransfer.files[0]);
            }}
          >
            <ImagePlus className="size-7 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium">
              {upload.isIdle ? "Choisir ou déposer une photo" : "Envoyer une autre photo"}
            </span>
            <span className="text-sm text-muted-foreground">JPEG, PNG ou WebP, 40 Mo maximum</span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label={`Photo de ${skyObject.name}`}
          tabIndex={-1}
          className="sr-only"
          onChange={(event) => {
            send(event.target.files?.[0]);
            // Permet de choisir à nouveau le même fichier.
            event.target.value = "";
          }}
        />
        <div aria-live="polite" className="text-sm">
          {upload.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Envoi et vérification
              de la photo…
            </p>
          )}
          {upload.isSuccess && (
            <p className="flex items-center gap-2 text-primary">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" /> Photo publiée dans la
              galerie collaborative. Merci !
            </p>
          )}
          {upload.isError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-destructive">
                {upload.error instanceof PhotoError
                  ? upload.error.message
                  : "Connexion interrompue pendant l'envoi."}
              </p>
              {upload.variables && (
                <Button size="sm" variant="outline" onClick={() => send(upload.variables)}>
                  Réessayer
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
