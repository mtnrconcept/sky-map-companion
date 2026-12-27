/** Adresse publique de référence : canonical, partage et plan du site. */
export const SITE_URL = "https://sky-map-companion.vercel.app";

/** Pages publiques proposées aux moteurs de recherche. */
export const INDEXED_PATHS = [
  "/",
  "/explorer",
  "/mosaic",
  "/cosmos-live",
  "/astrostack",
  "/assistant",
  "/communaute",
  "/ressources",
  "/ressources/tutoriels",
  "/ressources/materiel",
  "/ressources/logiciels",
  "/ressources/planification",
  "/ressources/communaute",
  "/ressources/videos",
] as const;

/** Une seule adresse par page, sans paramètres ni barre finale. */
export function canonicalUrl(pathname: string): string {
  const path = pathname.replace(/\/+$/, "");
  return SITE_URL + (path || "/");
}
