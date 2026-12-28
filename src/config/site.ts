/**
 * Réglages publics du site, lus dans les variables d'environnement au moment
 * de la construction. Rien de secret ici : tout est visible par les visiteurs.
 * Voir docs/runbooks/abonnements.md.
 */
type Settings = Record<string, string | boolean | undefined>;

export interface Publisher {
  /** Personne ou société responsable du site. */
  name: string;
  address: string;
  country: string;
  email: string;
  /** Numéro d'entreprise et de TVA, s'il y en a. */
  registration: string;
  /** Médiateur de la consommation, obligatoire pour vendre depuis la France. */
  mediator: string;
}

export const SITE_NAME = "Sky Map Companion";
export const SITE_AUTHOR = "Raphaël Barman";
/** Âge à partir duquel une personne peut ouvrir un compte seule. */
export const MINIMUM_AGE = 16;
/** À changer dès que les conditions changent : l'accord porte sur une version. */
export const TERMS_VERSION = "2026-12-28";

export function readPublisher(settings: Settings): Publisher {
  const read = (name: string) => {
    const value = settings[name];
    return typeof value === "string" ? value.trim() : "";
  };
  return {
    name: read("VITE_PUBLISHER_NAME") || SITE_AUTHOR,
    address: read("VITE_PUBLISHER_ADDRESS"),
    country: read("VITE_PUBLISHER_COUNTRY"),
    email: read("VITE_PUBLISHER_EMAIL"),
    registration: read("VITE_PUBLISHER_REGISTRATION"),
    mediator: read("VITE_PUBLISHER_MEDIATOR"),
  };
}

/** Ce que la loi demande d'afficher avant de vendre et qui manque encore. */
export function missingPublisherDetails(publisher: Publisher): string[] {
  const missing: string[] = [];
  if (!publisher.address) missing.push("adresse (VITE_PUBLISHER_ADDRESS)");
  if (!publisher.country) missing.push("pays (VITE_PUBLISHER_COUNTRY)");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(publisher.email)) {
    missing.push("e-mail de contact (VITE_PUBLISHER_EMAIL)");
  }
  if (publisher.country.toLowerCase() === "france") {
    if (!publisher.registration) missing.push("numéro SIRET (VITE_PUBLISHER_REGISTRATION)");
    if (!publisher.mediator) missing.push("médiateur (VITE_PUBLISHER_MEDIATOR)");
  }
  return missing;
}

/**
 * Un site qui vend un abonnement est un usage commercial. Plusieurs images du
 * ciel l'interdisent : ce réglage les remplace (voir docs/droits-des-images.md).
 */
export function readCommercial(settings: Settings): boolean {
  return settings["VITE_SITE_COMMERCIAL"] === "1";
}

export const PUBLISHER = readPublisher(import.meta.env);
export const SITE_IS_COMMERCIAL = readCommercial(import.meta.env);
