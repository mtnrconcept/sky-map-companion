# Viewer de mosaïque tout-ciel

## Contrat visuel

La page `/mosaic` représente la sphère céleste complète et ne dépend pas du catalogue `astro_objects` pour autoriser la navigation.

- Un fond photographique public est toujours visible. Les tuiles Sky Map se posent par-dessus et sont transparentes là où rien n'est publié.
- La mosaïque Sky Map est affichée par défaut ; un bouton la masque pour comparer. Le bouton « Zones à observer » teinte en rouge le ciel non couvert.
- Les HiPS externes restent servis par leurs producteurs/CDS. Ils ne sont jamais recopiés dans Supabase Storage.
- Le pan et le zoom restent libres sur toutes les coordonnées ICRS.
- La projection Aitoff est la vue initiale tout-ciel ; une projection SIN reste disponible pour l'exploration locale.

## Choix des relevés affichés

Règle : un même point du ciel est peint par les mêmes relevés à tous les zooms où l'on pourrait distinguer deux relevés. Les relevés publics diffèrent d'une fraction de seconde d'arc ; en changer pendant un zoom rapproché ferait bouger les étoiles. `domain/layer-plan.ts` applique cette règle, du dessous vers le dessus :

| Couche       | Quand                                         | Pourquoi                                                  |
| ------------ | --------------------------------------------- | --------------------------------------------------------- |
| DSS2         | champ > 45°, ou vue touchant le sud de −29,9° | seule couverture optique complète                         |
| Pan-STARRS   | champ ≤ 45° entièrement au nord de −29,9°     | écart mesuré avec les tuiles Sky Map : 0,00″              |
| DESI         | sur DSS2, dans son empreinte, sous 6″/pixel   | meilleur relevé du ciel austral                           |
| Euclid, PHAT | dans leur empreinte, sous 0,5″/pixel          | plus fins que le fond, écart inférieur à un pixel d'écran |
| Sky Map      | toujours, sauf si l'utilisateur la masque     | publications du projet                                    |
| Sky Map IVOA | dans leur empreinte, sous 6″/pixel            | raffinements standard et Deep                             |

Hubble (`CDS/P/HST/color`) reste disponible dans la comparaison mais n'est pas superposé automatiquement : c'est un assemblage de poses aux couleurs incompatibles, jusqu'à 11 Mo par vue.

Écarts mesurés en décembre 2026 par corrélation des tuiles publiées (médiane / maximum) : DSS2–DESI 0,87″ / 1,67″ ; DSS2–Pan-STARRS 0,53″ / 0,90″ ; Pan-STARRS–DESI 0,23″ / 0,47″ ; Pan-STARRS–Euclid 0,19″ / 0,45″ ; Pan-STARRS–PHAT 0,18″ / 0,28″.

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
