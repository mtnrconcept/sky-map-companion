import { cellsInView, viewCoverage, type SkyView } from "./view-cells";
import type { SkyMoc } from "./moc";

/**
 * Which image layers belong on screen.
 *
 * The background is DSS2 at every zoom level: one source, so the stars never
 * move and the nebulae keep their look. Gaia replaces it where DSS2 is absent:
 * on a site that sells subscriptions, or when all its servers are down. Finer images are laid over it and fade
 * in with the zoom: nothing ever appears at once.
 */
/**
 * Surveys used only around some pictures, under them, where DSS2 is burnt out:
 * star clusters and the cores of galaxies would be a white stain.
 */
export const PATCH_SLOTS = ["patch-north", "patch-south", "patch-sloan"] as const;
export type PatchSlot = (typeof PATCH_SLOTS)[number];
export const isPatchSlot = (slot: string): slot is PatchSlot =>
  PATCH_SLOTS.some((patch) => patch === slot);

/** Bottom to top: the sharpest image wins where several exist. */
export const DEEP_SLOTS = [
  ...PATCH_SLOTS,
  "rubin",
  "ground",
  "euclid-q1",
  "euclid-dr1",
  "euclid-south",
  "euclid-north",
  "euclid-bulge",
  "panorama",
  "phat",
  "cosmos-web",
  "space",
] as const;
export type DeepSlot = (typeof DEEP_SLOTS)[number];

/** Made of pictures placed one by one, which no survey publishes together. */
export type PictureSlot = Extract<DeepSlot, "ground" | "panorama" | "space">;
export const isPictureSlot = (slot: string): slot is PictureSlot =>
  slot === "ground" || slot === "panorama" || slot === "space";

/**
 * "deep" is all the deep images already laid over each other. One layer each
 * would let the background through several times during a fade, and draw their
 * outlines. It is only the case in browsers that cannot do better.
 */
export type LayerSlot =
  | "gaia"
  | "dss2"
  | "dss2-sharp"
  | DeepSlot
  | "deep"
  | "sky-map"
  | "sky-map-standard"
  | "sky-map-deep";

/** Bottom to top. JPEG surveys are opaque, so they can only be backgrounds. */
export const LAYER_ORDER: readonly LayerSlot[] = [
  "gaia",
  "dss2",
  "dss2-sharp",
  ...DEEP_SLOTS,
  "deep",
  "sky-map",
  "sky-map-standard",
  "sky-map-deep",
];
export const OPAQUE_SLOTS: ReadonlySet<LayerSlot> = new Set(["gaia", "dss2"]);
export const SKY_MAP_REFINEMENT_SLOTS = ["sky-map-standard", "sky-map-deep"] as const;

/** Screen scales, in arcseconds per pixel, between which a layer fades in. */
export interface FadeRange {
  /** Still invisible: the layer starts loading here. */
  from: number;
  /** Fully visible. */
  to: number;
}
/** From the finest published DSS2 pixel to the first sharpened one. */
export const SHARP_FADE: FadeRange = { from: 0.8, to: 0.4 };
/**
 * Fully visible while a whole picture still fits on the screen: nine out of ten
 * are less than twelve arcminutes wide.
 */
export const DEEP_FADE: FadeRange = { from: 2.4, to: 0.8 };
export const REFINEMENT_FADE: FadeRange = { from: 6, to: 3 };

const FADES: ReadonlyMap<LayerSlot, FadeRange> = new Map<LayerSlot, FadeRange>([
  ["dss2-sharp", SHARP_FADE],
  ...[...DEEP_SLOTS, "deep" as const].map((slot) => [slot, DEEP_FADE] as const),
  ...SKY_MAP_REFINEMENT_SLOTS.map((slot) => [slot, REFINEMENT_FADE] as const),
]);

/** Opacity of a layer at a zoom level, 0 to 1. */
export function opacityAt(slot: LayerSlot, pixelScaleArcsec: number): number {
  const fade = FADES.get(slot);
  if (!fade) return 1;
  // Each zoom step multiplies the scale: equal steps give equal progress.
  const progress = Math.log(fade.from / pixelScaleArcsec) / Math.log(fade.from / fade.to);
  const t = Math.min(1, Math.max(0, progress));
  return t * t * (3 - 2 * t);
}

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
  sharpeningVisible: boolean;
  /** Published Sky Map refinements, whether or not their coverage is known. */
  refinements: ReadonlySet<LayerSlot>;
}

export interface LayerPlan {
  /** Bottom to top. */
  layers: LayerSlot[];
  /** Deep images on screen, alone or in the layer "deep". */
  deepImages: DeepSlot[];
}

export function planLayers(input: LayerPlanInput): LayerPlan {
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
  const background = (["dss2", "gaia"] as const).find(usable);
  if (background) wanted.add(background);
  const scale = view.pixelScaleArcsec;
  const deepImages: DeepSlot[] = [];
  let hidden = false;
  for (const slot of input.deepImagesVisible ? [...DEEP_SLOTS].reverse() : []) {
    const layer = usable("deep") ? "deep" : slot;
    if (hidden || !usable(layer) || !within(layer, scale, DEEP_FADE.from) || !touches(slot)) {
      continue;
    }
    wanted.add(layer);
    deepImages.unshift(slot);
    // Nothing underneath would be seen: do not download it.
    hidden = scale <= DEEP_FADE.to && extent(input.interiors, slot) === "full";
  }
  if (
    input.sharpeningVisible &&
    !hidden &&
    usable("dss2-sharp") &&
    within("dss2-sharp", scale, SHARP_FADE.from)
  ) {
    wanted.add("dss2-sharp");
  }
  if (input.skyMapVisible) {
    if (usable("sky-map")) wanted.add("sky-map");
    for (const slot of SKY_MAP_REFINEMENT_SLOTS) {
      if (
        input.refinements.has(slot) &&
        usable(slot) &&
        within(slot, scale, REFINEMENT_FADE.from) &&
        // Without a readable footprint, show the publication rather than lose it.
        (!coverage.has(slot) || touches(slot))
      ) {
        wanted.add(slot);
      }
    }
  }
  return { layers: LAYER_ORDER.filter((slot) => wanted.has(slot)), deepImages };
}

/** Loaded slightly before the zoom level at which deep images appear. */
export function deepSkyNeeded(view: SkyView): boolean {
  return view.pixelScaleArcsec <= DEEP_FADE.from * 4;
}
