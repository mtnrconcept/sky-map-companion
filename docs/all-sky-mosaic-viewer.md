# Viewer de mosaïque tout-ciel

## Contrat visuel

La page `/mosaic` représente la sphère céleste complète et ne dépend pas du catalogue `astro_objects` pour autoriser la navigation.

- Le fond est le relevé DSS2, à tous les zooms. Au zoom rapproché, il est affiné dans le navigateur. Au zoom le plus fort, et seulement là où elles existent, des photos plus fines prennent le relais.
- Deux cases, sous « Couches affichées », permettent de couper l'affinage du fond ou les images ultra-détaillées.
- La mosaïque Sky Map est masquée par défaut ; un bouton l'affiche. Le bouton « Zones à observer » teinte en rouge le ciel non couvert.
- « Voir une image ultra-détaillée » emmène sur une image vérifiée au hasard ; « Zones ultra-détaillées » les montre toutes en bleu.
- Les HiPS externes restent servis par leurs producteurs/CDS. Ils ne sont jamais recopiés dans Supabase Storage.
- Le pan et le zoom restent libres sur toutes les coordonnées ICRS.
- La projection Aitoff est la vue initiale tout-ciel ; une projection SIN reste disponible pour l'exploration locale.

## Fond du ciel

Cette partie décrit le site gratuit. Sur un site payant (`VITE_SITE_COMMERCIAL=1`), la licence de DSS2 l'interdit : la carte des étoiles Gaia le remplace, sans affinage. Voir [les droits des images](droits-des-images.md). Le site gratuit prend la même carte quand DSS2 ne répond pas.

Un seul relevé, DSS2, sert de fond à tous les zooms : les couleurs ne changent pas et les étoiles ne bougent pas.

DSS2 s'arrête à 0,8″/pixel (niveau N9) et ses étoiles sont floues. Le dossier `sharpen/` en calcule une version plus fine :

| Couche           | Niveaux    | Contenu                                                                                    |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------ |
| fond             | N0 à N8    | DSS2 publié                                                                                |
| fond             | N9         | DSS2 recalé sur les étoiles du relevé affinant (il est décalé de 0,6″ en moyenne)          |
| détail au-dessus | N10 et N11 | nébuleuses et couleurs de DSS2, étoiles et relief fin du relevé ; transparent en attendant |

- `recipe.ts` décrit les étapes, `align.ts` mesure le décalage, `filters.ts` contient les filtres.
- `sharp-sky.ts` présente ces deux couches à Aladin comme des relevés ordinaires : il répond lui-même aux adresses `/api/mosaic/dss2/…` et confie le calcul à trois processus en arrière-plan.
- Rien n'est stocké ni recopié sur un serveur : la licence de DSS2 ne le permet pas.
- Au cœur des nébuleuses grillées, Pan-STARRS a des défauts : étoiles percées, plaques vertes, zones vides. `reliefTrust` les reconnaît et le relief y est reconstitué d'après ce qui les entoure.
- `star-surveys.ts` choisit le relevé affinant : Pan-STARRS au nord de −29,4°, DESI Legacy Surveys (DR11) plus au sud, et DECaPS dans la Voie lactée australe que DESI évite. À eux trois, ils couvrent tout le ciel. S'ils ne répondent pas, DSS2 est seulement lissé.

## Apparition progressive

Rien n'apparaît d'un coup : l'opacité de chaque couche dépend du zoom (`opacityAt` dans `domain/layer-plan.ts`).

| Couche                          | Invisible à partir de | Entièrement visible à |
| ------------------------------- | --------------------- | --------------------- |
| détail du fond                  | 0,8″ par pixel        | 0,4″ par pixel        |
| images ultra-détaillées         | 2,4″ par pixel        | 0,8″ par pixel        |
| publications Sky Map détaillées | 6″ par pixel          | 3″ par pixel          |

Le chargement commence dès le début du fondu. Après un zoom brusque, une couche calculée dans le navigateur attend de couvrir tout l'écran, puis monte en une demi-seconde : une tuile manquante se verrait comme un carré (`lib/tile-activity.ts`). Elle s'efface de la même façon avant d'être retirée de la mémoire.

## Images ultra-détaillées

Elles sont entièrement visibles sous 0,8″ par pixel d'écran, soit 12′ de champ sur une carte de 900 pixels : neuf photos sur dix y tiennent entières, et l'objet se voit dans son ensemble avant ses détails. Le navigateur les réunit en une seule couche, `deep`, avec une seule opacité : des couches séparées, à demi transparentes en même temps, laisseraient voir le fond à travers chacune d'elles et dessineraient leurs bords. Du dessous vers le dessus :

| Collection                         | Contenu                                                                 | Source                         |
| ---------------------------------- | ----------------------------------------------------------------------- | ------------------------------ |
| `rubin`                            | amas de la Vierge, Lagune et Trifide (Vera-Rubin, premières images)     | tuiles HiPS du CDS             |
| `ground`                           | photos des grands télescopes au sol (ESO, NOIRLab)                      | photos originales, une par une |
| `euclid-q1`, `-dr1`                | champs profonds d'Euclid                                                | tuiles HiPS du CDS et de l'ESA |
| `euclid-south`, `-north`, `-bulge` | panorama austral, groupe de M81, bulbe de la Voie lactée (Euclid)       | tuiles HiPS de l'ESA           |
| `panorama`                         | galaxie d'Andromède entière (mosaïque Hubble de 2025)                   | photo originale                |
| `phat`                             | moitié nord d'Andromède, plus fine, sous 0,2″ par pixel (Hubble)        | tuiles HiPS du CDS             |
| `cosmos-web`                       | champ COSMOS (Webb)                                                     | tuiles HiPS du CDS             |
| `space`                            | photos de Hubble et Webb, et celles du sol aussi fines (étoiles ≤ 0,4″) | photos originales, une par une |

Une image entièrement cachée par une autre n'est pas téléchargée.

Rien n'est copié : les pixels restent chez leurs producteurs, qui sont crédités sous la carte ; la page liste aussi les photos visibles, avec leur auteur et leur lien. Toutes les photos sont sous licence CC BY 4.0. Euclid Q1 est sous licence CC BY-NC 3.0 IGO, donc sans usage commercial.

### Relevés : `deep_sky_catalog.py`

`data/deep-sky.json` contient les zones vérifiées des relevés. Une zone est acceptée si :

- ses étoiles font moins de 0,8″ (2″ pour Rubin, retenu pour sa profondeur et ses nébuleuses jamais brûlées) ;
- ses étoiles tombent à moins de 0,35″ de celles du fond ou du catalogue Gaia DR3, ce qui départage car Pan-STARRS est lui-même décalé jusqu'à 0,45″ par endroits.

Une zone impossible à vérifier est écartée. Pour chercher de nouveaux relevés, puis mettre le fichier à jour (avec les paquets Python de `workers/science`) :

```bash
python scripts/deep-sky/deep_sky_catalog.py discover
```

```bash
python scripts/deep-sky/deep_sky_catalog.py --cache-dir /tmp/deep verify --output src/features/mosaic/data/deep-sky.json
```

Un nouveau relevé s'ajoute dans `DEEP_SURVEYS` (outil), `HIPS_SURVEYS` et `DEEP_SLOTS` (viewer), après l'avoir regardé. Ont été écartés, pour leurs fausses couleurs, leurs défauts ou parce qu'ils ne sont pas plus fins que le fond : GOODS, MATLAS, Fornax, HSC, CFHTLS, GALACTICNUCLEUS, les premières images d'Euclid et les archives brutes de Hubble (noir et blanc, traînées de satellites, une couture autour de chaque pose).

### Photos : `picture_catalog.py`

Les collections HiPS « outreach » de Hubble et Webb placent leurs photos à une ou deux secondes d'arc près et mélangent celles qui se chevauchent : elles ne servent plus que pour comparer. L'outil part des photos originales, que l'ESA, l'ESO et NOIRLab publient aussi en petites tuiles (format Zoomify) :

1. il lit les catalogues complets des quatre sites et garde les photos du ciel dont la position est publiée, sans les dessins, les versions annotées ni les doublons ;
2. il repère les étoiles de chaque photo et les reconnaît dans Gaia DR3 (déplacées à la date de la photo), à défaut dans le catalogue de Hubble, Pan-STARRS ou DES. Une photo publiée tournée ou en miroir est reconnue par ses triangles d'étoiles ;
3. il calcule sa place exacte, déformations de l'optique comprises, en vérifiant que l'accord ne doit rien au hasard ;
4. il refuse une photo placée à plus de 0,3″, ou dont les étoiles dépassent 1,2″ : le fond affiné fait aussi bien.

Chaque photo existe en plusieurs tailles, chacune moitié de la suivante. Quand une taille est impaire, l'agence a coupé la photo (`cut`), l'a étirée (`stretched`) ou l'a complétée (`padded`). L'outil le reconnaît et le note dans `halving` : sans cela, les étoiles se décalent de près d'un pixel. Une photo dont les morceaux publiés ne suivent aucune de ces règles est refusée.

Quand une photo est refusée, celles qu'elle rendait inutiles (plus larges ou moins fines, au même endroit) sont essayées à leur tour, jusqu'à ce qu'il n'en reste plus (`place_all`).

Les photos regardées une par une puis écartées sont dans trois listes : `DAMAGED` (défauts du détecteur, bruit, dessin par-dessus), `FOREIGN` (couleurs sans rapport avec le ciel autour ou une seule teinte, taches sombres sur une nébuleuse claire, grandes vues infrarouges) et `REPEATED` (photo republiée avec un crédit incomplet, ou morceau d'Andromède déjà montré par les mosaïques de Hubble).

```bash
python scripts/deep-sky/picture_catalog.py --cache-dir /tmp/deep --output scripts/deep-sky/pictures.json
```

### Aucun bord visible : `seamless_catalog.py`

Il mesure une fois pour toutes la correction à appliquer à chaque photo et à chaque zone de relevé :

1. il empile les images de la moins fine à la plus fine, celles en noir et blanc tout en dessous ;
2. il mesure l'écart de couleur avec ce qui se trouve dessous, puis l'annule au bord par une correction qui s'étale sur toute la photo (raccord par gradients, comme pour un panorama) ;
3. il calcule l'opacité : la photo devient peu à peu transparente vers son bord. Sur un fond très clair, ce fondu est plus large, arrondi, et suit les formes de l'image. Les coins noirs où aucune caméra n'a regardé restent entièrement transparents (`wide_blanks`) ;
4. là où DSS2 est grillé autour des nébuleuses du nord, il autorise le relief vu par Pan-STARRS, dans les tons de DSS2 (« halo ») ;
5. là où une photo d'amas ou de galaxie serait entourée d'un anneau blanc, il pose sous elle une pièce d'un relevé moins saturé (« patch ») : Pan-STARRS au nord de −29,5°, SkyMapper DR4 plus au sud. La pièce ne couvre que la tache grillée qui touche la photo, et devient transparente là où ce relevé a lui-même un trou, un cœur d'étoile percé ou seulement du bruit. La photo est ensuite corrigée sur cette pièce.

`clean_patch` (Python) et `cleanPatch` (`seamless/patch.ts`) réparent ces relevés de la même façon : les corrections ont été mesurées sur ces pixels, il faut donc les modifier ensemble. Quand aucun relevé n'est meilleur que DSS2, par exemple autour de la nébuleuse N159, le fond reste tel quel. Il le reste aussi dans la lueur lisse d'une nébuleuse (M16, Carène) quand la pièce y ferait une marche visible au bord (`melts`), et dans les champs très larges, où ces relevés ne montrent plus que leurs étoiles.

Les zones où Euclid DR1 a soustrait le cœur des grandes galaxies en même temps que le ciel (trous verts ou noirs) sont laissées au fond, comme les champs vides autour des étoiles très brillantes.

Le résultat tient dans `src/features/mosaic/data/blend/` : de petites grilles (environ 1 Ko par photo), sans aucune image copiée. Un visiteur ne télécharge que les fichiers de la région qu'il regarde. Pour les refaire :

```bash
python scripts/deep-sky/seamless_catalog.py --cache-dir /tmp/deep --catalog src/features/mosaic/data/deep-sky.json --pictures scripts/deep-sky/pictures.json --output src/features/mosaic/data/blend
```

Cette commande met aussi à jour dans `deep-sky.json` les zones couvertes par les photos et les zones entièrement opaques.

#### La mosaïque d'Andromède

`heic2501a` mesure 42 208 pixels de large et couvre toute la galaxie. Trop vaste pour une seule petite grille, elle est corrigée d'un bloc, puis découpée en morceaux de 0,4° qui se recouvrent avec les mêmes valeurs : aucune jonction entre eux (`panorama`, `cut`). Le crédit n'est affiché qu'une fois.

- Les fentes noires entre ses champs et son contour en escalier sont laissés au fond (`blank_areas`).
- Près du cœur, le fond DSS2 est blanc pur : deux pièces du relevé SDSS DR9 (`patch-sloan`) le remplacent le long du contour (`panorama_patches`).
- PHAT est plus fin au nord, mais presque gris. Il prend les couleurs de la mosaïque, avec un contraste multiplié par 2,2 (`BOLDNESS`, à garder identique dans `blend.ts`), et n'apparaît qu'entre 0,2″ et 0,06″ par pixel (`COMES_LATE`). Il est écarté là où il est grillé ou presque noir.

#### Composition dans le navigateur

Dans le navigateur, le dossier `seamless/` compose chaque tuile du ciel en arrière-plan : `seamless-sky.ts` répond aux adresses `/api/mosaic/deep/…`, `photo.ts` choisit les morceaux utiles des photos, juste assez fins pour l'écran, et les met en place, `blend.ts` applique couleurs et opacité. Un relevé moins fin que la photo posée dessus est agrandi. Une tuile plus fine que toutes ses images n'est pas calculée : Aladin garde la précédente. Une photo retirée par son agence laisse voir le fond, et une image dont le serveur ne répond pas sera redemandée. Un navigateur incapable de ces calculs montre les relevés tels que publiés, l'un sur l'autre.

Aladin décode les tuiles en appliquant leur transparence, puis l'applique une seconde fois à l'écran : tout ce qui est à demi transparent serait trop sombre, avec un liseré gris sur les fonds clairs. `lib/local-survey.ts` fait donc décoder sans transparence les tuiles calculées dans la page.

Le serveur de NOIRLab n'autorise pas les autres sites à lire ses photos : la route `/api/mosaic/photo/noirlab/…` les relaie, sans rien accepter d'autre que ces tuiles, et le CDN les garde.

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
