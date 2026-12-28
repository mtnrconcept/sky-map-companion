import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TERMS_VERSION } from "@/config/site";
import { TermsLabel } from "@/features/account/components/TermsLabel";
import { describeAuthError, safeReturnPath } from "@/features/account/domain/auth-messages";
import { useAuth } from "@/hooks/useAuth";
import { lovable } from "@/integrations/lovable/index";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";

export const Route = createFileRoute("/auth")({
  validateSearch: z.object({
    retour: z.preprocess(safeReturnPath, z.string().optional()),
    mode: z.literal("nouveau").optional().catch(undefined),
  }),
  head: () => ({
    meta: [
      { title: "Connexion — Carte du Ciel" },
      {
        name: "description",
        content:
          "Connectez-vous pour enregistrer vos objets célestes favoris et vos lieux d'observation.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

const PASSWORD_LENGTH = 10;

const TITLES = {
  signin: "Se connecter",
  signup: "Créer un compte",
  forgotten: "Mot de passe oublié",
  renew: "Choisir un nouveau mot de passe",
} as const;
type Mode = keyof typeof TITLES;

const SUBMIT_LABELS: Record<Mode, string> = {
  signin: "Se connecter",
  signup: "Créer mon compte",
  forgotten: "Recevoir un lien",
  renew: "Enregistrer",
};

/** Le service de connexion de Lovable ne marche que sur les adresses de Lovable. */
const onLovable = () =>
  /\.(lovable\.app|lovable\.dev|lovableproject\.com)$/.test(location.hostname);

/** Le bouton Google n'apparaît que si la connexion Google est vraiment ouverte. */
function useGoogleAvailable() {
  const { data } = useQuery({
    queryKey: ["google-available"],
    enabled: DATABASE_CONFIGURED,
    staleTime: Infinity,
    queryFn: async () => {
      if (onLovable()) return true;
      const response = await fetch(`${import.meta.env["VITE_SUPABASE_URL"]}/auth/v1/settings`, {
        headers: { apikey: String(import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]) },
      });
      const settings = z
        .object({ external: z.object({ google: z.boolean() }) })
        .safeParse(await response.json());
      return settings.data?.external.google ?? false;
    },
  });
  return data === true;
}

function AuthPage() {
  const { user } = useAuth();
  const { retour, mode: requestedMode } = Route.useSearch();
  const navigate = useNavigate();
  const google = useGoogleAvailable();
  const [mode, setMode] = useState<Mode>(requestedMode === "nouveau" ? "renew" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    if (user && mode !== "renew") void navigate({ to: retour ?? "/compte", replace: true });
  }, [user, mode, retour, navigate]);

  const change = (next: Mode) => {
    setMode(next);
    setSent(null);
    setPassword("");
  };

  const run: Record<Mode, () => Promise<void>> = {
    signin: async () => {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    },
    signup: async () => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${location.origin}${retour ?? "/compte"}`,
          data: { display_name: name.trim(), terms_version: TERMS_VERSION },
        },
      });
      if (error) throw error;
      if (!data.session) setSent("Ouvrez le lien reçu par e-mail pour confirmer votre compte.");
    },
    forgotten: async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${location.origin}/auth?mode=nouveau`,
      });
      if (error) throw error;
      // La même réponse, que le compte existe ou non.
      setSent("Si un compte existe avec cette adresse, un lien vient d'être envoyé.");
    },
    renew: async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success("Mot de passe changé");
      await navigate({ to: "/compte", replace: true });
    },
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await run[mode]();
    } catch (reason) {
      toast.error(describeAuthError(reason));
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    const target = `${location.origin}${retour ?? "/compte"}`;
    const { error } = onLovable()
      ? await lovable.auth.signInWithOAuth("google", { redirect_uri: target })
      : await supabase.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: target },
        });
    if (error) toast.error("La connexion avec Google n'a pas marché.");
  };

  if (!DATABASE_CONFIGURED) {
    return (
      <main className="mx-auto flex min-h-[80dvh] max-w-md flex-col justify-center px-6">
        <h1 className="text-2xl font-semibold">Comptes indisponibles</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          La base de données du site n'est pas reliée. La carte du ciel fonctionne sans compte.
        </p>
        <Link to="/" className="mt-6 text-sm text-primary">
          ← Retour au ciel
        </Link>
      </main>
    );
  }

  const linkExpired = mode === "renew" && !user;

  return (
    <main className="mx-auto flex min-h-[90dvh] max-w-md flex-col justify-center px-6 py-10">
      <p className="label-caps text-primary">Carte du Ciel</p>
      <h1 className="mt-2 text-2xl font-semibold">{TITLES[mode]}</h1>
      {sent ? (
        <p className="mt-4 text-sm" role="status">
          {sent}
        </p>
      ) : (
        <>
          {google && (mode === "signin" || mode === "signup") && (
            <Button className="mt-6" variant="secondary" onClick={signInWithGoogle}>
              Continuer avec Google
            </Button>
          )}
          <form onSubmit={submit} className="mt-6 space-y-4">
            {mode === "signup" && (
              <div>
                <Label htmlFor="name">Pseudonyme, visible par tous</Label>
                <Input
                  id="name"
                  required
                  maxLength={60}
                  autoComplete="nickname"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            )}
            {mode !== "renew" && (
              <div>
                <Label htmlFor="email">E-mail</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
            )}
            {mode !== "forgotten" && (
              <div>
                <Label htmlFor="password">Mot de passe</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={mode === "signin" ? undefined : PASSWORD_LENGTH}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {mode !== "signin" && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Au moins {PASSWORD_LENGTH} caractères.
                  </p>
                )}
              </div>
            )}
            {mode === "signup" && (
              <div className="flex gap-3">
                <Checkbox
                  id="terms"
                  checked={accepted}
                  onCheckedChange={(checked) => setAccepted(checked === true)}
                />
                <TermsLabel htmlFor="terms" />
              </div>
            )}
            <Button
              type="submit"
              className="w-full"
              disabled={busy || linkExpired || (mode === "signup" && !accepted)}
            >
              {SUBMIT_LABELS[mode]}
            </Button>
            {linkExpired && (
              <p className="text-sm text-muted-foreground">
                Ouvrez cette page avec le lien reçu par e-mail. S'il a expiré, demandez-en un autre.
              </p>
            )}
          </form>
        </>
      )}
      <div className="mt-6 flex flex-col items-start gap-3 text-sm text-muted-foreground">
        {mode === "signin" && (
          <>
            <button className="underline" onClick={() => change("signup")}>
              Pas encore de compte ? En créer un
            </button>
            <button className="underline" onClick={() => change("forgotten")}>
              Mot de passe oublié
            </button>
          </>
        )}
        {mode === "renew" && (
          <button className="underline" onClick={() => change("forgotten")}>
            Demander un autre lien
          </button>
        )}
        {mode !== "signin" && (
          <button className="underline" onClick={() => change("signin")}>
            J'ai déjà un compte
          </button>
        )}
        <Link to="/" className="text-primary">
          ← Retour au ciel
        </Link>
      </div>
    </main>
  );
}
