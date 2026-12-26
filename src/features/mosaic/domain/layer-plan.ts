import { cellsInView, viewCoverage, type SkyView } from "./view-cells";
import type { SkyMoc } from "./moc";

/**
 * Which image layers belong on screen.
 *
 * The background is DSS2 at every zoom level: one source, so the stars never
 * move and the nebulae keep their look. Deep images only appear once even the
 * sharpened DSS2 has no more detail to give, where one really exists.
 */
/** Bottom to top: the sharpest image wins where several exist. */
export const DEEP_SLOTS = [
  "euclid-q1",
  "euclid-dr1",
  "hubble",
  "phat",
  "cosmos-web",
  "webb",
] as const;
export type DeepSlot = (typeof DEEP_SLOTS)[number];

export type LayerSlot = "dss2" | DeepSlot | "sky-map" | "sky-map-standard" | "sky-map-deep";

/** Bottom to top. JPEG surveys are opaque, so they can only be backgrounds. */
export const LAYER_ORDER: readonly LayerSlot[] = [
  "dss2",
  ...DEEP_SLOTS,
  "sky-map",
  "sky-map-standard",
  "sky-map-deep",
];
export const OPAQUE_SLOTS: ReadonlySet<LayerSlot> = new Set(["dss2"]);
export const SKY_MAP_REFINEMENT_SLOTS = ["sky-map-standard", "sky-map-deep"] as const;

/** Sky Map refinements have no use above this scale. */
export const REFINEMENT_MAX_PIXEL_SCALE_ARCSEC = 6;
/**
 * One screen pixel then equals one pixel of the sharpened DSS2: zooming
 * further on it would only enlarge it.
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
  deepImagesVisible: boolean;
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
  if (usable("dss2")) wanted.add("dss2");
  for (const slot of input.deepImagesVisible ? [...DEEP_SLOTS].reverse() : []) {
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
        within(slot, view.pixelScaleArcsec, REFINEMENT_MAX_PIXEL_SCALE_ARCSEC) &&
        // Without a readable footprint, show the publication rather than lose it.
        (!coverage.has(slot) || touches(slot))
      ) {
        wanted.add(slot);
      }
    }
  }
  return LAYER_ORDER.filter((slot) => wanted.has(slot));
}

/** Loaded slightly before the zoom level at which deep images appear. */
export function deepSkyNeeded(view: SkyView): boolean {
  return view.pixelScaleArcsec <= DEEP_MAX_PIXEL_SCALE_ARCSEC * 16;
}
