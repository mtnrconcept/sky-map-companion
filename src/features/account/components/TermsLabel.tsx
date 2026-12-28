import { Link } from "@tanstack/react-router";
import { Label } from "@/components/ui/label";
import { MINIMUM_AGE } from "@/config/site";

export function TermsLabel({ htmlFor }: { htmlFor: string }) {
  return (
    <Label htmlFor={htmlFor} className="block leading-relaxed font-normal">
      J'ai au moins {MINIMUM_AGE} ans et j'accepte les{" "}
      <Link to="/conditions" target="_blank" className="text-primary underline">
        conditions d'utilisation
      </Link>
      . La page{" "}
      <Link to="/confidentialite" target="_blank" className="text-primary underline">
        Confidentialité
      </Link>{" "}
      explique ce que le site garde sur moi.
    </Label>
  );
}
