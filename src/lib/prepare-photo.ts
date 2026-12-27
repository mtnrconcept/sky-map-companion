const MAX_SIDE = 2048;
export const MAX_PHOTO_BYTES = 4_000_000;
const MAX_SOURCE_BYTES = 40_000_000;

/** Erreur dont le message s'adresse directement à l'utilisateur. */
export class PhotoError extends Error {}

/** Dimensions réduites pour tenir dans un carré, sans jamais agrandir. */
export function fitWithin(width: number, height: number, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Réduit et réencode la photo dans le navigateur : l'envoi est léger, et les
 * métadonnées (position GPS du lieu, modèle du téléphone) ne quittent pas l'appareil.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (file.size > MAX_SOURCE_BYTES) throw new PhotoError("La photo dépasse 40 Mo.");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new PhotoError(
      "Ce fichier n'est pas une image lisible. Choisissez un JPEG, PNG ou WebP.",
    );
  });
  try {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, fitWithin(bitmap.width, bitmap.height));
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoError("Votre navigateur ne peut pas préparer cette photo.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (blob && blob.size <= MAX_PHOTO_BYTES) return blob;
    }
    throw new PhotoError("La photo reste trop lourde après réduction.");
  } finally {
    bitmap.close();
  }
}
