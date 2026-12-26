import { useMemo, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { Loader2, Telescope } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useFavorites } from "@/hooks/useFavorites";
import { lovable } from "@/integrations/lovable/index";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage } from "@/lib/auth-errors";
import { findSkyObject } from "@/lib/sky-objects";
import { useSky } from "@/lib/sky-store";

const MIN_PASSWORD_LENGTH = 8;

export const Route = createFileRoute("/auth")({
  /** `nouveau` : arrivée depuis le lien de réinitialisation reçu par e-mail. */
  validateSearch: z.object({ nouveau: z.boolean().optional().catch(undefined) }),
  head: () => ({
    meta: [
      { title: "Compte — Carte du Ciel" },
      {
        name: "description",
        content:
          "Connectez-vous pour enregistrer vos objets célestes favoris, partager vos photos et contribuer à la mosaïque du ciel.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { user, loading } = useAuth();
  const { nouveau } = Route.useSearch();
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-10">
      <Link to="/" className="label-caps flex items-center gap-2 self-start text-primary">
        <Telescope className="size-4" aria-hidden="true" /> Carte du Ciel
      </Link>
      {loading ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Vérification de votre
          session…
        </p>
      ) : user && nouveau ? (
        <NewPassword />
      ) : user ? (
        <Account user={user} />
      ) : (
        <SignIn expiredLink={nouveau === true} />
      )}
    </main>
  );
}

function Account({ user }: { user: User }) {
  const navigate = useNavigate();
  const { setTarget } = useSky();
  const { favorites, loading, failed } = useFavorites();
  const objects = useMemo(() => {
    const now = new Date();
    return favorites.flatMap((favorite) => findSkyObject(favorite.object_id, now) ?? []);
  }, [favorites]);

  return (
    <>
      <h1 className="mt-2 text-2xl font-semibold">Mon compte</h1>
      <p className="mt-1 text-sm break-all text-muted-foreground">{user.email}</p>

      <h2 className="mt-8 text-base font-semibold">Mes objets favoris</h2>
      {objects.length > 0 ? (
        <ul className="mt-2 max-h-80 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/60">
          {objects.map((object) => (
            <li key={object.key}>
              <button
                type="button"
                className="flex w-full items-baseline justify-between gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent"
                onClick={() => {
                  setTarget(object.key);
                  void navigate({ to: "/" });
                }}
              >
                <span className="font-medium">{object.name}</span>
                <span className="truncate text-xs text-muted-foreground">{object.subtitle}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {loading
            ? "Chargement…"
            : failed
              ? "Vos favoris sont indisponibles pour le moment."
              : "Ouvrez un astre sur la carte, puis « Ajouter aux favoris »."}
        </p>
      )}

      <div className="mt-8 flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/profil/$userId" params={{ userId: user.id }}>
            Mon profil public
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link to="/">Retour au ciel</Link>
        </Button>
        <Button
          variant="ghost"
          onClick={async () => {
            const { error } = await supabase.auth.signOut();
            if (error) toast.error(authErrorMessage(error));
          }}
        >
          Se déconnecter
        </Button>
      </div>
    </>
  );
}

function PasswordField({
  value,
  onChange,
  isNew,
}: {
  value: string;
  onChange: (value: string) => void;
  isNew: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="password">{isNew ? "Nouveau mot de passe" : "Mot de passe"}</Label>
      <Input
        id="password"
        type="password"
        required
        minLength={isNew ? MIN_PASSWORD_LENGTH : undefined}
        autoComplete={isNew ? "new-password" : "current-password"}
        aria-describedby={isNew ? "password-hint" : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {isNew && (
        <p id="password-hint" className="text-xs text-muted-foreground">
          {MIN_PASSWORD_LENGTH} caractères au minimum.
        </p>
      )}
    </div>
  );
}

function NewPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return void toast.error(authErrorMessage(error));
    toast.success("Mot de passe modifié.");
    void navigate({ to: "/auth", search: {}, replace: true });
  }

  return (
    <>
      <h1 className="mt-2 text-2xl font-semibold">Choisir un nouveau mot de passe</h1>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <PasswordField value={password} onChange={setPassword} isNew />
        <Button type="submit" className="w-full" disabled={busy}>
          Enregistrer
        </Button>
      </form>
    </>
  );
}

type Mode = "signin" | "signup" | "forgot";

const TITLES: Record<Mode, string> = {
  signin: "Se connecter",
  signup: "Créer un compte",
  forgot: "Mot de passe oublié",
};
const ACTIONS: Record<Mode, string> = {
  signin: "Se connecter",
  signup: "Créer mon compte",
  forgot: "Recevoir un lien par e-mail",
};

/** Le relais de connexion de Lovable n'existe que sur ses propres domaines. */
const isLovableHost = () =>
  /\.(lovable\.app|lovableproject\.com|lovable\.dev)$/.test(location.host);

async function signInWithGoogle() {
  if (isLovableHost()) {
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: location.origin });
    if (result.error) throw result.error;
    return;
  }
  // Sans ce contrôle, un fournisseur inactif mènerait à une page d'erreur technique.
  const settings = await fetch(`${import.meta.env["VITE_SUPABASE_URL"]}/auth/v1/settings`, {
    headers: { apikey: String(import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]) },
  });
  const { external } = (await settings.json()) as { external?: { google?: boolean } };
  if (!external?.google) throw Object.assign(new Error(), { code: "provider_disabled" });
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${location.origin}/auth` },
  });
  if (error) throw error;
}

function SignIn({ expiredLink }: { expiredLink: boolean }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(expiredLink ? "forgot" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    if (mode === "signin") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      void navigate({ to: "/" });
    } else if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: `${location.origin}/auth` },
      });
      if (error) throw error;
      if (data.session) void navigate({ to: "/" });
      else toast.success("Ouvrez l'e-mail que nous venons d'envoyer pour confirmer votre compte.");
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${location.origin}/auth?nouveau=true`,
      });
      if (error) throw error;
      toast.success("Si un compte existe à cette adresse, un lien vient d'y être envoyé.");
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="mt-2 text-2xl font-semibold">{TITLES[mode]}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {expiredLink
          ? "Ce lien n'est plus valable. Demandez-en un nouveau."
          : "Pour retrouver vos favoris, publier vos photos et contribuer à la mosaïque."}
      </p>

      {mode !== "forgot" && (
        <Button
          className="mt-6"
          variant="secondary"
          disabled={busy}
          onClick={() => void run(signInWithGoogle)}
        >
          Continuer avec Google
        </Button>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(send);
        }}
        className="mt-6 space-y-4"
      >
        <div className="space-y-1.5">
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
        {mode !== "forgot" && (
          <PasswordField value={password} onChange={setPassword} isNew={mode === "signup"} />
        )}
        <Button type="submit" className="w-full" disabled={busy}>
          {ACTIONS[mode]}
        </Button>
      </form>

      <div className="mt-4 flex flex-wrap justify-between gap-x-4">
        <Button
          variant="link"
          className="px-0 text-muted-foreground"
          onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
        >
          {mode === "signin" ? "Créer un compte" : "J'ai déjà un compte"}
        </Button>
        {mode === "signin" && (
          <Button
            variant="link"
            className="px-0 text-muted-foreground"
            onClick={() => setMode("forgot")}
          >
            Mot de passe oublié ?
          </Button>
        )}
      </div>
    </>
  );
}
