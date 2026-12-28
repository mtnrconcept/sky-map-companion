import { useEffect, useMemo, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { ObjectPicker } from "@/components/ObjectPicker";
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
import { refusePhoto } from "../browser/prepare-photo";
import { describeCommunityError } from "../domain/dates";
import { useUploadPhoto, type PhotoObject } from "../usePhotos";

export function PhotoUploadDialog({
  object: initialObject,
  onClose,
  onUploaded,
}: {
  object?: PhotoObject | null;
  onClose: () => void;
  onUploaded?: (photo: { id: string; object: PhotoObject }) => void;
}) {
  const [object, setObject] = useState<PhotoObject | null>(initialObject ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [declared, setDeclared] = useState(false);
  const upload = useUploadPhoto();
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const pick = (candidate: File | undefined) => {
    if (!candidate) return;
    const refusal = refusePhoto(candidate);
    if (refusal) toast.error(refusal);
    else setFile(candidate);
  };

  const send = () => {
    if (!file || !object) return;
    upload.mutate(
      { file, object },
      {
        onSuccess: (photo) => {
          toast.success("Photo envoyée");
          onUploaded?.(photo);
          onClose();
        },
        onError: (reason) =>
          toast.error(describeCommunityError(reason, "La photo n'est pas partie. Réessayez.")),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !upload.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Envoyer une photo</DialogTitle>
          <DialogDescription>
            Elle sera visible par tous. Le lieu et l'appareil cachés dans le fichier sont retirés.
          </DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="photo-object">Objet photographié</Label>
          <ObjectPicker id="photo-object" value={object} onChange={setObject} />
        </div>
        <label
          className="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-dashed border-border text-sm focus-within:ring-2 focus-within:ring-ring hover:border-primary/60"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            pick(event.dataTransfer.files[0]);
          }}
        >
          {preview ? (
            <img src={preview} alt="Votre photo" className="max-h-64 w-full object-contain" />
          ) : (
            <>
              <Upload className="size-6 text-muted-foreground" />
              Choisir une image JPEG, PNG ou WebP
            </>
          )}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(event) => pick(event.target.files?.[0])}
          />
        </label>
        <div className="flex gap-3">
          <Checkbox
            id="photo-declaration"
            checked={declared}
            onCheckedChange={(checked) => setDeclared(checked === true)}
          />
          <Label htmlFor="photo-declaration" className="block leading-relaxed font-normal">
            C'est une vraie photo, prise par moi ou publiée avec l'accord de son auteur. Elle n'a
            pas été fabriquée par une IA.
          </Label>
        </div>
        <Button disabled={!file || !object || !declared || upload.isPending} onClick={send}>
          {upload.isPending && <Loader2 className="size-4 animate-spin" />}
          Envoyer
        </Button>
      </DialogContent>
    </Dialog>
  );
}
