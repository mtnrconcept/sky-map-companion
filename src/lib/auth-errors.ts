const MESSAGES: Record<string, string> = {
  invalid_credentials: "E-mail ou mot de passe incorrect.",
  email_not_confirmed: "Confirmez d'abord votre adresse : un e-mail vous a été envoyé.",
  user_already_exists: "Un compte existe déjà avec cette adresse. Connectez-vous.",
  email_exists: "Un compte existe déjà avec cette adresse. Connectez-vous.",
  email_address_invalid: "Cette adresse e-mail n'est pas acceptée.",
  weak_password: "Mot de passe trop simple : allongez-le ou mélangez les caractères.",
  same_password: "Choisissez un mot de passe différent de l'ancien.",
  provider_disabled: "La connexion avec Google n'est pas activée. Utilisez votre e-mail.",
  signup_disabled: "La création de compte est fermée pour le moment.",
  over_email_send_rate_limit: "Trop d'e-mails envoyés. Réessayez dans quelques minutes.",
  over_request_rate_limit: "Trop de tentatives. Réessayez dans quelques minutes.",
  session_not_found: "Votre session a expiré. Demandez un nouveau lien.",
};

/** Message en français pour une erreur de Supabase Auth ou une panne du service. */
export function authErrorMessage(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    (typeof code === "string" ? MESSAGES[code] : undefined) ??
    "Le service de connexion est indisponible pour le moment. Réessayez plus tard."
  );
}
