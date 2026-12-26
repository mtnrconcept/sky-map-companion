# Droits des images de la carte

Relevé fait le 26 décembre 2026 sur les pages officielles, pour un usage personnel et non commercial. À refaire avant d'ouvrir l'outil au public.

Le code tient la même liste dans `src/features/mosaic/domain/image-rights.ts`. La carte affiche le crédit et la licence de chaque source à l'écran, et le crédit de chaque photo.

| Source                                              | Où elle sert                                     | Licence écrite                                                                                                                      | Ce qu'elle demande                                                          |
| --------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Photos ESA/Hubble, ESA/Webb, ESO et NOIRLab (1 414) | photos fines                                     | CC BY 4.0, vérifiée photo par photo lors du recensement                                                                             | crédit complet et visible, avec un lien                                     |
| Rubin, premières images                             | amas de la Vierge, Lagune, Trifide               | [CC BY 4.0](https://rubinobservatory.org/gallery/media-policy)                                                                      | crédit « RubinObs/NOIRLab/SLAC/NSF/DOE/AURA »                               |
| DESI Legacy Surveys et DECaPS                       | étoiles affinées du sud                          | [CC BY 4.0](https://www.legacysurvey.org/acknowledgment/)                                                                           | crédit mot pour mot « Legacy Surveys / D. Lang (Perimeter Institute) »      |
| Mosaïque d'Andromède (`heic2501a`)                  | toute la galaxie d'Andromède                     | [CC BY 4.0](https://esahubble.org/images/heic2501a/)                                                                                | crédit « NASA, ESA, B. Williams (University of Washington) »                |
| PHAT (Andromède)                                    | photos fines                                     | [CC BY 4.0](https://archive.stsci.edu/publishing/data-use), règle des produits scientifiques déposés sur MAST                       | citer l'équipe PHAT et MAST                                                 |
| SDSS DR9                                            | deux pièces près du cœur d'Andromède             | [CC BY](https://www.sdss.org/collaboration/)                                                                                        | crédit « Sloan Digital Sky Survey »                                         |
| Pan-STARRS                                          | étoiles affinées du nord, pièces sous les photos | [domaine public](https://archive.stsci.edu/publishing/data-use), règle générale de MAST vers laquelle renvoie la page de Pan-STARRS | citer le PS1 Science Consortium                                             |
| Euclid Q1, Q2 et DR1                                | champs profonds                                  | [CC BY-NC 3.0 IGO](https://www.cosmos.esa.int/web/euclid/dr1-data-credits)                                                          | crédit « ESA Euclid/Euclid Consortium/NASA/… » ; **aucun usage commercial** |
| DSS2                                                | fond de tout le ciel                             | [CC BY-NC-SA 4.0](https://archive.stsci.edu/publishing/data-use)                                                                    | crédit, partage dans les mêmes conditions ; **aucun usage commercial**      |
| SkyMapper DR4                                       | pièces sous les photos du sud                    | **aucune trouvée**                                                                                                                  | à demander à l'Australian National University                               |
| COSMOS-Web                                          | un champ du James-Webb                           | **aucune trouvée** ; l'équipe demande une citation                                                                                  | à demander à l'équipe COSMOS-Web                                            |

Le CDS de Strasbourg fabrique et sert une partie de ces tuiles ; il place ses assemblages sous licence ODbL 1.0.

## Retirer les images sans licence écrite

Enlever `"unclear"` de `SHOWN_RIGHTS`, dans `image-rights.ts`. SkyMapper et COSMOS-Web disparaissent aussitôt : le fond DSS2 reprend leur place, et rien d'autre n'est à changer.

Le site ne garde aucune copie de ces images : il ne contient que leurs positions et de petites grilles de correction. Les tuiles viennent des serveurs d'origine.

Un usage commercial demanderait de remplacer aussi DSS2 et Euclid.
