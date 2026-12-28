/** « il y a 3 h », puis la date complète après une semaine. */
export function timeAgo(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `il y a ${days} j`;
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

/** Traduit les refus de la base que la personne peut comprendre. */
export function describeCommunityError(reason: unknown, fallback: string): string {
  const message =
    reason && typeof reason === "object" && "message" in reason ? String(reason.message) : "";
  return message.includes("COMMUNITY_RATE_LIMIT")
    ? "Beaucoup d'envois à la suite. Attendez quelques minutes."
    : fallback;
}
