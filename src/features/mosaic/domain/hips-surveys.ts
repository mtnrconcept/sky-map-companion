import { mayShow } from "./image-rights";
import type { LayerSlot } from "./layer-plan";

export type HipsCoverage = "all-sky" | "wide" | "targeted";
export type HipsReferenceRole = "base" | "wide" | "deep" | "spectral";

// Official NASA/IPAC mirror for the CDS DSS2 colour all-sky HiPS.
// This independent host avoids the CDS MOC registry timeouts on startup.
export const DSS2_PUBLIC_HIPS_URL =
  "https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor";

/** Every Gaia star drawn with its real colour: a map, not a photograph. */
export const GAIA_HIPS_URL = "https://skies.esac.esa.int/Gaia/dr4/RGB";

export function canonicalHipsSurveyId(value: string): string {
  // Aladin Lite's own default is P/DSS2/color (without the CDS prefix).
  // Never treat that catalogue identifier as a relative website path.
  return value.startsWith("P/") ? `CDS/${value}` : value;
}

export interface HipsSurvey {
  id: string;
  serviceUrl: string;
  label: string;
  provider: string;
  waveband: string;
  maxOrder: number;
  /** Format of its tiles, given only where the map reads them itself; PNG if absent. */
  extension?: "jpg" | "png";
  coverage: HipsCoverage;
  referenceRole: HipsReferenceRole;
  /** Place of this survey in the federated map; absent for comparison-only surveys. */
  layerSlot?: LayerSlot;
  description: string;
  /** Credit line required by the rights holders, shown with the image. */
  credit?: { text: string; url: string };
}

const ALL_SURVEYS: readonly HipsSurvey[] = [
  {
    id: "CDS/P/PanSTARRS/DR1/color-i-r-g",
    serviceUrl: "https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-i-r-g",
    label: "Pan-STARRS DR1 couleur",
    provider: "CDS / Pan-STARRS",
    waveband: "Optique",
    maxOrder: 11,
    extension: "jpg",
    coverage: "wide",
    referenceRole: "wide",
    layerSlot: "patch-north",
    description:
      "Étoiles fines au nord de −30°. Leur netteté est reportée sur le fond DSS2, qu'elles remplacent là où il est surexposé.",
    credit: { text: "PS1 Science Consortium", url: "https://panstarrs.stsci.edu/" },
  },
  {
    id: "CDS/P/Skymapper/DR4/color",
    serviceUrl: "https://alasky.cds.unistra.fr/Skymapper/DR4/CDS_P_Skymapper_DR4_color",
    label: "SkyMapper DR4",
    provider: "CDS / SkyMapper",
    waveband: "Optique",
    maxOrder: 10,
    coverage: "wide",
    referenceRole: "wide",
    layerSlot: "patch-south",
    description: "Ciel austral. Remplace le fond DSS2 autour des photos là où il est surexposé.",
    credit: {
      text: "SkyMapper, Australian National University",
      url: "https://skymapper.anu.edu.au/",
    },
  },
  {
    id: "CDS/P/SDSS9/color",
    serviceUrl: "https://alasky.cds.unistra.fr/SDSS/DR9/color",
    label: "SDSS DR9",
    provider: "CDS / SDSS",
    waveband: "Optique",
    maxOrder: 10,
    extension: "jpg",
    coverage: "wide",
    referenceRole: "wide",
    layerSlot: "patch-sloan",
    description: "Remplace le fond DSS2 près du cœur d'Andromède, où il est surexposé.",
    credit: { text: "Sloan Digital Sky Survey", url: "https://www.sdss.org/" },
  },
  {
    id: "CDS/P/DESI-Legacy-Surveys/DR10/color",
    serviceUrl:
      "https://alasky.cds.unistra.fr/DESI-legacy-surveys/DR10/CDS_P_DESI-Legacy-Surveys_DR10_color",
    label: "DESI Legacy Surveys DR10",
    provider: "CDS / DESI Legacy Surveys",
    waveband: "Optique g/r/i/z",
    maxOrder: 11,
    coverage: "wide",
    referenceRole: "wide",
    description: "Relevé optique profond hors de la Voie lactée, réservé à la comparaison.",
  },
  {
    id: "CDS/P/Euclid/Q1/color",
    serviceUrl: "https://alasky.cds.unistra.fr/Euclid/Q1/CDS_P_Euclid_Q1_color",
    label: "Euclid Q1 couleur",
    provider: "CDS / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 13,
    coverage: "targeted",
    referenceRole: "deep",
    description: "Première version des couleurs Euclid Q1, réservée à la comparaison.",
  },
  {
    id: "CDS/P/Euclid/Q1/color-azulero",
    serviceUrl: "https://alasky.cds.unistra.fr/Euclid/Q1/CDS_P_Euclid_Q1_color-azulero",
    label: "Euclid Q1",
    provider: "CDS / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 13,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "euclid-q1",
    description: "Champs profonds d'Euclid, étoiles et galaxies à 0,1″.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA (CC BY-NC 3.0 IGO)",
      url: "https://www.cosmos.esa.int/web/euclid/q1-data-credits",
    },
  },
  {
    id: "ESAC/P/EUC/COLOUR_HANNA",
    serviceUrl: "https://esdchips.esac.esa.int/Euclid/DR1/COLOUR_WIDE",
    label: "Euclid DR1",
    provider: "ESA / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "wide",
    referenceRole: "deep",
    layerSlot: "euclid-dr1",
    description: "Grand relevé spatial d'Euclid, environ 5 % du ciel.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA, image H. Golawska",
      url: "https://www.cosmos.esa.int/web/euclid",
    },
  },
  {
    id: "ESAC/P/EWS-DR1-SouthPR",
    serviceUrl: "https://esdchips.esac.esa.int/Euclid/DR1/EWS-DR1-South",
    label: "Euclid, panorama austral",
    provider: "ESA / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "euclid-south",
    description: "Partie du relevé préparée pour la presse, galaxies entières.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA",
      url: "https://www.cosmos.esa.int/web/euclid",
    },
  },
  {
    id: "ESAC/P/EWS-DR1-North",
    serviceUrl: "https://esdchips.esac.esa.int/Euclid/DR1/EWS-DR1-North",
    label: "Euclid, groupe de M81",
    provider: "ESA / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "euclid-north",
    description: "Galaxies M81 et M82 et voiles de poussière qui les entourent.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA",
      url: "https://www.cosmos.esa.int/web/euclid",
    },
  },
  {
    id: "ESAC/P/Q2-EGBS-PNG-RGB_HIPS",
    serviceUrl: "https://esdchips.esac.esa.int/EuclidOutreach/Q2-EGBS-PNG-RGB_HIPS",
    label: "Euclid, bulbe de la Voie lactée",
    provider: "ESA / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "euclid-bulge",
    description: "Millions d'étoiles séparées une à une vers le centre de la Galaxie.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA",
      url: "https://www.cosmos.esa.int/web/euclid",
    },
  },
  {
    id: "CDS/P/Euclid/ERO/color",
    serviceUrl: "https://alasky.cds.unistra.fr/Euclid/ERO/CDS_P_Euclid_ERO_color",
    label: "Euclid, premières images",
    provider: "CDS / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    description:
      "Champs du lancement d'Euclid, en fausses couleurs infrarouges : réservés à la comparaison.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA",
      url: "https://www.cosmos.esa.int/web/euclid/ero-credits",
    },
  },
  {
    id: "CDS/P/Rubin/FirstLook",
    serviceUrl: "https://alasky.cds.unistra.fr/Rubin/CDS_P_Rubin_FirstLook",
    label: "Vera-Rubin, premières images",
    provider: "CDS / Observatoire Vera-C.-Rubin",
    waveband: "Optique",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "rubin",
    description: "Amas de la Vierge, nébuleuses de la Lagune et Trifide, très profondes.",
    credit: {
      text: "RubinObs/NOIRLab/SLAC/NSF/DOE/AURA",
      url: "https://rubinobservatory.org/gallery/collections/first-look-gallery",
    },
  },
  {
    id: "CDS/P/HST/EPO",
    serviceUrl: "https://alasky.cds.unistra.fr/HST-outreach/CDS_P_HST_EPO",
    label: "Hubble, images publiques",
    provider: "CDS / ESA Hubble",
    waveband: "Optique + proche infrarouge",
    maxOrder: 14,
    coverage: "targeted",
    referenceRole: "deep",
    description: "Assemblage de 2022, parfois mal placé, réservé à la comparaison.",
    credit: { text: "NASA, ESA et STScI (ESA/Hubble)", url: "https://esahubble.org/copyright/" },
  },
  {
    id: "CDS/P/COSMOS-Web/DR1/NIRCam/color",
    serviceUrl: "https://alasky.cds.unistra.fr/COSMOS-Web/CDS_P_COSMOS-Web_DR1_NIRCam_color",
    label: "Webb, champ COSMOS-Web",
    provider: "CDS / COSMOS-Web",
    waveband: "Proche infrarouge",
    maxOrder: 14,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "cosmos-web",
    description: "Plus grand champ profond du télescope James-Webb.",
    credit: {
      text: "COSMOS-Web, Casey et al. 2023 (NASA, ESA, CSA)",
      url: "https://ui.adsabs.harvard.edu/abs/2023ApJ...954...31C/abstract",
    },
  },
  {
    id: "CDS/P/JWST/EPO",
    serviceUrl: "https://alasky.cds.unistra.fr/JWST-outreach/CDS_P_JWST_EPO",
    label: "Webb, images publiques",
    provider: "CDS / ESA Webb",
    waveband: "Infrarouge",
    maxOrder: 14,
    coverage: "targeted",
    referenceRole: "deep",
    description: "Assemblage de 2025, parfois mal placé, réservé à la comparaison.",
    credit: {
      text: "NASA, ESA, CSA et STScI (ESA/Webb)",
      url: "https://esawebb.org/copyright/",
    },
  },
  {
    id: "CDS/P/HST/color",
    serviceUrl: "https://alasky.cds.unistra.fr/HST-hips/color",
    label: "HST couleur",
    provider: "CDS / HST",
    waveband: "Optique + proche infrarouge",
    maxOrder: 13,
    coverage: "targeted",
    referenceRole: "deep",
    description: "Assemblage de poses Hubble individuelles, réservé à la comparaison.",
  },
  {
    id: "CDS/P/HST/PHAT/color",
    serviceUrl: "https://alasky.cds.unistra.fr/PHAT/color",
    label: "HST PHAT couleur",
    provider: "CDS / HST PHAT",
    waveband: "UV + optique + proche infrarouge",
    maxOrder: 14,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "phat",
    description:
      "Relevé PHAT ultra-détaillé de M31, superposé à l'intérieur de son empreinte réelle.",
    credit: {
      text: "Équipe PHAT (NASA, ESA, STScI)",
      url: "https://archive.stsci.edu/hlsp/phat",
    },
  },
  {
    id: "CDS/P/DSS2/color",
    serviceUrl: DSS2_PUBLIC_HIPS_URL,
    label: "DSS2 couleur",
    provider: "CDS / DSS2",
    waveband: "Optique",
    maxOrder: 9,
    coverage: "all-sky",
    referenceRole: "base",
    layerSlot: "dss2",
    description: "Fond optique de tout le ciel, à tous les zooms.",
  },
  {
    id: "ESAVO/P/GAIA/DR4-RGB",
    serviceUrl: GAIA_HIPS_URL,
    label: "Carte des étoiles Gaia",
    provider: "ESA / Gaia DR4",
    waveband: "Optique",
    maxOrder: 8,
    coverage: "all-sky",
    referenceRole: "wide",
    layerSlot: "gaia",
    description: "Près de deux milliards d'étoiles mesurées par Gaia, dessinées avec leur couleur.",
    credit: { text: "ESA/Gaia/DPAC", url: "https://doi.org/10.5270/esa-qa4lep3" },
  },
  {
    id: "CDS/P/2MASS/color",
    serviceUrl: "https://alasky.cds.unistra.fr/2MASS/Color",
    label: "2MASS couleur",
    provider: "CDS / 2MASS",
    waveband: "Proche infrarouge",
    maxOrder: 9,
    coverage: "all-sky",
    referenceRole: "spectral",
    description: "Vue proche infrarouge tout-ciel J/H/Ks disponible pour comparaison spectrale.",
  },
  {
    id: "CDS/P/allWISE/color",
    serviceUrl: "https://alasky.cds.unistra.fr/AllWISE/RGB-W4-W2-W1",
    label: "AllWISE couleur",
    provider: "CDS / WISE",
    waveband: "Infrarouge",
    maxOrder: 8,
    coverage: "all-sky",
    referenceRole: "spectral",
    description: "Vue infrarouge tout-ciel WISE pour les structures froides et poussiéreuses.",
  },
  {
    id: "CDS/P/GALEXGR6_7/color",
    // Official MAST mirror, advertised by the CDS registry. Independent of
    // the CDS host and verified to serve browser-readable PNG tiles.
    serviceUrl: "https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/GALEXColor",
    label: "GALEX GR6/7 couleur",
    provider: "CDS / GALEX",
    waveband: "Ultraviolet",
    maxOrder: 9,
    coverage: "wide",
    referenceRole: "spectral",
    description: "Couverture ultraviolet GALEX pour comparer les populations stellaires jeunes.",
  },
] as const;

/** The surveys whose terms allow this site to show them. */
export const HIPS_SURVEYS = ALL_SURVEYS.filter(
  ({ layerSlot }) => layerSlot === undefined || mayShow(layerSlot),
);

const DEFAULT_HIPS_SURVEY = HIPS_SURVEYS[0]!;
export const DEFAULT_HIPS_SURVEY_ID = DEFAULT_HIPS_SURVEY.id;

export function getHipsSurvey(id: string): HipsSurvey {
  const canonical = canonicalHipsSurveyId(id);
  return (
    HIPS_SURVEYS.find((survey) => survey.id === canonical || survey.serviceUrl === canonical) ??
    DEFAULT_HIPS_SURVEY
  );
}

export function surveyForLayer(slot: LayerSlot): HipsSurvey | undefined {
  return HIPS_SURVEYS.find((survey) => survey.layerSlot === slot);
}

export function hipsServiceUrlForSurvey(surveyIdOrUrl: string): string {
  const canonical = canonicalHipsSurveyId(surveyIdOrUrl);
  return (
    HIPS_SURVEYS.find((survey) => survey.id === canonical || survey.serviceUrl === canonical)
      ?.serviceUrl ?? canonical
  );
}

export function mocUrlForSurvey(surveyId: string): string {
  return `https://alasky.cds.unistra.fr/MocServer/query?ID=${encodeURIComponent(surveyId)}&get=smoc`;
}
