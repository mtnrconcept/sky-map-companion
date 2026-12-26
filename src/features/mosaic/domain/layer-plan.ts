import { cellsInView, viewCoverage, type SkyView } from "./view-cells";
import type { SkyMoc } from "./moc";

/**
 * Which image layers belong on screen.
 *
 * The background is Aladin's own surveys, unchanged at every close zoom level
 * so that the stars never move. Only once the background has no more detail to
 * give do the deep images appear, where one really exists.
 *
 * Measured offsets (2026-12, cross-correlation of the published tiles):
 *   Pan-STARRS ↔ DESI 0.23″ (max 0.47″) · DSS2 ↔ DESI 0.87″ (max 1.67″)
 */
/** Bottom to top: the sharpest image wins where several exist. */
export const DEEP_SLOTS = [
  "euclid-q1",
  "euclid-dr1",
  "euclid-ero",
  "hubble",
  "phat",
  "cosmos-web",
  "webb",
] as const;
export type DeepSlot = (typeof DEEP_SLOTS)[number];

export type LayerSlot =
  "dss2" | "pan-starrs" | "desi" | DeepSlot | "sky-map" | "sky-map-standard" | "sky-map-deep";

/** Bottom to top. JPEG surveys are opaque, so they can only be backgrounds. */
export const LAYER_ORDER: readonly LayerSlot[] = [
  "dss2",
  "pan-starrs",
  "desi",
  ...DEEP_SLOTS,
  "sky-map",
  "sky-map-standard",
  "sky-map-deep",
];
export const OPAQUE_SLOTS: ReadonlySet<LayerSlot> = new Set(["dss2", "pan-starrs"]);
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
 * One screen pixel then equals one Pan-STARRS pixel: zooming further on the
 * background would only enlarge it.
 */
export const DEEP_MAX_PIXEL_SCALE_ARCSEC = 0.25;
/** A layer already on screen stays until the view is clearly past its limit. */
const LEAVE_MARGIN = 1.3;

export interface LayerPlanInput {
  view: SkyView;
  coverage: ReadonlyMap<LayerSlot, SkyMoc>;
  /** Parts of the deep images without any hole, where nothing shows through. */
  interiors: ReadonlyMap<LayerSlot, SkyMoc>;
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
  const extent = (mocs: ReadonlyMap<LayerSlot, SkyMoc>, slot: LayerSlot) => {
    const moc = mocs.get(slot);
    return moc === undefined ? "none" : viewCoverage(moc, view, cells);
  };
  const touches = (slot: LayerSlot) => extent(coverage, slot) !== "none";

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
  for (const slot of [...DEEP_SLOTS].reverse()) {
    if (!usable(slot) || !within(slot, view.pixelScaleArcsec, DEEP_MAX_PIXEL_SCALE_ARCSEC)) {
      continue;
    }
    if (!touches(slot)) continue;
    wanted.add(slot);
    // Nothing underneath would be seen: do not download it.
    if (extent(input.interiors, slot) === "full") break;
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

/** The DESI footprint is only worth downloading near its part of the sky. */
export function desiFootprintNeeded(view: SkyView): boolean {
  return (
    view.pixelScaleArcsec <= DESI_MAX_PIXEL_SCALE_ARCSEC * 4 &&
    view.points.some((point) => point !== undefined && point[1] < PAN_STARRS_MIN_DEC_DEG)
  );
}

/** Loaded slightly before the zoom level at which deep images appear. */
export function deepSkyNeeded(view: SkyView): boolean {
  return view.pixelScaleArcsec <= DEEP_MAX_PIXEL_SCALE_ARCSEC * 16;
}
