import { cellsInView, viewCoverage, type SkyView } from "./view-cells";
import type { SkyMoc } from "./moc";

/**
 * Which image layers belong on screen.
 *
 * Rule: a given point of the sky is always painted by the same surveys at
 * every zoom level at which two surveys could be told apart. Surveys disagree
 * by a fraction of an arcsecond, so a survey may only appear while that
 * difference is still smaller than one screen pixel.
 *
 * Measured offsets (2026-12, cross-correlation of the published tiles):
 *   Sky Map ↔ Pan-STARRS 0.00″ · Euclid ↔ DESI 0.02″
 *   Pan-STARRS ↔ PHAT 0.18″ · Pan-STARRS ↔ Euclid 0.19″ (max 0.45″)
 *   Pan-STARRS ↔ DESI 0.23″ (max 0.47″) · DSS2 ↔ DESI 0.87″ (max 1.67″)
 */
export type LayerSlot =
  | "dss2"
  | "pan-starrs"
  | "desi"
  | "euclid"
  | "phat"
  | "sky-map"
  | "sky-map-standard"
  | "sky-map-deep";

/** Bottom to top. JPEG surveys are opaque, so they can only be backgrounds. */
export const LAYER_ORDER: readonly LayerSlot[] = [
  "dss2",
  "pan-starrs",
  "desi",
  "euclid",
  "phat",
  "sky-map",
  "sky-map-standard",
  "sky-map-deep",
];
export const OPAQUE_SLOTS: ReadonlySet<LayerSlot> = new Set(["dss2", "pan-starrs"]);
/**
 * Clean, homogeneous mosaics only. The public Hubble mosaic stays in the
 * comparison panel: it is a patchwork of single exposures in clashing colours,
 * and one view of it weighs up to 11 MB.
 */
export const DEEP_SLOTS = ["euclid", "phat"] as const;
export const SKY_MAP_REFINEMENT_SLOTS = ["sky-map-standard", "sky-map-deep"] as const;

/**
 * Pan-STARRS covers every cell north of −30° without a hole (checked against
 * its own MOC), so this rule needs no network and works from the first frame.
 */
export const PAN_STARRS_MIN_DEC_DEG = -29.9;
export const PAN_STARRS_MAX_FOV_DEG = 45;
/** Above this scale DSS2 shows the same detail for a quarter of the weight. */
export const DESI_MAX_PIXEL_SCALE_ARCSEC = 6;
/**
 * Largest scale at which these surveys show more than the ground-based
 * background, and at which their offset stays below one screen pixel.
 */
export const DEEP_MAX_PIXEL_SCALE_ARCSEC = 0.5;
/** A layer already on screen stays until the view is clearly past its limit. */
const LEAVE_MARGIN = 1.3;

export interface LayerPlanInput {
  view: SkyView;
  coverage: ReadonlyMap<LayerSlot, SkyMoc>;
  /** Layers currently on screen, used only to avoid flicker around a limit. */
  current: ReadonlySet<LayerSlot>;
  /** Surveys whose server failed; the plan falls back without them. */
  unavailable: ReadonlySet<LayerSlot>;
  skyMapVisible: boolean;
  /** Published Sky Map refinements, whether or not their coverage is known. */
  refinements: ReadonlySet<LayerSlot>;
}

export function planLayers(input: LayerPlanInput): LayerSlot[] {
  const { view, coverage, current, unavailable } = input;
  const usable = (slot: LayerSlot) => !unavailable.has(slot);
  const within = (slot: LayerSlot, value: number, limit: number) =>
    value <= (current.has(slot) ? limit * LEAVE_MARGIN : limit);
  const cells = cellsInView(view);
  const touches = (slot: LayerSlot) => {
    const moc = coverage.get(slot);
    return moc !== undefined && viewCoverage(moc, view, cells) !== "none";
  };

  const wanted = new Set<LayerSlot>();
  const panStarrs =
    usable("pan-starrs") &&
    within("pan-starrs", view.fovDeg, PAN_STARRS_MAX_FOV_DEG) &&
    view.points.length > 0 &&
    view.points.every((point) => point !== undefined && point[1] >= PAN_STARRS_MIN_DEC_DEG);

  if (panStarrs) wanted.add("pan-starrs");
  else {
    if (usable("dss2")) wanted.add("dss2");
    if (
      usable("desi") &&
      within("desi", view.pixelScaleArcsec, DESI_MAX_PIXEL_SCALE_ARCSEC) &&
      touches("desi")
    ) {
      wanted.add("desi");
    }
  }
  for (const slot of DEEP_SLOTS) {
    if (
      usable(slot) &&
      within(slot, view.pixelScaleArcsec, DEEP_MAX_PIXEL_SCALE_ARCSEC) &&
      touches(slot)
    ) {
      wanted.add(slot);
    }
  }
  if (input.skyMapVisible) {
    if (usable("sky-map")) wanted.add("sky-map");
    for (const slot of SKY_MAP_REFINEMENT_SLOTS) {
      if (
        input.refinements.has(slot) &&
        usable(slot) &&
        within(slot, view.pixelScaleArcsec, DESI_MAX_PIXEL_SCALE_ARCSEC) &&
        // Without a readable footprint, show the publication rather than lose it.
        (!coverage.has(slot) || touches(slot))
      ) {
        wanted.add(slot);
      }
    }
  }
  return LAYER_ORDER.filter((slot) => wanted.has(slot));
}

/** Footprints worth downloading now, slightly before their survey is needed. */
export function footprintsNeeded(view: SkyView): LayerSlot[] {
  const needed: LayerSlot[] = [];
  const southOfPanStarrs = view.points.some(
    (point) => point !== undefined && point[1] < PAN_STARRS_MIN_DEC_DEG,
  );
  if (southOfPanStarrs && view.pixelScaleArcsec <= DESI_MAX_PIXEL_SCALE_ARCSEC * 4) {
    needed.push("desi");
  }
  if (view.pixelScaleArcsec <= DEEP_MAX_PIXEL_SCALE_ARCSEC * 8) needed.push(...DEEP_SLOTS);
  return needed;
}
