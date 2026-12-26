import * as healpix from "@hscmap/healpix";

/** A public survey whose stars, finer than those of DSS2, sharpen the background. */
export interface StarSurvey {
  name: string;
  url: string;
  extension: "jpg" | "png";
}

const CDS = "https://alasky.cds.unistra.fr";
export const PAN_STARRS: StarSurvey = {
  name: "Pan-STARRS",
  url: `${CDS}/Pan-STARRS/DR1/color-i-r-g`,
  extension: "jpg",
};
export const DESI: StarSurvey = {
  name: "DESI Legacy Surveys",
  url: `${CDS}/DESI-legacy-surveys/DR11/CDS_P_DESI-Legacy-Surveys_DR11_color`,
  extension: "png",
};
export const DECAPS: StarSurvey = {
  name: "DECaPS",
  url: `${CDS}/DECaPS/DR2/CDS_P_DECaPS_DR2_color`,
  extension: "png",
};

/** Pan-STARRS was observed from Hawaii, down to 30 degrees south. */
const SOUTHERN_LIMIT = Math.sin((-29.4 * Math.PI) / 180);

/**
 * Surveys to try for a cell, by preference. In the south, DESI avoids the Milky
 * Way, which DECaPS covers: together they leave no gap.
 */
export function starSurveysFor(order: number, index: number): readonly StarSurvey[] {
  const [, , height] = healpix.pix2vec_nest(healpix.order2nside(order), index);
  return height > SOUTHERN_LIMIT ? [PAN_STARRS] : [DESI, DECAPS];
}
