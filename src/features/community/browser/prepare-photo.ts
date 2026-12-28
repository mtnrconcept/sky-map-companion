export const MAX_PHOTO_BYTES = 60 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SENT_BYTES = 10 * 1024 * 1024;

/** Taille réduite pour tenir dans un carré, sans jamais agrandir. */
export function fitInside(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Raison de refuser un fichier, ou null s'il convient. */
export function refusePhoto(file: { type: string; size: number }): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return "Choisissez une image JPEG, PNG ou WebP.";
  if (file.size > MAX_PHOTO_BYTES) return "Cette image dépasse 60 Mo.";
  return null;
}

/**
 * Redessine la photo avant l'envoi. Le fichier d'origine contient souvent le
 * lieu exact de la prise de vue et le nom de l'appareil : ils disparaissent.
 */
export async function preparePhoto(file: File, maxSide = 2400): Promise<Blob> {
  const refusal = refusePhoto(file);
  if (refusal) throw new Error(refusal);
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Cette image est illisible.");
  });
  try {
    const { width, height } = fitInside(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Ce navigateur ne peut pas préparer l'image.");
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    for (const quality of [0.92, 0.8, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= MAX_SENT_BYTES) return blob;
    }
    throw new Error("Cette image est trop lourde.");
  } finally {
    bitmap.close();
  }
}
