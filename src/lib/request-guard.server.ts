const MAX_TRACKED_CLIENTS = 5000;

/**
 * Limite le nombre de requêtes par client sur une fenêtre glissante. Le compte
 * est propre à chaque instance du serveur : il freine les abus d'un service
 * payant, sans remplacer un pare-feu.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();

  /** Secondes à attendre, ou 0 si la requête est acceptée. */
  return (client: string, now = Date.now()): number => {
    const recent = (hits.get(client) ?? []).filter((time) => now - time < windowMs);
    hits.delete(client);
    if (hits.size >= MAX_TRACKED_CLIENTS) hits.delete(hits.keys().next().value!);
    hits.set(client, recent);
    if (recent.length >= limit) return Math.ceil((recent[0]! + windowMs - now) / 1000);
    recent.push(now);
    return 0;
  };
}

/** Adresse fournie par l'hébergeur ; à défaut, tous les clients partagent la même limite. */
export function clientAddress(request: Request): string {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "inconnue"
  );
}

/** Refuse les appels déclenchés par un autre site dans le navigateur d'un visiteur. */
export function isCrossSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

/** Lit un corps JSON en s'arrêtant dès qu'il dépasse la taille permise ; null s'il est invalide. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  }
}
