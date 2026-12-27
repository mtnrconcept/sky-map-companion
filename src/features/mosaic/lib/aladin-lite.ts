import { HIPS_SURVEYS, hipsServiceUrlForSurvey } from "../domain/hips-surveys";

const ALADIN_LITE_VERSION = "3.8.2";

export interface AladinPosition {
  ra: number;
  dec: number;
  dragging?: boolean;
  frame?: string;
}

export interface AladinImageSurvey {
  setOpacity(opacity: number): void;
  getAlpha?(): number;
  /** Aladin 3.8.2 resolves metadata separately from attaching the layer. */
  query?: Promise<AladinImageSurvey>;
  added?: boolean;
  url?: string;
}

export interface AladinStarSource {
  ra: number;
  dec: number;
  data: Record<string, unknown>;
}

export interface AladinCatalogLayer {
  show(): void;
  hide(): void;
  getSources(): AladinStarSource[];
}

export interface AladinStarCatalog extends AladinCatalogLayer {
  addSources(sources: AladinStarSource[]): void;
  removeAll(): void;
}

export interface AladinProgressiveCatalog extends AladinCatalogLayer {
  isReady: boolean;
  /** Required to reject a malformed Metadata.xml response in the pinned SDK. */
  keyRa?: string | null;
  keyDec?: string | null;
}

export interface AladinGraphicOverlay {
  add(shape: object, redraw?: boolean): void;
  addFootprints(shapes: object[]): void;
  show(): void;
  hide(): void;
}

export interface AladinCatalogOptions {
  name: string;
  color: string;
  shape: string;
  sourceSize: number;
  onClick?: "showPopup" | "showTable" | ((source: AladinStarSource) => void);
  limit?: number;
  displayLabel?: boolean;
  labelColumn?: string;
  labelColor?: string;
  labelFont?: string;
  readOnly?: boolean;
}

export interface AladinImageOptions {
  url?: string;
  name?: string;
  opacity?: number;
  successCallback?: (survey: AladinImageSurvey) => void;
  errorCallback?: (reason: unknown) => void;
}

/** Coverage drawn on the map. Decisions use SkyMoc, which works without a view. */
export interface AladinMoc {
  name?: string;
}

/** Internals of the pinned SDK, only reached through the helpers of this file. */
interface AladinView {
  redrawClbk?: (now: number) => void;
  imageCanvas?: HTMLCanvasElement;
  swapLayers?(first: string, second: string): void;
}

export interface AladinInstance {
  addCatalog(catalog: AladinCatalogLayer): void;
  addOverlay(overlay: AladinGraphicOverlay): void;
  removeOverlay(overlay: AladinCatalogLayer | AladinGraphicOverlay | AladinMoc | string): void;
  removeImageLayer(layerName: string): void;
  setCooGrid(options: {
    enabled?: boolean;
    color?: string;
    opacity?: number;
    showLabels?: boolean;
    labelSize?: number;
  }): void;
  getGridOptions(): { enabled: boolean };
  showPopup(ra: number, dec: number, title: string, content: string): void;
  getFov(): [number, number];
  getFoVCorners(nseg?: number, frame?: string): readonly (readonly [number, number])[];
  getRaDec(): [number, number];
  gotoRaDec(ra: number, dec: number): void;
  getOverlayImageLayer(layerName: string): AladinImageSurvey | undefined;
  getStackLayers(): string[];
  /** Exchanges two image layers without reloading them (added by this module). */
  swapImageLayers(first: string, second: string): void;
  getSize(): [number, number];
  pix2world(x: number, y: number, frame?: string): readonly [number, number] | undefined;
  addMOC(moc: AladinMoc): void;
  off(event: string): void;
  on(event: "positionChanged", callback: (position: AladinPosition) => void): void;
  on(event: "zoomChanged", callback: (fov: number) => void): void;
  /** Also fired when a pan ends, with isDragging set. */
  on(
    event: "click",
    callback: (position: { ra: number; dec: number; isDragging?: boolean }) => void,
  ): void;
  on(event: "objectClicked", callback: (object: unknown) => void): void;
  setBaseImageLayer(survey: string | AladinImageSurvey): AladinImageSurvey;
  setOverlayImageLayer(survey: string | AladinImageSurvey, layerName: string): AladinImageSurvey;
  setFoV(fov: number): void;
  setProjection(projection: string): void;
}

export interface AladinApi {
  init: Promise<void>;
  catalog(options: AladinCatalogOptions): AladinStarCatalog;
  catalogHiPS(url: string, options: AladinCatalogOptions): AladinProgressiveCatalog;
  imageHiPS(url: string, options?: AladinImageOptions): AladinImageSurvey;
  graphicOverlay(options: {
    name: string;
    color: string;
    lineWidth?: number;
  }): AladinGraphicOverlay;
  polyline(points: number[][], options?: { color?: string; lineWidth?: number }): object;
  source(ra: number, dec: number, data: Record<string, unknown>): AladinStarSource;
  MOCFromJSON(cells: Record<string, number[]>, options: Record<string, unknown>): AladinMoc;
  aladin(
    element: HTMLElement,
    options: {
      survey: string | undefined;
      /** Aladin v3 only reads surveyUrl when survey is explicitly undefined. */
      surveyUrl?: string[];
      /** Curated URLs prevent the SDK from using its failing CDS default favorites. */
      hipsList?: Array<{ id: string; name: string; url: string }>;
      fov: number;
      projection: string;
      cooFrame: string;
      backgroundColor?: string;
      showReticle: boolean;
      showCooGridControl: boolean;
      showCooGrid: boolean;
      showLayersControl?: boolean;
      showSimbadPointerControl: boolean;
      showContextMenu: boolean;
      showFullscreenControl: boolean;
    },
  ): AladinInstance;
}

/** Commandes d'Aladin : sans nom accessible et en anglais dans la version 3.8.2. */
const CONTROL_LABELS: readonly [selector: string, label: string][] = [
  [".aladin-cooFrame select", "Système de coordonnées"],
  [".aladin-location-copy", "Copier les coordonnées du centre"],
  [".aladin-location input", "Chercher un objet ou des coordonnées"],
  ["button.aladin-zoom-in", "Zoom avant"],
  ["button.aladin-zoom-out", "Zoom arrière"],
  [".aladin-projection-control button, button.aladin-projection-control", "Changer de projection"],
  [".aladin-fullScreen-control button, button.aladin-fullScreen-control", "Plein écran"],
];

export function labelAladinControls(element: HTMLElement): void {
  for (const [selector, label] of CONTROL_LABELS) {
    for (const control of element.querySelectorAll(selector)) {
      control.setAttribute("aria-label", label);
      if (control instanceof HTMLInputElement) control.placeholder = "Chercher un objet…";
      const tooltip = control
        .closest(".aladin-tooltip-container")
        ?.querySelector(":scope > .aladin-tooltip");
      if (tooltip) tooltip.textContent = label;
    }
  }
}

let aladinLoader: Promise<AladinApi> | null = null;
let patchedApi: AladinApi | null = null;

function patchAladinApi(api: AladinApi): AladinApi {
  if (patchedApi === api) return api;
  const originalAladin = api.aladin.bind(api);
  api.aladin = (element, options) => {
    const initialUrl = hipsServiceUrlForSurvey(options.survey ?? "P/DSS2/color");

    // In Aladin 3.8.2, its built-in default survey "P/DSS2/color" triggers
    // a relative GET /P/DSS2/color/properties when the remote CDS registry
    // times out. An explicitly undefined 'survey' is required: otherwise the
    // SDK ignores surveyUrl (see Aladin.js initialization source).
    // Using absolute URLs also avoids CDS MOC lookups for favorite layers.
    const favorites = new Map<string, { id: string; name: string; url: string }>();
    favorites.set(initialUrl, { id: initialUrl, name: "Fond céleste actif", url: initialUrl });
    for (const survey of HIPS_SURVEYS) {
      const url = hipsServiceUrlForSurvey(survey.id);
      if (!favorites.has(url)) {
        favorites.set(url, { id: url, name: survey.label, url });
      }
    }

    const instance = originalAladin(element, {
      ...options,
      survey: undefined,
      surveyUrl: [initialUrl],
      hipsList: [...favorites.values()],
    });
    labelAladinControls(element);
    const originalSetBaseImageLayer = instance.setBaseImageLayer.bind(instance);
    instance.setBaseImageLayer = (survey) =>
      originalSetBaseImageLayer(
        typeof survey === "string" ? hipsServiceUrlForSurvey(survey) : survey,
      );
    const originalSetOverlayImageLayer = instance.setOverlayImageLayer.bind(instance);
    instance.setOverlayImageLayer = (survey, layerName) =>
      originalSetOverlayImageLayer(
        typeof survey === "string" ? hipsServiceUrlForSurvey(survey) : survey,
        layerName,
      );
    instance.swapImageLayers = (first, second) => {
      const { view } = instance as unknown as { view?: AladinView };
      view?.swapLayers?.(first, second);
    };
    if (typeof instance.off !== "function") {
      // 3.8.2 stores one callback per event but has no off method. Replacing
      // that slot releases closures retained after the React viewer unmounts.
      instance.off = (event) => {
        if (typeof instance.on === "function") {
          const on = instance.on as (name: string, callback: () => void) => void;
          on.call(instance, event, () => undefined);
        }
      };
    }
    return instance;
  };
  patchedApi = api;
  return api;
}

/**
 * Aladin 3.8.2 has no destructor: its render loop and WebGL context outlive
 * the page. Browsers cap live contexts (16 in Chrome) and then kill the oldest
 * one, so every visit to the map would otherwise bring the next crash closer.
 */
export function releaseAladin(instance: AladinInstance, element: HTMLElement): void {
  const { view } = instance as unknown as { view?: AladinView };
  if (view) view.redrawClbk = () => undefined;
  const canvas = view?.imageCanvas;
  element.replaceChildren();
  // One frame later, so that an already scheduled redraw still finds its context.
  requestAnimationFrame(() => {
    canvas?.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  });
}

export function loadAladinLite(): Promise<AladinApi> {
  if (aladinLoader) return aladinLoader;
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Aladin Lite requires a browser environment"));
  }

  aladinLoader = import("aladin-lite")
    .then(async ({ default: api }) => {
      await api.init;
      return patchAladinApi(api);
    })
    .catch((error) => {
      aladinLoader = null;
      throw error;
    });

  return aladinLoader;
}

export { ALADIN_LITE_VERSION };
