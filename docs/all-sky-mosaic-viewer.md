# Viewer de mosaïque tout-ciel

## Contrat visuel

La page `/mosaic` représente la sphère céleste complète et ne dépend pas du catalogue `astro_objects` pour autoriser la navigation.

- Le fond est le relevé DSS2, à tous les zooms. Au zoom rapproché, il est affiné dans le navigateur. Au zoom le plus fort, et seulement là où elles existent, des images spatiales plus fines prennent le relais.
- Deux cases, sous « Couches affichées », permettent de couper l'affinage du fond ou les images spatiales.
- La mosaïque Sky Map est masquée par défaut ; un bouton l'affiche. Le bouton « Zones à observer » teinte en rouge le ciel non couvert.
- « Voir une image ultra-détaillée » emmène sur une image vérifiée au hasard ; « Zones ultra-détaillées » les montre toutes en bleu.
- Les HiPS externes restent servis par leurs producteurs/CDS. Ils ne sont jamais recopiés dans Supabase Storage.
- Le pan et le zoom restent libres sur toutes les coordonnées ICRS.
- La projection Aitoff est la vue initiale tout-ciel ; une projection SIN reste disponible pour l'exploration locale.

## Fond du ciel

Un seul relevé, DSS2, sert de fond à tous les zooms : les couleurs ne changent pas et les étoiles ne bougent pas.

DSS2 s'arrête à 0,8″/pixel (niveau N9) et ses étoiles sont floues. Le dossier `sharpen/` en calcule une version plus fine :

| Couche           | Niveaux    | Contenu                                                                                        |
| ---------------- | ---------- | ---------------------------------------------------------------------------------------------- |
| fond             | N0 à N8    | DSS2 publié                                                                                    |
| fond             | N9         | DSS2 recalé sur les étoiles de Pan-STARRS (il est décalé de 0,6″ en moyenne)                   |
| détail au-dessus | N10 et N11 | nébuleuses et couleurs de DSS2, étoiles et relief fin de Pan-STARRS ; transparent en attendant |

- `recipe.ts` décrit les étapes, `align.ts` mesure le décalage, `filters.ts` contient les filtres.
- `sharp-sky.ts` présente ces deux couches à Aladin comme des relevés ordinaires : il répond lui-même aux adresses `/api/mosaic/dss2/…` et confie le calcul à trois processus en arrière-plan.
- Rien n'est stocké ni recopié sur un serveur : la licence de DSS2 ne le permet pas.
- Pan-STARRS s'arrête à −30° de déclinaison. Plus au sud, ou s'il ne répond pas, DSS2 est seulement lissé.

## Apparition progressive

Rien n'apparaît d'un coup : l'opacité de chaque couche dépend du zoom (`opacityAt` dans `domain/layer-plan.ts`).

| Couche                          | Invisible à partir de | Entièrement visible à |
| ------------------------------- | --------------------- | --------------------- |
| détail du fond                  | 0,8″ par pixel        | 0,4″ par pixel        |
| Webb, Hubble, Euclid            | 0,6″ par pixel        | 0,2″ par pixel        |
| publications Sky Map détaillées | 6″ par pixel          | 3″ par pixel          |

Le chargement commence dès le début du fondu. Après un zoom brusque, une couche attend ses premières images puis monte en une demi-seconde. Elle s'efface de la même façon avant d'être retirée de la mémoire.

## Images ultra-détaillées

Elles sont entièrement visibles sous 0,2″ par pixel d'écran, quand le fond n'a plus de détail à donner. Du dessous vers le dessus : Euclid Q1, Euclid DR1, Hubble, PHAT, COSMOS-Web, Webb. Une image entièrement cachée par une autre n'est pas téléchargée.

Rien n'est copié : les tuiles restent chez leurs producteurs, qui sont crédités sous la carte. Euclid Q1 est sous licence CC BY-NC 3.0 IGO, donc sans usage commercial.

`data/deep-sky.json` contient les zones vérifiées par l'outil `scripts/deep-sky/deep_sky_catalog.py`. Une image est acceptée si :

- ses étoiles font moins de 0,8″, contre 1,2″ pour Pan-STARRS ;
- ses étoiles tombent à moins de 0,35″ de celles du fond ou du catalogue Gaia DR3, ce qui départage car Pan-STARRS est lui-même décalé jusqu'à 0,45″ par endroits.

Une image impossible à vérifier est écartée. Pour chercher de nouveaux relevés, puis mettre le fichier à jour (avec les paquets Python de `workers/science`) :

```bash
python scripts/deep-sky/deep_sky_catalog.py discover
```

```bash
python scripts/deep-sky/deep_sky_catalog.py --cache-dir /tmp/deep verify --output src/features/mosaic/data/deep-sky.json
```

### Aucun bord visible

Les collections publiées juxtaposent leurs photos telles quelles : bords francs, couleurs différentes, simple moyenne là où elles se chevauchent. L'outil `scripts/deep-sky/seamless_catalog.py` mesure une fois pour toutes la correction à appliquer à chaque groupe de photos :

1. il lit le contour exact de chaque photo dans l'index de la collection, et les coins sans données dans les aperçus de l'ESA ;
2. il mesure le saut de couleur à chaque contour, puis l'annule par une correction qui s'étale sur toute la photo (raccord par gradients, comme pour un panorama) ;
3. la même correction amène les couleurs du fond DSS2 au bord extérieur, où la photo devient peu à peu transparente. Sur un fond très clair, ce fondu est plus large, arrondi, et suit les formes de l'image ;
4. là où DSS2 est grillé autour des photos, il autorise le relief de la nébuleuse vu par Pan-STARRS, dans les tons de DSS2 (« halo »).

Le résultat tient dans `src/features/mosaic/data/blend/` : de petites grilles, sans aucune image copiée. Un visiteur ne télécharge que les fichiers de la région qu'il regarde. Pour les refaire, après `deep_sky_catalog.py` ou quand une collection change :

```bash
python scripts/deep-sky/seamless_catalog.py --cache-dir /tmp/deep --catalog src/features/mosaic/data/deep-sky.json --output src/features/mosaic/data/blend
```

Cette commande met aussi à jour les zones entièrement opaques de `deep-sky.json`, car une photo fondue ne cache plus le fond jusqu'à son bord.

Dans le navigateur, le dossier `seamless/` applique ces corrections : `seamless-sky.ts` répond aux adresses `/api/mosaic/deep/…`, `blend.ts` corrige chaque tuile en arrière-plan. Il écarte les pixels mélangés des contours et étale ce qui reste d'écart entre les deux côtés. Les photos dont la position a été refusée ne sont plus affichées du tout. Un navigateur incapable de ces calculs montre les images telles que publiées.

Un nouveau relevé s'ajoute dans `DEEP_SURVEYS` (outil), `HIPS_SURVEYS` et `DEEP_SLOTS` (viewer), après l'avoir regardé : les relevés GOODS, MATLAS, Fornax, HSC, CFHTLS, Rubin First Look et les premières images d'Euclid ont été écartés, pour leurs fausses couleurs ou parce qu'ils ne sont pas plus fins que le fond.

## Chargement et mémoire

- Aladin ne demande que les tuiles visibles et recouvrant l'empreinte `Moc.fits` du HiPS.
- `lib/image-layer-stack.ts` retire réellement une couche qui n'est plus voulue. À opacité 0, Aladin 3.8.2 continuerait de télécharger ses tuiles et de garder ses textures.
- Un fond opaque n'est montré qu'une fois ses tuiles reçues, et l'ancien n'est retiré qu'ensuite : la carte ne devient jamais noire.
- `releaseAladin` arrête la boucle de rendu et libère le contexte WebGL quand la page est quittée.
- Une panne d'un relevé externe ne fait pas tomber la carte : le plan est recalculé sans lui, puis il est réessayé après une minute.

## HiPS global Sky Map (`/api/mosaic/hips`)

- `Moc.fits` : cellules réellement publiées, calculées avec les mêmes filtres que `resolve_global_mosaic_tile`. L'en-tête `X-Sky-Map-Revision` change à chaque publication.
- `r-<révision>/…` : mêmes ressources, mises en cache durablement puisque leur contenu ne change plus. Sans révision, le cache reste court.
- Cellule non couverte : 404, donc transparente.
- `Norder3/Allsky.webp` : 404 volontaire. L'aperçu stocké est peint en rouge opaque et masquerait le fond ; Aladin charge à la place quelques tuiles d'ordre bas.

## Attribution d'une zone

- Un clic choisit la cellule HEALPix sous le curseur, à l'ordre du zoom : N9 sous 7,5° de champ, N8 sous 15°, N7 sous 30°, N6 sous 60°. Au-delà, la carte demande de zoomer. La règle est dans `domain/cell-selection.ts`.
- `/api/mosaic/cells` donne le détenteur de cette cellule précise, à cet ordre. Une même région peut donc être attribuée en « Découverte » et libre en « Haute définition ».
- `ARCHIVE_CELLS_RECLAIMABLE` doit passer à `true` avec la migration `*_fair_mosaic_rewards.sql` : une cellule d'archive devient alors « encore à gagner ». Un test échoue tant que les deux ne concordent pas.
- `/astrostack?order=…&cell=…` reçoit la zone. L'objet du catalogue n'est présélectionné que s'il recouvre la cellule, car chaque dépôt entre dans l'empilement de son objet.

## Catalogues locaux

- `stars.json` : positions Hipparcos-2 (VizieR I/311) portées à l'époque 2012,5, celle des images Pan-STARRS ; deux étoiles doubles viennent du Bright Star Catalogue (V/50).
- `dso.json` : galaxies, amas globulaires et nébuleuses planétaires placés selon Corwin, « Accurate Positions for the NGC/IC Objects » (VII/239A). Les amas ouverts et grandes nébuleuses, sans centre net, gardent leur position, sauf deux qui étaient hors de l'objet (C13, M103).

## Raffinement Sky Map

Deux publications propriétaires et immuables peuvent être affichées au-dessus des références :

- `hips-ivoa/public-optical-r/current.json` : produit standard, actuellement construit à N9 pour la couverture optique `r` validée ;
- `hips-ivoa/public-optical-r-deep/current.json` : produit Deep facultatif, construit uniquement à partir de sources dont l'échelle de pixel astrométrique native est suffisamment fine.

Le frontend accepte les ordres HiPS standards jusqu'à N29 afin de ne plus bloquer artificiellement une publication future. Le worker impose cependant un plafond opérationnel beaucoup plus prudent au profil Deep : N10 à N14.

Le profil Deep choisit automatiquement le premier ordre dont l'échelle angulaire de pixel HiPS est au moins aussi fine que la meilleure source admissible, puis plafonne à N14. Il ne transforme donc pas une image grossière en faux détail par simple sur-échantillonnage.

## Sélection des nouvelles images publiques

L'ingestion continue d'utiliser les APIs officielles des archives MAST, IRSA, ESO et NOIRLab et respecte les règles de redistribution enregistrées dans le projet.

Avant de consommer le quota de téléchargement et de Storage, les candidats redistribuables encore inconnus sont maintenant classés par la politique `quality-v1` :

1. produit scientifiquement calibré (`calibration_level >= 2`) ;
2. résolution angulaire connue ;
3. résolution angulaire la plus fine ;
4. niveau de calibration le plus élevé ;
5. temps d'exposition le plus long ;
6. identifiant d'archive comme dernier départage déterministe.

Cette priorité ne remplace pas la qualification réelle du worker : WCS, FWHM, SNR, saturation, couverture utile, licence, provenance et déduplication continuent d'être contrôlés après téléchargement.

## Qualité et traçabilité

La migration `20260907003000_federated_hips_reference_registry.sql` ajoute :

- `hips_reference_surveys`, registre des références fédérées et de leur politique d'utilisation ;
- `mosaic_quality_decisions`, journal privé destiné aux futures décisions `promote`, `retain`, `reject` ou `needs_review` par région et rôle spectral ;
- l'index manquant sur `mosaic_layers.current_generation_id` pour les bascules atomiques de génération.

Les références externes sont marquées `federate-only` et `ingestion_allowed=false` : leur présence dans le viewer n'autorise pas la copie de leurs tuiles dans Sky Map.

## Rétention Storage

Le workflow `Prune obsolete Sky Map HiPS storage` applique la même politique aux profils `standard` et `deep` :

- conserver la génération active ;
- conserver une génération complète précédente pour rollback ;
- conserver toute génération de moins de 24 heures ;
- supprimer uniquement des générations immuables devenues obsolètes ;
- supprimer exclusivement via l'API Storage, par lots bornés.

L'absence de `current.json` pour le profil Deep est un état normal tant qu'aucune source assez fine n'a encore permis une première publication ; la rétention est alors un no-op.

## Limite volontaire de cette étape

La publication HiPS propriétaire reconstruit encore l'inventaire admissible du profil lorsqu'il change. La prochaine optimisation structurelle est un builder persistant utilisant les mécanismes incrémentaux de Hipsgen sur les seules régions impactées, avec comparaison scientifique avant promotion. Cette optimisation doit rester séparée du rendu fédéré : elle ne doit jamais conduire à recopier les HiPS CDS ni à publier une source dont le gain de qualité n'est pas mesuré.
