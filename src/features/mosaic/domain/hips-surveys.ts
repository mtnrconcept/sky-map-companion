import type { LayerSlot } from "./layer-plan";

export type HipsCoverage = "all-sky" | "wide" | "targeted";
export type HipsReferenceRole = "base" | "wide" | "deep" | "spectral";

// Official NASA/IPAC mirror for the CDS DSS2 colour all-sky HiPS.
// This independent host avoids the CDS MOC registry timeouts on startup.
export const DSS2_PUBLIC_HIPS_URL =
  "https://stpubdata.s3.us-east-1.amazonaws.com/mast/skybackgrounds/DSSColor";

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
  coverage: HipsCoverage;
  referenceRole: HipsReferenceRole;
  /** Place of this survey in the federated map; absent for comparison-only surveys. */
  layerSlot?: LayerSlot;
  description: string;
  /** Credit line required by the rights holders, shown with the image. */
  credit?: { text: string; url: string };
}

export const HIPS_SURVEYS: readonly HipsSurvey[] = [
  {
    id: "CDS/P/PanSTARRS/DR1/color-i-r-g",
    serviceUrl: "https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-i-r-g",
    label: "Pan-STARRS DR1 couleur",
    provider: "CDS / Pan-STARRS",
    waveband: "Optique",
    maxOrder: 11,
    coverage: "wide",
    referenceRole: "wide",
    layerSlot: "pan-starrs",
    description: "Fond optique au nord de −30°, exactement aligné sur les tuiles Sky Map.",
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
    layerSlot: "desi",
    description: "Relevé optique profond, superposé au fond là où Pan-STARRS n'existe pas.",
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
    id: "CDS/P/Euclid/ERO/color",
    serviceUrl: "https://alasky.cds.unistra.fr/Euclid/ERO/CDS_P_Euclid_ERO_color",
    label: "Euclid, premières images",
    provider: "CDS / Euclid",
    waveband: "VIS + NISP",
    maxOrder: 12,
    coverage: "targeted",
    referenceRole: "deep",
    layerSlot: "euclid-ero",
    description: "Nébuleuses, amas et galaxies proches photographiés au lancement d'Euclid.",
    credit: {
      text: "ESA/Euclid/Euclid Consortium/NASA",
      url: "https://www.cosmos.esa.int/web/euclid/ero-credits",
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
    layerSlot: "hubble",
    description: "Images Hubble en couleur ; seules celles bien placées sont affichées.",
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
    layerSlot: "webb",
    description: "Images James-Webb en couleur ; seules celles bien placées sont affichées.",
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
    description:
      "Fond optique tout-ciel, utilisé en vue large et partout où aucun relevé plus profond n'existe.",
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
