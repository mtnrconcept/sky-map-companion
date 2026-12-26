import { DEEP_SLOTS, type LayerSlot } from "./layer-plan";

/**
 * Whose images the map shows, and under which terms. Checked on the official
 * pages on 26 December 2026; the wording is in docs/droits-des-images.md.
 *
 * - open: may be reused by anyone, with its credit;
 * - non-commercial: same, but never to earn money;
 * - unclear: no written licence was found, so its owner must be asked before
 *   the tool is opened to the public.
 */
export type RightsStatus = "open" | "non-commercial" | "unclear";

export interface ImageRights {
  credit: string;
  creditUrl: string;
  licence: string;
  status: RightsStatus;
}

/**
 * What the map is allowed to show. Taking "unclear" out of this list removes
 * every image without a written licence at once; nothing else is needed.
 */
export const SHOWN_RIGHTS: readonly RightsStatus[] = ["open", "non-commercial", "unclear"];

const EUCLID_LICENCE = "CC BY-NC 3.0 IGO";

function euclid(release: string, page: string): ImageRights {
  return {
    credit: `ESA Euclid/Euclid Consortium/NASA/${release}`,
    creditUrl: `https://www.cosmos.esa.int/web/euclid/${page}`,
    licence: EUCLID_LICENCE,
    status: "non-commercial",
  };
}

const PAN_STARRS: ImageRights = {
  credit: "PS1 Science Consortium, MAST/STScI",
  creditUrl: "https://archive.stsci.edu/publishing/data-use",
  licence: "domaine public (règle de MAST)",
  status: "open",
};

const RIGHTS: ReadonlyMap<LayerSlot, readonly ImageRights[]> = new Map<
  LayerSlot,
  readonly ImageRights[]
>([
  [
    "dss2",
    [
      {
        credit: "Digitized Sky Survey, STScI/NASA, couleurs CDS",
        creditUrl: "https://archive.stsci.edu/publishing/data-use",
        licence: "CC BY-NC-SA 4.0",
        status: "non-commercial",
      },
    ],
  ],
  [
    "dss2-sharp",
    [
      PAN_STARRS,
      {
        credit: "Legacy Surveys / D. Lang (Perimeter Institute)",
        creditUrl: "https://www.legacysurvey.org/acknowledgment/",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
  ["patch-north", [PAN_STARRS]],
  [
    "patch-south",
    [
      {
        credit: "SkyMapper, Australian National University",
        creditUrl: "https://skymapper.anu.edu.au/",
        licence: "licence non précisée",
        status: "unclear",
      },
    ],
  ],
  [
    "patch-sloan",
    [
      {
        credit: "Sloan Digital Sky Survey",
        creditUrl: "https://www.sdss.org/collaboration/",
        licence: "CC BY",
        status: "open",
      },
    ],
  ],
  [
    "rubin",
    [
      {
        credit: "RubinObs/NOIRLab/SLAC/NSF/DOE/AURA",
        creditUrl: "https://rubinobservatory.org/gallery/media-policy",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
  [
    "ground",
    [
      {
        credit: "ESO et NOIRLab, crédit de chaque photo",
        creditUrl: "https://www.eso.org/public/outreach/copyright/",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
  ["euclid-q1", [euclid("Q1-2025", "q1-data-credits")]],
  ["euclid-dr1", [euclid("DR1-2026", "dr1-data-credits")]],
  ["euclid-south", [euclid("DR1-2026", "dr1-data-credits")]],
  ["euclid-north", [euclid("DR1-2026", "dr1-data-credits")]],
  ["euclid-bulge", [euclid("Q2-2025", "q2-data-credits")]],
  [
    "panorama",
    [
      {
        credit: "NASA, ESA, B. Williams (University of Washington)",
        creditUrl: "https://esahubble.org/images/heic2501a/",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
  [
    "phat",
    [
      {
        credit: "Équipe PHAT (NASA, ESA, STScI), MAST",
        creditUrl: "https://archive.stsci.edu/hlsp/phat",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
  [
    "cosmos-web",
    [
      {
        credit: "COSMOS-Web, Casey et al. 2023 (NASA, ESA, CSA)",
        creditUrl: "https://ui.adsabs.harvard.edu/abs/2023ApJ...954...31C/abstract",
        licence: "licence non précisée",
        status: "unclear",
      },
    ],
  ],
  [
    "space",
    [
      {
        credit: "ESA/Hubble et ESA/Webb, crédit de chaque photo",
        creditUrl: "https://esahubble.org/copyright/",
        licence: "CC BY 4.0",
        status: "open",
      },
    ],
  ],
]);

/** Shown only if the terms of all its images are accepted. */
export function mayShow(
  slot: LayerSlot,
  accepted: readonly RightsStatus[] = SHOWN_RIGHTS,
): boolean {
  return (RIGHTS.get(slot) ?? []).every(({ status }) => accepted.includes(status));
}

/** Credits of the layers on screen, once each. "deep" holds all the deep images. */
export function creditsOf(slots: readonly LayerSlot[]): ImageRights[] {
  const owners = new Map<string, ImageRights>();
  for (const slot of slots) {
    const parts = slot === "deep" ? DEEP_SLOTS.filter((part) => mayShow(part)) : [slot];
    for (const rights of parts.flatMap((part) => RIGHTS.get(part) ?? [])) {
      owners.set(`${rights.credit} ${rights.licence}`, rights);
    }
  }
  return [...owners.values()];
}
