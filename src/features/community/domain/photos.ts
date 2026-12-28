import { z } from "zod";

export const USER_IMAGES_BUCKET = "user-images";

const shortText = z.string().trim().min(1).max(400);

/** Avis de l'IA sur une photo. Affiché comme un avis, jamais comme une preuve. */
export const photoAnalysisSchema = z.object({
  summary: shortText,
  objectType: z.string().trim().max(80).nullable(),
  visibleFeatures: z.array(shortText).max(8),
  advice: z.array(shortText).max(5),
  /** 0 : photo réelle. 1 : image fabriquée par ordinateur. */
  artificialScore: z.number().min(0).max(1),
});
export type PhotoAnalysis = z.infer<typeof photoAnalysisSchema>;

export const photoComparisonSchema = z.object({
  summary: shortText,
  differences: z
    .array(
      z.object({
        description: shortText,
        cause: z.enum(["ciel", "materiel", "traitement", "inconnue"]),
      }),
    )
    .max(8),
  advice: z.array(shortText).max(5),
});
export type PhotoComparison = z.infer<typeof photoComparisonSchema>;

/** Lit la réponse JSON d'un modèle, avec ou sans bloc de code autour. */
export function parseModelJson<Schema extends z.ZodType>(
  text: string,
  schema: Schema,
): z.infer<Schema> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return schema.safeParse(JSON.parse(text.slice(start, end + 1))).data ?? null;
  } catch {
    return null;
  }
}
