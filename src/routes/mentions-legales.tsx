import { createFileRoute, Link } from "@tanstack/react-router";
import { PUBLISHER, SITE_AUTHOR, SITE_NAME } from "@/config/site";
import { LegalPage } from "@/features/legal/LegalPage";
import { creditsOf, SHOWN_SLOTS } from "@/features/mosaic/domain/image-rights";

export const Route = createFileRoute("/mentions-legales")({
  head: () => ({ meta: [{ title: "Mentions légales — Carte du Ciel" }] }),
  component: LegalNoticePage,
});

export function Contact() {
  return PUBLISHER.email ? (
    <a href={`mailto:${PUBLISHER.email}`}>{PUBLISHER.email}</a>
  ) : (
    <>l'adresse de contact, publiée ici avant l'ouverture des abonnements</>
  );
}

function LegalNoticePage() {
  return (
    <LegalPage
      title="Mentions légales"
      subtitle="Qui fait ce site, qui l'héberge, d'où viennent les images"
      sections={[
        {
          title: "Éditeur",
          body: (
            <>
              <p>
                {SITE_NAME} (Carte du Ciel) est créé et édité par {PUBLISHER.name}
                {PUBLISHER.name !== SITE_AUTHOR && `, à partir du travail de ${SITE_AUTHOR}`}.
                Responsable de la publication : {SITE_AUTHOR}.
              </p>
              {PUBLISHER.address && (
                <p>
                  Adresse : {PUBLISHER.address}
                  {PUBLISHER.country && `, ${PUBLISHER.country}`}
                </p>
              )}
              {PUBLISHER.registration && <p>Immatriculation : {PUBLISHER.registration}</p>}
              <p>
                Contact : <Contact />
              </p>
            </>
          ),
        },
        {
          title: "Hébergement",
          body: (
            <>
              <p>
                Site : Vercel Inc., 440 N Barranca Avenue #4133, Covina, CA 91723, États-Unis,{" "}
                <a href="https://vercel.com">vercel.com</a>.
              </p>
              <p>
                Comptes, publications et photos : Supabase,{" "}
                <a href="https://supabase.com">supabase.com</a>.
              </p>
            </>
          ),
        },
        {
          title: "Images de la carte",
          body: (
            <>
              <p>
                Le site n'est lié à aucune des institutions citées, et elles ne le recommandent pas.
                Chaque photo garde son crédit complet à l'écran.
              </p>
              <ul className="space-y-1">
                {creditsOf(SHOWN_SLOTS).map((rights) => (
                  <li key={`${rights.credit} ${rights.licence}`}>
                    <a href={rights.creditUrl} target="_blank" rel="noreferrer">
                      {rights.credit}
                    </a>{" "}
                    ({rights.licence})
                  </li>
                ))}
              </ul>
            </>
          ),
        },
        {
          title: "Autres sources",
          body: (
            <ul className="space-y-1">
              <li>
                Photos des objets :{" "}
                <a href="https://commons.wikimedia.org" target="_blank" rel="noreferrer">
                  Wikimedia Commons
                </a>
                , crédit et licence sous chaque photo
              </li>
              <li>
                Fond de Cosmos Live : ©{" "}
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                  les contributeurs d'OpenStreetMap
                </a>
              </li>
              <li>
                Catalogues de la carte : Gaia (ESA/Gaia/DPAC), SIMBAD (CDS, Strasbourg) et 2MASS
                (UMass, IPAC/Caltech, NASA, NSF), affichés avec{" "}
                <a href="https://aladin.cds.unistra.fr" target="_blank" rel="noreferrer">
                  Aladin Lite
                </a>
              </li>
              <li>
                Liste des villes :{" "}
                <a href="https://www.geonames.org" target="_blank" rel="noreferrer">
                  GeoNames
                </a>{" "}
                (CC BY 4.0)
              </li>
              <li>Police IBM Plex : IBM Corp. (licence SIL Open Font 1.1)</li>
            </ul>
          ),
        },
        {
          title: "Signaler un contenu",
          body: (
            <p>
              Avec un compte, utilisez « Signaler » sur le contenu. Sans compte, écrivez à{" "}
              <Contact /> avec l'adresse de la page et la raison. Voir aussi les{" "}
              <Link to="/conditions">conditions</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
