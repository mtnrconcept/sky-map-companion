const MESSAGES: Record<string, string> = {
  invalid_credentials: "E-mail ou mot de passe incorrect.",
  email_not_confirmed: "Confirmez d'abord votre adresse avec le lien reçu par e-mail.",
  user_already_exists: "Un compte existe déjà avec cette adresse.",
  email_exists: "Un compte existe déjà avec cette adresse.",
  email_address_invalid: "Cette adresse e-mail n'est pas acceptée.",
  weak_password: "Ce mot de passe est trop simple. Prenez au moins 10 caractères.",
  same_password: "Choisissez un mot de passe différent de l'ancien.",
  over_email_send_rate_limit: "Trop d'e-mails demandés. Réessayez dans quelques minutes.",
  over_request_rate_limit: "Trop d'essais. Réessayez dans quelques minutes.",
  signup_disabled: "Les inscriptions sont fermées pour le moment.",
  provider_disabled: "La connexion avec Google n'est pas ouverte.",
};

/** Message en français pour une erreur de connexion de Supabase. */
export function describeAuthError(reason: unknown): string {
  const code =
    reason && typeof reason === "object" && "code" in reason ? String(reason.code) : "unknown";
  return MESSAGES[code] ?? "La connexion n'a pas marché. Réessayez dans un instant.";
}

/** N'accepte qu'une page de ce site, jamais une adresse extérieure. */
export function safeReturnPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\/[a-z0-9]/i.test(value)) return undefined;
  return value.includes("\\") ? undefined : value;
}
