import { Link } from "@tanstack/react-router";
import { SITE_AUTHOR } from "@/config/site";

const links = [
  { to: "/formules", label: "Formules" },
  { to: "/conditions", label: "Conditions" },
  { to: "/confidentialite", label: "Confidentialité" },
  { to: "/mentions-legales", label: "Mentions légales" },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-background">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-5 text-xs text-muted-foreground">
        <p className="mr-auto">Créé par {SITE_AUTHOR}</p>
        {links.map(({ to, label }) => (
          <Link key={to} to={to} className="py-1 hover:text-foreground">
            {label}
          </Link>
        ))}
      </div>
    </footer>
  );
}
