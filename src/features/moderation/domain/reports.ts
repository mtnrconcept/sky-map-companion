export const REPORT_REASONS = {
  illegal: "Contenu illégal",
  copyright: "Image utilisée sans l'accord de son auteur",
  harassment: "Insulte ou harcèlement",
  privacy: "Atteinte à la vie privée",
  fake_photo: "Fausse photo du ciel",
  spam: "Publicité ou message répété",
  other: "Autre raison",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export const REPORT_TARGETS = ["post", "comment", "image", "profile"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

export const TARGET_LABELS: Record<ReportTarget, string> = {
  post: "Publication",
  comment: "Commentaire",
  image: "Photo",
  profile: "Profil",
};

export const DECISIONS = ["keep", "hide", "delete"] as const;
export type Decision = (typeof DECISIONS)[number];

/** Un contenu signalé, avec tous ses signalements encore à traiter. */
export interface ReportedContent {
  targetType: ReportTarget;
  targetId: string;
  reasons: ReportReason[];
  details: string[];
  firstReportedAt: string;
  /** Vide si le contenu a été supprimé entre-temps. */
  excerpt: string | null;
  imageUrl: string | null;
  hidden: boolean;
}
