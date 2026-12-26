import {
  DEEP_FADE,
  deepSkyNeeded,
  LAYER_ORDER,
  OPAQUE_SLOTS,
  opacityAt,
  planLayers,
  type DeepSlot,
  type LayerSlot,
} from "../domain/layer-plan";
import type { SkyMoc } from "../domain/moc";
import { isFiniteSkyPosition, VIEW_GRID_SIDE, type SkyView } from "../domain/view-cells";
import type { AladinApi, AladinInstance } from "./aladin-lite";
import { hipsMirrors, loadHipsCoverage } from "./hips-moc";
import {
  createImageLayerStack,
  type ImageLayerSpec,
  type ImageLayerState,
} from "./image-layer-stack";
import { awaitTiles } from "./tile-activity";

/** Evaluated during a zoom, not only after it: sharper tiles start loading early. */
const UPDATE_INTERVAL_MS = 120;
const FAILED_SURVEY_RETRY_MS = 60_000;
/** Beyond this field only all-sky layers are used; sampling would be useless. */
const MAX_SAMPLED_FOV_DEG = 60;

export interface SurveySource {
  url: string;
  label: string;
}

export interface SkyViewSnapshot {
  /** Each deep image on screen is listed, even when they share one layer. */
  layers: ReadonlyMap<LayerSlot, ImageLayerState>;
  unavailable: ReadonlySet<LayerSlot>;
  missingFootprints: ReadonlySet<LayerSlot>;
}

export interface SkyViewControllerOptions {
  surveys: ReadonlyMap<LayerSlot, SurveySource>;
  /** The survey Aladin was started with. */
  initial: { slot: LayerSlot; source: SurveySource };
  loadDeepSky: () => Promise<Record<"coverage" | "interiors", ReadonlyMap<DeepSlot, SkyMoc>>>;
  onChange: (snapshot: SkyViewSnapshot) => void;
  /** Called when the view has changed, with null while deep images cannot show. */
  onView?: (view: SkyView | null) => void;
  /** Called after image layers changed, e.g. to keep a comparison on top. */
  onStackChange?: () => void;
}

function readPixelScale(aladin: AladinInstance): number | null {
  const scale = (aladin.getFov()[0] * 3_600) / aladin.getSize()[0];
  return Number.isFinite(scale) && scale > 0 ? scale : null;
}

/** Positions seen on screen, on a regular grid. */
export function readSkyView(aladin: AladinInstance): SkyView | null {
  const fovDeg = aladin.getFov()[0];
  const [width, height] = aladin.getSize();
  if (!Number.isFinite(fovDeg) || fovDeg <= 0 || !(width > 0) || !(height > 0)) return null;
  const pixelScaleArcsec = (fovDeg * 3_600) / width;
  if (fovDeg > MAX_SAMPLED_FOV_DEG) return { points: [], pixelScaleArcsec, fovDeg };
  const points: SkyView["points"][number][] = [];
  for (let row = 0; row < VIEW_GRID_SIDE; row += 1) {
    for (let column = 0; column < VIEW_GRID_SIDE; column += 1) {
      let position: unknown;
      try {
        position = aladin.pix2world(
          (column / (VIEW_GRID_SIDE - 1)) * width,
          (row / (VIEW_GRID_SIDE - 1)) * height,
          "icrs",
        );
      } catch {
        // Outside the projected sphere.
      }
      points.push(isFiniteSkyPosition(position) ? position : undefined);
    }
  }
  return { points, pixelScaleArcsec, fovDeg };
}

/** Decides and applies which surveys are on screen while the user explores. */
export function createSkyViewController(
  api: AladinApi,
  aladin: AladinInstance,
  options: SkyViewControllerOptions,
) {
  const lifetime = new AbortController();
  const sources = new Map<LayerSlot, SurveySource>(options.surveys);
  sources.set(options.initial.slot, options.initial.source);
  const coverage = new Map<LayerSlot, SkyMoc>();
  const footprintRequests = new Set<LayerSlot>();
  const missingFootprints = new Set<LayerSlot>();
  const unavailable = new Set<LayerSlot>();
  const triedMirrors = new Map<LayerSlot, number>();
  const refinements = new Set<LayerSlot>();
  const retryTimers = new Set<ReturnType<typeof setTimeout>>();
  let skyMapVisible = false;
  let deepImagesVisible = true;
  let sharpeningVisible = true;
  let deepSkyRequested = false;
  let interiors: ReadonlyMap<LayerSlot, SkyMoc> = new Map();
  let deepImages: readonly DeepSlot[] = [];
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  let lastUpdate = Number.NEGATIVE_INFINITY;

  const publish = () => {
    if (lifetime.signal.aborted) return;
    options.onChange({
      layers: new Map(
        [...stack.states()].flatMap(([slot, state]): [LayerSlot, ImageLayerState][] =>
          slot === "deep" ? deepImages.map((image) => [image, state]) : [[slot, state]],
        ),
      ),
      unavailable: new Set(unavailable),
      missingFootprints: new Set(missingFootprints),
    });
  };

  const stack = createImageLayerStack<LayerSlot>(api, aladin, {
    order: LAYER_ORDER,
    awaitTiles,
    onChange: () => {
      publish();
      options.onStackChange?.();
    },
    onError: (slot, reason) => {
      const source = sources.get(slot);
      const mirrors = source ? hipsMirrors(source.url) : [];
      const next = (triedMirrors.get(slot) ?? 0) + 1;
      if (next < mirrors.length) triedMirrors.set(slot, next);
      else {
        console.warn("[global-mosaic] survey unavailable", slot, reason);
        triedMirrors.delete(slot);
        unavailable.add(slot);
        const timer = setTimeout(() => {
          retryTimers.delete(timer);
          unavailable.delete(slot);
          requestUpdate();
        }, FAILED_SURVEY_RETRY_MS);
        retryTimers.add(timer);
      }
      requestUpdate();
    },
  });

  const loadFootprint = (slot: LayerSlot, forceRetry = false) => {
    const source = sources.get(slot);
    if (!source || coverage.has(slot) || footprintRequests.has(slot)) return;
    if (missingFootprints.has(slot) && !forceRetry) return;
    footprintRequests.add(slot);
    void loadHipsCoverage(source.url, { forceRetry, signal: lifetime.signal })
      .then((moc) => {
        coverage.set(slot, moc);
        missingFootprints.delete(slot);
      })
      .catch((reason: unknown) => {
        if (lifetime.signal.aborted) return;
        console.warn("[global-mosaic] survey footprint unavailable", slot, reason);
        missingFootprints.add(slot);
      })
      .finally(() => {
        footprintRequests.delete(slot);
        if (lifetime.signal.aborted) return;
        publish();
        requestUpdate();
      });
  };

  const loadDeepSky = () => {
    if (deepSkyRequested) return;
    deepSkyRequested = true;
    options
      .loadDeepSky()
      .then((deepSky) => {
        for (const [slot, moc] of deepSky.coverage) coverage.set(slot, moc);
        interiors = deepSky.interiors;
        requestUpdate();
      })
      .catch((reason: unknown) => {
        deepSkyRequested = false;
        console.warn("[global-mosaic] deep coverage unavailable", reason);
      });
  };

  const update = () => {
    lastUpdate = performance.now();
    const view = readSkyView(aladin);
    if (!view) return;
    if (deepSkyNeeded(view)) loadDeepSky();
    options.onView?.(deepImagesVisible && view.pixelScaleArcsec < DEEP_FADE.from ? view : null);
    const absent = LAYER_ORDER.filter((slot) => !sources.has(slot));
    const plan = planLayers({
      view,
      coverage,
      interiors,
      current: new Set(stack.states().keys()),
      unavailable: new Set([...unavailable, ...absent]),
      skyMapVisible,
      deepImagesVisible,
      sharpeningVisible,
      refinements,
    });
    const sameImages = plan.deepImages.join() === deepImages.join();
    deepImages = plan.deepImages;
    stack.set(
      plan.layers.map((slot): ImageLayerSpec<LayerSlot> => {
        const { url, label } = sources.get(slot)!;
        const mirror = hipsMirrors(url)[triedMirrors.get(slot) ?? 0] ?? url;
        return { slot, url: mirror, label, opaque: OPAQUE_SLOTS.has(slot) };
      }),
    );
    if (!sameImages) publish();
  };

  function requestUpdate() {
    if (lifetime.signal.aborted) return;
    // Opacity follows every zoom step; choosing the layers can wait a little.
    const scale = readPixelScale(aladin);
    if (scale !== null) stack.fade((slot) => opacityAt(slot, scale));
    if (updateTimer !== undefined) return;
    const delay = Math.max(0, UPDATE_INTERVAL_MS - (performance.now() - lastUpdate));
    updateTimer = setTimeout(() => {
      updateTimer = undefined;
      if (!lifetime.signal.aborted) update();
    }, delay);
  }

  stack.adopt({
    slot: options.initial.slot,
    ...options.initial.source,
    opaque: OPAQUE_SLOTS.has(options.initial.slot),
  });

  return {
    requestUpdate,
    /** A survey whose address is only known after a health check. */
    addSurvey(slot: LayerSlot, source: SurveySource) {
      sources.set(slot, source);
      requestUpdate();
    },
    addRefinement(slot: LayerSlot, source: SurveySource) {
      sources.set(slot, source);
      refinements.add(slot);
      loadFootprint(slot);
      requestUpdate();
    },
    setSkyMapVisible(visible: boolean) {
      skyMapVisible = visible;
      requestUpdate();
    },
    setSharpeningVisible(visible: boolean) {
      sharpeningVisible = visible;
      requestUpdate();
    },
    setDeepImagesVisible(visible: boolean) {
      deepImagesVisible = visible;
      requestUpdate();
    },
    retry() {
      for (const timer of retryTimers) clearTimeout(timer);
      retryTimers.clear();
      unavailable.clear();
      for (const slot of [...missingFootprints]) loadFootprint(slot, true);
      requestUpdate();
    },
    dispose() {
      lifetime.abort();
      clearTimeout(updateTimer);
      for (const timer of retryTimers) clearTimeout(timer);
      stack.dispose();
    },
  };
}
