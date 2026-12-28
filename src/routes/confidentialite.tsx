import { createFileRoute, Link } from "@tanstack/react-router";
import { MINIMUM_AGE, PUBLISHER } from "@/config/site";
import { LegalPage } from "@/features/legal/LegalPage";
import { Contact } from "./mentions-legales";

export const Route = createFileRoute("/confidentialite")({
  head: () => ({ meta: [{ title: "Confidentialité — Carte du Ciel" }] }),
  component: PrivacyPage,
});

const DATA = [
  {
    what: "E-mail et mot de passe chiffré",
    why: "Vous connecter",
    basis: "le contrat",
    until: "La suppression du compte",
  },
  {
    what: "Pseudonyme, présentation, région, image, publications, commentaires, photos",
    why: "La communauté. Ils sont publics",
    basis: "le contrat",
    until: "Votre suppression, ou celle du compte",
  },
  {
    what: "Favoris, lieux et carnet",
    why: "Les retrouver partout. Vous seul les voyez",
    basis: "le contrat",
    until: "Votre suppression, ou celle du compte",
  },
  {
    what: "Observations de Cosmos Live, avec leur position",
    why: "Recouper les témoignages",
    basis: "le contrat",
    until: "La suppression du compte. Reste alors une position arrondie à 10 km, sans nom",
  },
  {
    what: "Formule, crédits utilisés et date de chaque usage de l'IA",
    why: "Compter vos crédits",
    basis: "le contrat",
    until: "La suppression du compte",
  },
  {
    what: "Factures",
    why: "La comptabilité",
    basis: "la loi",
    until: "La durée fixée par la loi, chez Stripe",
  },
  {
    what: "Adresse IP et heure des visites",
    why: "Faire marcher et protéger le site",
    basis: "l'intérêt légitime",
    until: "Quelques jours, dans les journaux des hébergeurs",
  },
] as const;

function PrivacyPage() {
  return (
    <LegalPage
      title="Confidentialité"
      subtitle="Ce que le site garde, pourquoi, et comment l'effacer"
      sections={[
        {
          title: "En bref",
          body: (
            <ul className="space-y-1">
              <li>Pas de publicité, pas de mesure d'audience, aucune donnée vendue.</li>
              <li>La carte du ciel marche sans compte.</li>
              <li>
                Vous pouvez télécharger ou effacer toutes vos données depuis{" "}
                <Link to="/compte">votre compte</Link>.
              </li>
            </ul>
          ),
        },
        {
          title: "Ce que le site garde",
          body: (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Données</th>
                    <th className="py-2 pr-4 font-medium">Pourquoi</th>
                    <th className="py-2 font-medium">Jusqu'à</th>
                  </tr>
                </thead>
                <tbody>
                  {DATA.map(({ what, why, basis, until }) => (
                    <tr key={what} className="border-t border-border/60 align-top">
                      <td className="py-2 pr-4">{what}</td>
                      <td className="py-2 pr-4">
                        {why} <span className="text-muted-foreground">({basis})</span>
                      </td>
                      <td className="py-2">{until}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        {
          title: "Vega et l'analyse des photos",
          body: (
            <>
              <p>
                Quand vous posez une question, votre texte, l'heure, la direction de votre téléphone
                et votre position arrondie à environ 10 km partent vers le service d'IA de Lovable,
                qui utilise un modèle de Google. Pour une analyse, votre photo part aussi. Votre nom
                et votre e-mail ne sont jamais envoyés.
              </p>
              <p>
                Le site ne garde pas vos conversations. N'écrivez rien d'intime dans vos questions.
                La dictée vocale est celle de votre navigateur : selon sa marque, il peut envoyer
                votre voix à son éditeur pour la transcrire.
              </p>
            </>
          ),
        },
        {
          title: "Votre position",
          body: (
            <p>
              Le lieu choisi pour la carte reste dans votre navigateur. Il n'est envoyé que si vous
              l'enregistrez dans votre compte, si vous interrogez Vega (arrondi) ou si vous signalez
              un phénomène dans Cosmos Live. Les informations de lieu cachées dans vos photos de la
              galerie sont retirées avant l'envoi. Les fichiers bruts d'AstroStack sont envoyés tels
              quels, sans être publiés.
            </p>
          ),
        },
        {
          title: "Qui reçoit des données",
          body: (
            <>
              <ul className="space-y-1">
                <li>Vercel, qui héberge le site</li>
                <li>Supabase, qui garde les comptes, les textes et les photos</li>
                <li>Cloudflare, pour les fichiers bruts d'AstroStack quand il est activé</li>
                <li>Lovable et Google, pour l'IA</li>
                <li>Stripe, pour le paiement</li>
              </ul>
              <p>
                Les images de la carte viennent directement des observatoires (CDS de Strasbourg,
                ESA, STScI, NOIRLab, IRSA), de Wikimedia Commons et d'OpenStreetMap. Comme pour
                toute page web, ils voient votre adresse IP.
              </p>
              <p>
                Certains de ces services sont aux États-Unis. Ces envois sont encadrés par les
                accords prévus par le droit européen et suisse.
              </p>
            </>
          ),
        },
        {
          title: "Dans votre navigateur",
          body: (
            <p>
              Le site n'utilise aucun traceur. Il garde seulement ce qui le fait marcher : votre
              session, votre lieu et vos réglages d'affichage.
            </p>
          ),
        },
        {
          title: "Vos droits",
          body: (
            <>
              <p>
                Vous pouvez voir, corriger, emporter ou effacer vos données, et vous opposer à leur
                usage. Faites-le depuis <Link to="/compte">votre compte</Link> ou écrivez à{" "}
                <Contact />. Le responsable est {PUBLISHER.name}.
              </p>
              <p>
                Vous pouvez aussi vous plaindre à l'autorité de votre pays, comme la CNIL en France,
                l'APD en Belgique ou le PFPDT en Suisse.
              </p>
              <p>Un compte demande d'avoir au moins {MINIMUM_AGE} ans.</p>
            </>
          ),
        },
      ]}
    />
  );
}
