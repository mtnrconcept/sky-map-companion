# Droits des images de la carte

Relevé fait le 26 décembre 2026 sur les pages officielles, complété le 28 décembre pour un usage payant. Ce n'est pas un avis de juriste.

Le code tient la même liste dans `src/features/mosaic/domain/image-rights.ts`. La carte affiche le crédit et la licence de chaque source à l'écran, et le crédit de chaque photo.

| Source                                              | Où elle sert                                     | Licence écrite                                                                                                                      | Ce qu'elle demande                                                                        |
| --------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Photos ESA/Hubble, ESA/Webb, ESO et NOIRLab (1 414) | photos fines                                     | CC BY 4.0, vérifiée photo par photo lors du recensement                                                                             | crédit complet et visible, avec un lien                                                   |
| Rubin, premières images                             | amas de la Vierge, Lagune, Trifide               | [CC BY 4.0](https://rubinobservatory.org/gallery/media-policy)                                                                      | crédit « RubinObs/NOIRLab/SLAC/NSF/DOE/AURA »                                             |
| DESI Legacy Surveys et DECaPS                       | étoiles affinées du sud                          | [CC BY 4.0](https://www.legacysurvey.org/acknowledgment/)                                                                           | crédit mot pour mot « Legacy Surveys / D. Lang (Perimeter Institute) »                    |
| Mosaïque d'Andromède (`heic2501a`)                  | toute la galaxie d'Andromède                     | [CC BY 4.0](https://esahubble.org/images/heic2501a/)                                                                                | crédit « NASA, ESA, B. Williams (University of Washington) »                              |
| PHAT (Andromède)                                    | photos fines                                     | [CC BY 4.0](https://archive.stsci.edu/publishing/data-use), règle des produits scientifiques déposés sur MAST                       | citer l'équipe PHAT et MAST                                                               |
| SDSS DR9                                            | deux pièces près du cœur d'Andromède             | [CC BY](https://www.sdss.org/collaboration/)                                                                                        | crédit « Sloan Digital Sky Survey »                                                       |
| Pan-STARRS                                          | étoiles affinées du nord, pièces sous les photos | [domaine public](https://archive.stsci.edu/publishing/data-use), règle générale de MAST vers laquelle renvoie la page de Pan-STARRS | citer le PS1 Science Consortium                                                           |
| Euclid Q1, Q2 et DR1                                | champs profonds                                  | [CC BY-NC 3.0 IGO](https://www.cosmos.esa.int/web/euclid/dr1-data-credits)                                                          | crédit « ESA Euclid/Euclid Consortium/NASA/… » ; **aucun usage commercial**               |
| DSS2                                                | fond de tout le ciel                             | [CC BY-NC-SA 4.0](https://archive.stsci.edu/publishing/data-use)                                                                    | crédit, partage dans les mêmes conditions ; **aucun usage commercial**                    |
| Carte des étoiles Gaia DR4                          | fond de tout le ciel quand DSS2 est exclu        | [CC BY-SA 3.0 IGO](https://skies.esac.esa.int/Gaia/dr4/RGB/properties)                                                              | crédit « ESA/Gaia/DPAC », S. Moreira et A. Moitinho ; même licence en cas de modification |
| SkyMapper DR4                                       | pièces sous les photos du sud                    | **aucune trouvée**                                                                                                                  | à demander à l'Australian National University                                             |
| COSMOS-Web                                          | un champ du James-Webb                           | **aucune trouvée** ; l'équipe demande une citation                                                                                  | à demander à l'équipe COSMOS-Web                                                          |

Le CDS de Strasbourg fabrique et sert une partie de ces tuiles ; il place ses assemblages sous licence ODbL 1.0.

## Retirer les images sans licence écrite

Enlever `"unclear"` de `SHOWN_RIGHTS`, dans `image-rights.ts`. SkyMapper et COSMOS-Web disparaissent aussitôt : le fond DSS2 reprend leur place, et rien d'autre n'est à changer.

Le site ne garde aucune copie de ces images : il ne contient que leurs positions et de petites grilles de correction. Les tuiles viennent des serveurs d'origine.

## Vendre des abonnements

Vendre des abonnements est un usage commercial. Avec `VITE_SITE_COMMERCIAL=1`, `shownRights()` ne garde que les licences ouvertes :

- DSS2, Euclid, SkyMapper et COSMOS-Web ne sont plus demandés à leurs serveurs ;
- la carte Gaia devient le fond de tout le ciel. Elle montre les étoiles et la Voie lactée, pas les nébuleuses entre deux photos ;
- les photos fines de Hubble, Webb, l'ESO et NOIRLab restent.

Sans cette variable, la carte ne change pas et le paiement reste fermé. Pour garder DSS2 sur un site payant, il faut un accord écrit du STScI, à demander par la page [Data Use](https://archive.stsci.edu/publishing/data-use).

Le film « L'Univers à pied » montre des images DSS2 et Euclid : il ne peut pas servir de publicité à un site payant.

## Autres images du site

- Pages Ressources : photos de l'ESO, de NOIRLab et d'ESA/Hubble (CC BY 4.0), avec leur crédit cliquable. La liste est dans `src/data/resource-pictures.ts`.
- Fiches d'objets : recherche sur Wikimedia Commons, avec auteur, licence et lien en plein écran.
- Photos des membres : chacun déclare en être l'auteur ou avoir son accord, et tout le monde peut signaler.

## Moteur de la carte

Aladin Lite est un logiciel libre sous licence GPL version 3. Elle permet un usage payant, mais demande de donner aux visiteurs le code source de ce qui forme un tout avec lui. Le dépôt du site est public ; il lui manque un fichier de licence, à choisir avec l'auteur du site.
