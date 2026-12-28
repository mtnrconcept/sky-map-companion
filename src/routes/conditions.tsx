import { createFileRoute, Link } from "@tanstack/react-router";
import { MINIMUM_AGE, PUBLISHER, SITE_NAME } from "@/config/site";
import { AI_ACTIONS, describePrice, PLANS } from "@/features/billing/domain/plans";
import { WITHDRAWAL_DAYS } from "@/features/billing/domain/withdrawal";
import { LegalPage } from "@/features/legal/LegalPage";
import { Contact } from "./mentions-legales";

export const Route = createFileRoute("/conditions")({
  head: () => ({ meta: [{ title: "Conditions — Carte du Ciel" }] }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalPage
      title="Conditions d'utilisation et de vente"
      subtitle="Les règles du site, des publications et des abonnements"
      sections={[
        {
          title: "1. Le service",
          body: (
            <>
              <p>
                {SITE_NAME} est édité par {PUBLISHER.name} (voir les{" "}
                <Link to="/mentions-legales">mentions légales</Link>). Il montre le ciel, aide à
                préparer des observations et permet de partager des photos. La carte est gratuite et
                sans compte.
              </p>
              <p>
                <strong>
                  Ne regardez jamais le Soleil à l'œil nu, aux jumelles ou au télescope sans filtre
                  prévu pour cela : la perte de la vue est immédiate et définitive.
                </strong>
              </p>
            </>
          ),
        },
        {
          title: "2. Votre compte",
          body: (
            <p>
              Il faut avoir au moins {MINIMUM_AGE} ans, et pouvoir passer un contrat pour s'abonner.
              Gardez votre mot de passe pour vous. Vous pouvez supprimer votre compte à tout moment.
            </p>
          ),
        },
        {
          title: "3. Vos photos et vos textes",
          body: (
            <>
              <p>
                Ils restent à vous. Vous autorisez seulement le site à les conserver, les adapter au
                format des écrans et les afficher aux visiteurs, gratuitement, tant que vous les
                laissez en ligne. Pour une image envoyée à la mosaïque par AstroStack, cela comprend
                son alignement et son empilement avec d'autres.
              </p>
              <p>En publiant une photo, vous confirmez :</p>
              <ul className="space-y-1">
                <li>que vous l'avez prise, ou que son auteur vous a donné son accord ;</li>
                <li>qu'elle n'a pas été fabriquée par une IA ;</li>
                <li>qu'elle ne montre personne sans son accord.</li>
              </ul>
            </>
          ),
        },
        {
          title: "4. Ce qui est interdit",
          body: (
            <p>
              Les contenus illégaux, haineux, violents ou sexuels, le harcèlement, la publicité, les
              données d'autres personnes, les fausses photos du ciel, et tout ce qui gêne le site :
              copie automatique en masse, contournement des limites, revente de l'IA.
            </p>
          ),
        },
        {
          title: "5. Signalement et modération",
          body: (
            <>
              <p>
                Tout le monde peut signaler un contenu. Trois signalements de personnes différentes
                le masquent automatiquement, en attendant qu'une personne décide de le garder, de le
                masquer ou de le supprimer. Un compte qui recommence peut être fermé.
              </p>
              <p>
                Si vous n'êtes pas d'accord avec une décision, écrivez à <Contact /> : elle sera
                relue par une personne.
              </p>
            </>
          ),
        },
        {
          title: "6. L'intelligence artificielle",
          body: (
            <p>
              Vega et l'analyse des photos sont des machines. Elles peuvent se tromper : vérifiez
              avant de compter dessus, surtout pour votre sécurité. Les images de la carte, elles,
              ne sont pas fabriquées par IA.
            </p>
          ),
        },
        {
          title: "7. Formules et crédits",
          body: (
            <>
              <ul className="space-y-1">
                {PLANS.map((plan) => (
                  <li key={plan.id}>
                    {plan.name} : {describePrice(plan, "month")} ou {describePrice(plan, "year")},
                    avec {plan.monthlyCredits} crédits par mois
                  </li>
                ))}
              </ul>
              <p>
                Prix toutes taxes comprises. Usage des crédits :{" "}
                {Object.values(AI_ACTIONS)
                  .map(({ credits, label }) => `${label}, ${credits}`)
                  .join(" ; ")}
                . Les crédits sont remis à neuf chaque mois, ne se reportent pas et ne se revendent
                pas. Un crédit est rendu si l'IA ne répond pas.
              </p>
            </>
          ),
        },
        {
          title: "8. Paiement et renouvellement",
          body: (
            <p>
              Le paiement passe par Stripe. L'abonnement commence dès le paiement et se renouvelle
              chaque mois ou chaque an, au même prix, jusqu'à sa résiliation. Si un paiement échoue,
              l'IA est mise en pause. Une hausse de prix ne touche pas un abonnement en cours sans
              votre accord.
            </p>
          ),
        },
        {
          title: "9. Résilier",
          body: (
            <p>
              À tout moment, en quelques clics, depuis <Link to="/compte">votre compte</Link>. La
              formule reste ouverte jusqu'à la fin de la période payée, puis plus rien n'est
              prélevé.
            </p>
          ),
        },
        {
          title: "10. Droit de rétractation",
          body: (
            <>
              <p>
                Vous avez {WITHDRAWAL_DAYS} jours après la commande pour changer d'avis, sans donner
                de raison, avec « Se rétracter du contrat ici » dans{" "}
                <Link to="/compte">votre compte</Link>. L'abonnement s'arrête aussitôt et vous
                recevez un accusé de réception.
              </p>
              <p>
                Comme le service commence tout de suite à votre demande, le remboursement est
                diminué de la part des crédits déjà utilisés. Exemple : 25 crédits utilisés sur 100
                laissent 75 % remboursés. Il part le jour même, sur le même moyen de paiement.
              </p>
              <p>
                Vous pouvez aussi écrire à <Contact /> : « Je me rétracte de mon abonnement à{" "}
                {SITE_NAME}, commandé le… », avec votre nom et l'e-mail du compte.
              </p>
            </>
          ),
        },
        {
          title: "11. Pannes et responsabilité",
          body: (
            <p>
              Le site dépend de services extérieurs et peut s'arrêter un moment. Si une formule
              payée reste inutilisable, demandez un remboursement en rapport avec la durée de la
              panne. Rien ici ne retire les garanties que la loi donne aux consommateurs, dont la
              garantie légale de conformité des services numériques.
            </p>
          ),
        },
        {
          title: "12. Changements et désaccords",
          body: (
            <>
              <p>
                Si ces conditions changent, votre accord est demandé à nouveau. En cas de désaccord,
                écrivez d'abord à <Contact />.
              </p>
              {PUBLISHER.mediator && <p>Médiateur de la consommation : {PUBLISHER.mediator}</p>}
              <p>
                Le droit applicable est celui du pays de l'éditeur
                {PUBLISHER.country && ` (${PUBLISHER.country})`}. Un consommateur garde toujours la
                protection de la loi de son pays et peut saisir ses tribunaux.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
