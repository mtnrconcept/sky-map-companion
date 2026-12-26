import { z } from "zod";

/** Caractéristiques d'une image déposée, vérifiées avant l'envoi puis par le serveur. */
export const contributionMetadataSchema = z.object({
  object_id: z.string().min(1).max(50),
  frame_type: z.enum(["light", "dark", "flat", "bias"]),
  licence_code: z.enum(["CC-BY-4.0", "CC-BY-SA-4.0", "CC0-1.0"]),
  telescope: z.string().max(200).optional(),
  camera: z.string().max(200).optional(),
  focal_length_mm: z.number().positive().max(100_000).optional(),
  aperture_mm: z.number().positive().max(20_000).optional(),
  pixel_size_um: z.number().positive().max(100).optional(),
  exposure_s: z.number().positive().max(86_400).optional(),
  gain: z.number().int().min(0).max(1_000_000).optional(),
  temperature_c: z.number().min(-273.15).max(200).optional(),
  filter_name: z.string().max(80).optional(),
  binning: z.number().int().min(1).max(8).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  captured_at: z.string().datetime().optional(),
});

export type ContributionMetadata = z.infer<typeof contributionMetadataSchema>;

export const MAX_FRAME_BYTES = 5 * 1024 ** 3;

const FRAME_EXTENSIONS = [
  "fit",
  "fits",
  "fts",
  "cr2",
  "cr3",
  "nef",
  "arw",
  "raf",
  "orf",
  "rw2",
  "dng",
  "tiff",
  "tif",
  "png",
  "jpg",
  "jpeg",
];
export const ACCEPTED_FRAMES = FRAME_EXTENSIONS.map((extension) => `.${extension}`).join(",");

/** Raison pour laquelle un fichier ne peut pas être déposé, ou null. */
export function frameFileProblem({ name, size }: Pick<File, "name" | "size">): string | null {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  if (!FRAME_EXTENSIONS.includes(extension)) return `${name} : format non pris en charge.`;
  if (size === 0) return `${name} : fichier vide.`;
  if (size > MAX_FRAME_BYTES) return `${name} : plus de 5 Gio.`;
  return null;
}

const FAILURES: Record<string, string> = {
  VALUEERROR: "l'image n'a pas pu être mesurée (étoiles, position ou données insuffisantes)",
  CALLEDPROCESSERROR: "la position du champ n'a pas été reconnue",
};

/** Le worker transmet le nom de l'exception : seul un code court est repris tel quel. */
export function failureMessage(code: string | null | undefined): string {
  if (!code) return "L'analyse a échoué.";
  return `L'analyse a échoué : ${FAILURES[code] ?? `code ${code.replace(/[^\w-]/g, "").slice(0, 40)}`}.`;
}
