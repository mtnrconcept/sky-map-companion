import { useCallback, useEffect, useRef, useState } from "react";
import { Layers, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";
import { selectionFromClick, type MapSelection } from "../domain/cell-selection";
import {
  GLOBAL_MOSAIC_HIPS_URL,
  GLOBAL_MOSAIC_MAX_ORDER,
  versionedGlobalMosaicUrl,
} from "../domain/global-hips";
import { GAIA_HIPS_URL, HIPS_SURVEYS, surveyForLayer } from "../domain/hips-surveys";
import { creditsOf, mayShow } from "../domain/image-rights";
import {
  hipsPixelScaleArcsec,
  IVOA_HIPS_DEEP_POINTER_PATH,
  IVOA_HIPS_DEEP_STORAGE_PREFIX,
  IVOA_HIPS_POINTER_PATH,
  IVOA_HIPS_STORAGE_PREFIX,
  parseIvoaHipsPointer,
  type IvoaHipsPointer,
} from "../domain/ivoa-hips";
import {
  DEEP_FADE,
  DEEP_SLOTS,
  isPatchSlot,
  isPictureSlot,
  LAYER_ORDER,
  type DeepSlot,
  type PictureSlot,
  type LayerSlot,
} from "../domain/layer-plan";
import { SkyMoc } from "../domain/moc";
import {
  ALADIN_LITE_VERSION,
  loadAladinLite,
  releaseAladin,
  type AladinInstance,
} from "../lib/aladin-lite";
import { drawCellOutline } from "../lib/cell-outline";
import { loadDeepSky } from "../lib/deep-sky";
import { gaiaMapIsHealthy, resolveHealthyDss2Mirror } from "../lib/hips-health";
import { loadPublishedCoverage } from "../lib/hips-moc";
import {
  createSkyViewController,
  type SkyViewSnapshot,
  type SurveySource,
} from "../lib/sky-view-controller";
import { createStellarIdentifier, type StellarIdentifier } from "../lib/stellar-identification";
import { drawSkyZones } from "../lib/sky-zones";
import {
  createSeamlessSky,
  haloFile,
  type DeepSource,
  type SeamlessSky,
} from "../seamless/seamless-sky";
import { createPictureCredits, type PictureCredit } from "../seamless/picture-credits";
import { createSharpSky, SHARP_SKY_ORDER, type SharpSky } from "../sharpen/sharp-sky";
import { createViewReadoutStore } from "../lib/view-readout-store";
import { useSkyOverlays, type SkyOverlayConnection } from "../hooks/useSkyOverlays";
import { SelectedCellCard } from "./SelectedCellCard";
import { SkyOverlayPanel } from "./SkyOverlayPanel";
import { ViewReadout } from "./ViewReadout";

const ALL_SKY_RA_DEG = 180;
const ALL_SKY_DEC_DEG = 0;
const ALL_SKY_FOV_DEG = 360;
const LOCAL_FOV_DEG = 120;
const DERIVED_BUCKET = "astro-derived";
const COVERAGE_TIMEOUT_MS = 15_000;
const UNCOVERED_ZONE = { name: "Zones à observer", color: "#b91c1c" };
const DEEP_ZONE = { name: "Zones ultra-détaillées", color: "#22d3ee" };
const SKY_MAP_LABEL = "Mosaïque Sky Map";
const NO_LAYERS: SkyViewSnapshot = {
  layers: new Map(),
  unavailable: new Set(),
  missingFootprints: new Set(),
};

type Projection = "AIT" | "SIN";
type Zones = "uncovered" | "deep";

interface MasterSummary {
  object_id: string;
  source_uploads_count: number;
}

interface PublishedSkyLayer {
  pointer: IvoaHipsPointer;
  hipsUrl: string;
}

const PICTURE_LAYERS: Record<PictureSlot, { label: string; provider: string; maxOrder: number }> = {
  panorama: { label: "Mosaïque Hubble d'Andromède", provider: "NASA, ESA, STScI", maxOrder: 12 },
  space: { label: "Photos Hubble et Webb", provider: "ESA, NASA, CSA et STScI", maxOrder: 14 },
  ground: { label: "Photos des grands télescopes", provider: "ESO et NOIRLab", maxOrder: 12 },
};

function deepSources(): Map<DeepSlot, DeepSource> {
  const sources = new Map<DeepSlot, DeepSource>();
  for (const slot of DEEP_SLOTS) {
    if (!mayShow(slot)) continue;
    if (isPictureSlot(slot)) {
      const { label, maxOrder, provider } = PICTURE_LAYERS[slot];
      sources.set(slot, { url: null, label, maxOrder, credit: `${provider} (CC BY 4.0)` });
      continue;
    }
    const survey = surveyForLayer(slot);
    if (!survey) continue;
    const { serviceUrl: url, label, maxOrder, extension = "png", provider, credit } = survey;
    sources.set(slot, { url, label, maxOrder, extension, credit: credit?.text ?? provider });
  }
  return sources;
}

function describeLayer(slot: LayerSlot): { label: string; provider: string; maxOrder?: number } {
  const survey = surveyForLayer(slot);
  if (survey) return survey;
  if (isPictureSlot(slot)) return PICTURE_LAYERS[slot];
  if (slot === "dss2-sharp") {
    return {
      label: "Étoiles et détails affinés",
      provider: "Pan-STARRS, DESI et DECaPS",
      maxOrder: SHARP_SKY_ORDER,
    };
  }
  if (slot === "deep") return { label: "Images ultra-détaillées", provider: "Sky Map" };
  if (slot === "sky-map") {
    return { label: SKY_MAP_LABEL, provider: "Sky Map", maxOrder: GLOBAL_MOSAIC_MAX_ORDER };
  }
  return {
    label: slot === "sky-map-deep" ? "Sky Map Deep" : "Sky Map standard",
    provider: "Sky Map",
  };
}

function publicDerivativeUrl(path: string): string {
  const { data } = supabase.storage.from(DERIVED_BUCKET).getPublicUrl(path);
  const publicUrl = data.publicUrl;
  if (!publicUrl || !publicUrl.startsWith("https://")) {
    throw new Error("URL publique de la mosaïque indisponible");
  }
  return publicUrl;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

async function fetchPublishedSkyLayer(
  pointerPath: string,
  storagePrefix: string,
  signal: AbortSignal,
): Promise<PublishedSkyLayer | null> {
  // The map also works without any database: nothing is published then.
  if (!DATABASE_CONFIGURED) return null;
  const response = await fetch(publicDerivativeUrl(pointerPath), {
    cache: "no-store",
    signal,
  });
  // Supabase Storage answers 400 or 404 while nothing has been published yet.
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`publication Sky Map indisponible (${response.status})`);
  }
  const pointer = parseIvoaHipsPointer(await response.json(), storagePrefix);
  return {
    pointer,
    hipsUrl: publicDerivativeUrl(pointer.root_path).replace(/\/$/, ""),
  };
}

export function GlobalMosaicObservatory({
  selection,
  onSelectionChange,
}: {
  selection: MapSelection | null;
  onSelectionChange: (selection: MapSelection | null) => void;
}) {
  const selectedCell = selection?.kind === "cell" ? selection.cell : null;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const aladinRef = useRef<AladinInstance | null>(null);
  const controllerRef = useRef<ReturnType<typeof createSkyViewController> | null>(null);
  const stellarIdentifierRef = useRef<StellarIdentifier | null>(null);
  const layersPanelRef = useRef<HTMLDivElement | null>(null);
  const [overlayConnection, setOverlayConnection] = useState<SkyOverlayConnection | null>(null);
  const overlays = useSkyOverlays(overlayConnection, "sky-map:mosaic-overlays:v1");
  const refreshOverlaysRef = useRef(overlays.refreshViewport);
  refreshOverlaysRef.current = overlays.refreshViewport;
  const restoreImageOrderRef = useRef(overlays.ensureImageOnTop);
  restoreImageOrderRef.current = overlays.ensureImageOnTop;
  const stellarEnabled =
    overlays.snapshot.layers.gaia.enabled || overlays.snapshot.layers["bright-stars"].enabled;
  const stellarEnabledRef = useRef(stellarEnabled);
  const [readout] = useState(() =>
    createViewReadoutStore({
      ra: ALL_SKY_RA_DEG,
      dec: ALL_SKY_DEC_DEG,
      fovDeg: ALL_SKY_FOV_DEG,
    }),
  );
  const [projection, setProjection] = useState<Projection>("AIT");
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [backgroundWarning, setBackgroundWarning] = useState<string | null>(null);
  const [masters, setMasters] = useState<MasterSummary[]>([]);
  const [hipsPointer, setHipsPointer] = useState<IvoaHipsPointer | null>(null);
  const [deepHipsPointer, setDeepHipsPointer] = useState<IvoaHipsPointer | null>(null);
  const [mirrorHost, setMirrorHost] = useState<string | null>(null);
  const [layerSnapshot, setLayerSnapshot] = useState<SkyViewSnapshot>(NO_LAYERS);
  const sharpSkyRef = useRef<SharpSky | null>(null);
  const seamlessSkyRef = useRef<SeamlessSky | null>(null);
  const pictureCreditsRef = useRef<ReturnType<typeof createPictureCredits> | null>(null);
  const [picturesOnScreen, setPicturesOnScreen] = useState<readonly PictureCredit[]>([]);
  const [sharpened, setSharpened] = useState(false);
  const [deepImagesVisible, setDeepImagesVisible] = useState(true);
  const [skyMapVisible, setSkyMapVisible] = useState(false);
  const [zones, setZones] = useState<Zones | null>(null);
  const [zoneMocs, setZoneMocs] = useState<Partial<Record<Zones, SkyMoc>>>({});

  useEffect(() => {
    if (!DATABASE_CONFIGURED) return;
    let cancelled = false;

    supabase
      .from("astro_masters")
      .select("object_id,source_uploads_count")
      .eq("is_current", true)
      .then(({ data, error: queryError }) => {
        if (cancelled) return;
        if (queryError) {
          console.warn("[global-mosaic] master summary unavailable", queryError.message);
          return;
        }
        setMasters((data ?? []) as MasterSummary[]);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    stellarEnabledRef.current = stellarEnabled;
    stellarIdentifierRef.current?.setEnabled(stellarEnabled);
  }, [stellarEnabled]);

  const zoneMoc = zones ? zoneMocs[zones] : undefined;
  useEffect(() => {
    if (!overlayConnection || !zones || !zoneMoc) return;
    return drawSkyZones(
      overlayConnection.api,
      overlayConnection.aladin,
      zoneMoc,
      zones === "deep" ? DEEP_ZONE : UNCOVERED_ZONE,
    );
  }, [overlayConnection, zones, zoneMoc]);

  // Our own coverage is only read by visitors who ask for it.
  useEffect(() => {
    if (!overlayConnection || (!skyMapVisible && zones !== "uncovered")) return;
    let cancelled = false;
    const rootUrl = new URL(GLOBAL_MOSAIC_HIPS_URL, window.location.origin).href;
    void loadPublishedCoverage(rootUrl, COVERAGE_TIMEOUT_MS).then((published) => {
      if (cancelled) return;
      controllerRef.current?.addSurvey("sky-map", {
        url: published ? versionedGlobalMosaicUrl(rootUrl, published.revision) : rootUrl,
        label: SKY_MAP_LABEL,
      });
      if (published) {
        const uncovered = published.moc.complement();
        setZoneMocs((current) => ({ ...current, uncovered }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [overlayConnection, skyMapVisible, zones]);

  useEffect(() => {
    if (zones !== "deep") return;
    let cancelled = false;
    loadDeepSky()
      .then(({ coverage }) => {
        if (cancelled) return;
        const deep = SkyMoc.union(coverage.values());
        setZoneMocs((current) => ({ ...current, deep }));
      })
      .catch((reason: unknown) => console.warn("[global-mosaic] deep zones unavailable", reason));
    return () => {
      cancelled = true;
    };
  }, [zones]);

  useEffect(() => {
    if (!overlayConnection || !selectedCell) return;
    return drawCellOutline(overlayConnection.api, overlayConnection.aladin, selectedCell);
  }, [overlayConnection, selectedCell]);

  useEffect(() => {
    let cancelled = false;
    let clickTimer: number | null = null;
    const aborter = new AbortController();
    const element = containerRef.current;
    if (!element) return;

    const attachRefinement = async (
      controller: ReturnType<typeof createSkyViewController>,
      slot: LayerSlot,
      pointerPath: string,
      storagePrefix: string,
      publish: (pointer: IvoaHipsPointer) => void,
    ) => {
      try {
        const layer = await fetchPublishedSkyLayer(pointerPath, storagePrefix, aborter.signal);
        if (!layer || cancelled) return;
        publish(layer.pointer);
        controller.addRefinement(slot, { url: layer.hipsUrl, label: describeLayer(slot).label });
      } catch (reason) {
        if (!cancelled) console.warn("[global-mosaic] refinement unavailable", slot, reason);
      }
    };

    const initialize = async () => {
      setLoading(true);
      setOverlayConnection(null);
      setError(null);
      setBackgroundWarning(null);
      setHipsPointer(null);
      setDeepHipsPointer(null);
      setMirrorHost(null);
      setLayerSnapshot(NO_LAYERS);
      setSkyMapVisible(false);
      setDeepImagesVisible(true);

      const [api, mirror] = await Promise.all([
        loadAladinLite(),
        mayShow("dss2") ? resolveHealthyDss2Mirror(aborter.signal) : null,
      ]);
      const dss2Url = mirror?.verified ? mirror.url : null;
      const gaiaHealthy = dss2Url === null && (await gaiaMapIsHealthy(aborter.signal));
      if (cancelled) return;
      const sharpSky = dss2Url ? createSharpSky(dss2Url, haloFile()) : null;
      sharpSkyRef.current = sharpSky;
      setSharpened(sharpSky !== null);
      const deep = deepSources();
      const seamlessSky = createSeamlessSky(deep);
      seamlessSkyRef.current = seamlessSky;
      // Aladin starts on a server that has just answered: a stalled survey
      // would block its whole image queue. Our own server is the last resort.
      const startOn = (
        slot: LayerSlot,
        url: string,
      ): { slot: LayerSlot; source: SurveySource } => ({
        slot,
        source: { url, label: describeLayer(slot).label },
      });
      const initial = dss2Url
        ? startOn("dss2", sharpSky?.backgroundUrl ?? dss2Url)
        : gaiaHealthy
          ? startOn("gaia", GAIA_HIPS_URL)
          : startOn("sky-map", new URL(GLOBAL_MOSAIC_HIPS_URL, window.location.origin).href);
      if (dss2Url) setMirrorHost(new URL(dss2Url).hostname);
      else if (!gaiaHealthy) {
        setBackgroundWarning(
          "Aucun serveur du fond du ciel ne répond. Les autres relevés restent utilisables en zoomant.",
        );
      }

      element.replaceChildren();
      const aladin = api.aladin(element, {
        survey: initial.source.url,
        fov: ALL_SKY_FOV_DEG,
        projection: "AIT",
        cooFrame: "ICRS",
        backgroundColor: "rgb(2, 6, 23)",
        showReticle: true,
        showCooGridControl: false,
        showCooGrid: false,
        showSimbadPointerControl: false,
        showLayersControl: false,
        showContextMenu: true,
        showFullscreenControl: true,
      });
      aladin.gotoRaDec(ALL_SKY_RA_DEG, ALL_SKY_DEC_DEG);
      aladinRef.current = aladin;
      const pictureCredits = createPictureCredits(setPicturesOnScreen);
      pictureCreditsRef.current = pictureCredits;
      const controller = createSkyViewController(api, aladin, {
        // A browser that cannot blend them shows the surveys as published, and
        // cannot assemble the pictures.
        surveys: new Map(
          seamlessSky
            ? [["deep", { url: seamlessSky.url, label: describeLayer("deep").label }]]
            : [...deep].flatMap(([slot, { url, label }]): [LayerSlot, SurveySource][] =>
                url && !isPatchSlot(slot) ? [[slot, { url, label }]] : [],
              ),
        ),
        initial,
        loadDeepSky,
        onChange: setLayerSnapshot,
        onView: (view) => pictureCredits.update(view),
        onStackChange: () => restoreImageOrderRef.current(),
      });
      controllerRef.current = controller;
      if (sharpSky) {
        controller.addSurvey("dss2-sharp", {
          url: sharpSky.detailUrl,
          label: describeLayer("dss2-sharp").label,
        });
      }
      setOverlayConnection({ api, aladin });
      // Precise click identification is independent of the all-sky catalogues.
      const identifier = createStellarIdentifier(aladin);
      stellarIdentifierRef.current = identifier;
      identifier.setEnabled(stellarEnabledRef.current);

      aladin.on("positionChanged", ({ ra, dec }) => {
        refreshOverlaysRef.current();
        readout.set({ ra, dec });
        controller.requestUpdate();
      });
      aladin.on("zoomChanged", (fov) => {
        refreshOverlaysRef.current();
        if (Number.isFinite(fov)) readout.set({ fovDeg: fov });
        controller.requestUpdate();
      });
      // Clicks on a catalog marker use Aladin's built-in popup. Clicking a
      // photographed star between markers queries the nearest Gaia source.
      let lastObjectClick = 0;
      aladin.on("objectClicked", (object) => {
        if (object) {
          lastObjectClick = Date.now();
          identifier.cancel();
        }
      });
      aladin.on("click", (click) => {
        const selected = selectionFromClick(click, aladin.getFov()[0]);
        if (!selected) return;
        onSelectionChangeRef.current(selected);
        const { ra, dec } = click;
        if (clickTimer !== null) window.clearTimeout(clickTimer);
        clickTimer = window.setTimeout(() => {
          clickTimer = null;
          if (!cancelled && Date.now() - lastObjectClick > 300) {
            identifier.identify(ra, dec);
          }
        }, 160);
      });

      void attachRefinement(
        controller,
        "sky-map-standard",
        IVOA_HIPS_POINTER_PATH,
        IVOA_HIPS_STORAGE_PREFIX,
        setHipsPointer,
      );
      void attachRefinement(
        controller,
        "sky-map-deep",
        IVOA_HIPS_DEEP_POINTER_PATH,
        IVOA_HIPS_DEEP_STORAGE_PREFIX,
        setDeepHipsPointer,
      );
    };

    initialize()
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      aborter.abort();
      if (clickTimer !== null) window.clearTimeout(clickTimer);
      controllerRef.current?.dispose();
      controllerRef.current = null;
      pictureCreditsRef.current?.dispose();
      pictureCreditsRef.current = null;
      stellarIdentifierRef.current?.dispose();
      stellarIdentifierRef.current = null;
      const sharpSky = sharpSkyRef.current;
      sharpSkyRef.current = null;
      const aladin = aladinRef.current;
      aladinRef.current = null;
      // The last one to intercept the requests must be the first to stop.
      seamlessSkyRef.current?.dispose();
      seamlessSkyRef.current = null;
      sharpSky?.dispose();
      if (!aladin) return;
      aladin.off("objectClicked");
      aladin.off("click");
      aladin.off("positionChanged");
      aladin.off("zoomChanged");
      releaseAladin(aladin, element);
    };
  }, [retryCount, readout]);

  const showAllSky = () => {
    const aladin = aladinRef.current;
    if (!aladin) return;
    aladin.setProjection("AIT");
    aladin.gotoRaDec(ALL_SKY_RA_DEG, ALL_SKY_DEC_DEG);
    aladin.setFoV(ALL_SKY_FOV_DEG);
    setProjection("AIT");
  };

  const changeProjection = (nextProjection: Projection) => {
    setProjection(nextProjection);
    const aladin = aladinRef.current;
    if (!aladin) return;
    aladin.setProjection(nextProjection);
    if (nextProjection === "SIN" && readout.get().fovDeg > 160) aladin.setFoV(LOCAL_FOV_DEG);
  };

  const toggleSharpening = (enabled: boolean) => {
    if (!sharpSkyRef.current) return;
    setSharpened(enabled);
    controllerRef.current?.setSharpeningVisible(enabled);
  };

  const toggleDeepImages = (visible: boolean) => {
    setDeepImagesVisible(visible);
    controllerRef.current?.setDeepImagesVisible(visible);
  };

  const toggleSkyMap = useCallback(() => {
    const visible = !skyMapVisible;
    setSkyMapVisible(visible);
    controllerRef.current?.setSkyMapVisible(visible);
  }, [skyMapVisible]);

  const showDeepImage = async () => {
    try {
      const { targets } = await loadDeepSky();
      const target = targets[Math.floor(Math.random() * targets.length)];
      const aladin = aladinRef.current;
      if (!aladin || !target) return;
      aladin.gotoRaDec(target[0], target[1]);
      // The widest view at which deep images are fully visible on this screen.
      aladin.setFoV((DEEP_FADE.to * 0.95 * aladin.getSize()[0]) / 3_600);
    } catch (reason) {
      console.warn("[global-mosaic] deep images unavailable", reason);
    }
  };

  const toggleZones = (next: Zones) => setZones((current) => (current === next ? null : next));

  // Top to bottom, as a reader would list what covers what.
  const visibleLayers = LAYER_ORDER.filter((slot) => layerSnapshot.layers.has(slot)).reverse();
  const credits = creditsOf(visibleLayers);
  const failedLayers = LAYER_ORDER.filter(
    (slot) => layerSnapshot.unavailable.has(slot) || layerSnapshot.missingFootprints.has(slot),
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="overflow-hidden border-cyan-500/20 bg-slate-950">
        <CardHeader className="border-b border-white/10 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="mr-auto text-sm text-white">
              Sky Map — mosaïque fédérée haute définition
            </CardTitle>
            {deepHipsPointer && (
              <Badge variant="outline" className="border-fuchsia-400/30 text-fuchsia-200">
                Deep N{deepHipsPointer.hips_order}
              </Badge>
            )}
            <Badge variant="secondary">Aladin Lite {ALADIN_LITE_VERSION}</Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                layersPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                layersPanelRef.current?.focus({ preventScroll: true });
              }}
              aria-label="Accéder aux couches et catalogues du ciel"
            >
              <Layers className="mr-1 size-4" aria-hidden="true" />
              Couches & catalogues
            </Button>
            {loading && (
              <span className="text-[11px] text-cyan-300" role="status" aria-live="polite">
                Chargement des couches célestes…
              </span>
            )}
            <Button size="sm" disabled={!overlayConnection} onClick={() => void showDeepImage()}>
              <Sparkles className="mr-1 size-4" aria-hidden="true" />
              Voir une image ultra-détaillée
            </Button>
            <Button
              size="sm"
              variant={zones === "deep" ? "default" : "secondary"}
              disabled={!overlayConnection}
              aria-pressed={zones === "deep"}
              onClick={() => toggleZones("deep")}
            >
              Zones ultra-détaillées
            </Button>
            <Button
              size="sm"
              variant={zones === "uncovered" ? "destructive" : "secondary"}
              disabled={!overlayConnection}
              aria-pressed={zones === "uncovered"}
              onClick={() => toggleZones("uncovered")}
            >
              Zones à observer
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!overlayConnection}
              onClick={toggleSkyMap}
            >
              {skyMapVisible ? "Masquer la mosaïque Sky Map" : "Afficher la mosaïque Sky Map"}
            </Button>
            <Button size="sm" variant="secondary" onClick={showAllSky}>
              Vue tout ciel
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <label htmlFor="sky-map-projection">Projection</label>
            <select
              id="sky-map-projection"
              value={projection}
              onChange={(event) => changeProjection(event.target.value as Projection)}
              className="h-8 rounded-md border border-white/15 bg-slate-900 px-2 text-xs text-white outline-none focus:border-cyan-400"
            >
              <option value="AIT">Aitoff — tout ciel</option>
              <option value="SIN">SIN — exploration locale</option>
            </select>
            <ViewReadout store={readout} />
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="relative">
            <div
              ref={containerRef}
              className="h-[72vh] min-h-[360px] w-full bg-slate-950 sm:min-h-[520px]"
              aria-label="Mosaïque céleste fédérée haute définition Sky Map"
            />
            {selection && (
              <SelectedCellCard selection={selection} onClose={() => onSelectionChange(null)} />
            )}
            {(loading || error) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/95 px-6 text-center">
                <p className="text-sm font-medium text-white" role={error ? "alert" : "status"}>
                  {error ? "Impossible d'afficher le ciel" : "Connexion à l'atlas céleste…"}
                </p>
                <p className="max-w-xl text-xs leading-relaxed text-slate-300">
                  {error ??
                    "Chargement du moteur Aladin Lite. Des sources de secours sont essayées si un serveur ne répond pas."}
                </p>
                {error && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRetryCount((count) => count + 1)}
                  >
                    Réessayer le chargement
                  </Button>
                )}
              </div>
            )}
          </div>
          {credits.length > 0 && (
            <p className="border-t border-white/10 px-3 py-2 text-[11px] text-slate-300">
              Images :{" "}
              {credits.map(({ credit, creditUrl, licence }, position) => (
                <span key={credit}>
                  {position > 0 && " · "}
                  <a className="underline" href={creditUrl} target="_blank" rel="noreferrer">
                    {credit}
                  </a>{" "}
                  <span className="text-slate-400">({licence})</span>
                </span>
              ))}
            </p>
          )}
          {picturesOnScreen.length > 0 && (
            <div className="border-t border-white/10 px-3 py-2 text-[11px] text-slate-300">
              <p>Photos à l'écran, de la plus étendue à la plus petite (CC BY 4.0) :</p>
              <ul className="mt-1 space-y-0.5">
                {picturesOnScreen.map(({ key, title, credit, url }) => (
                  <li key={key}>
                    <a className="underline" href={url} target="_blank" rel="noreferrer">
                      {title}
                    </a>{" "}
                    <span className="text-slate-400">{credit}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {backgroundWarning && (
            <p
              className="border-t border-amber-400/20 bg-amber-950/20 p-3 text-xs text-amber-100"
              role="status"
            >
              {backgroundWarning}
            </p>
          )}
          {error && (
            <p
              className="border-t border-red-400/20 bg-red-950/30 p-3 text-xs text-red-200"
              role="alert"
            >
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
        <div
          ref={layersPanelRef}
          tabIndex={-1}
          className="scroll-mt-20 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          <SkyOverlayPanel overlays={overlays} />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Cliquer sur la carte</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Sous 60° de champ, un clic choisit la zone située dessous : son pionnier, ou les XP
              qu'elle rapporte encore. Plus vous zoomez, plus la zone est fine.
            </p>
            <p>
              Cliquez sur un repère pour consulter son catalogue et ses coordonnées. Les étoiles
              brillantes et les objets du ciel profond restent accessibles sans service distant.
            </p>
            <p>
              Gaia densifie les repères au zoom. Sous 8° de champ, un clic entre les repères peut
              aussi rechercher l'étoile Gaia la plus proche dans la photographie.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Lecture de la carte</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-start gap-3">
              <span
                className="mt-0.5 size-4 shrink-0 rounded-sm border border-cyan-300/60 bg-gradient-to-br from-cyan-100 via-cyan-500 to-slate-950"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium">Au zoom maximal · images ultra-détaillées</p>
                <p className="text-xs text-muted-foreground">
                  Webb, Hubble et les grands télescopes au sol prennent le relais là où ils ont
                  photographié le ciel, avec des étoiles bien plus fines que le fond.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span
                className="mt-0.5 size-4 shrink-0 rounded-sm border border-blue-300/50 bg-gradient-to-br from-blue-100 via-indigo-500 to-slate-950"
                aria-hidden="true"
              />
              <div>
                {mayShow("dss2") ? (
                  <>
                    <p className="font-medium">Partout · fond DSS2 affiné</p>
                    <p className="text-xs text-muted-foreground">
                      Les nébuleuses et leurs couleurs viennent de DSS2. Les étoiles y sont
                      remplacées par celles de Pan-STARRS au nord, de DESI et DECaPS au sud, deux à
                      trois fois plus fines.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-medium">Partout · carte des étoiles Gaia</p>
                    <p className="text-xs text-muted-foreground">
                      Près de deux milliards d'étoiles mesurées par le satellite Gaia, dessinées
                      avec leur couleur et leur éclat réels. Les nébuleuses n'y figurent pas.
                    </p>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span
                className="mt-0.5 size-4 shrink-0 rounded-sm border border-red-300/60 bg-red-700/50"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium">Voile rouge · zones à observer</p>
                <p className="text-xs text-muted-foreground">
                  Le ciel que les contributions Sky Map n'ont pas encore couvert.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Couches affichées</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <ul className="space-y-2">
              {visibleLayers.map((slot) => {
                const layer = describeLayer(slot);
                return (
                  <li key={slot} className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{layer.label}</p>
                      <p className="truncate text-muted-foreground">
                        {slot === "dss2" && mirrorHost ? `Miroir : ${mirrorHost}` : layer.provider}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0">
                      {layerSnapshot.layers.get(slot) === "loading"
                        ? "chargement"
                        : layer.maxOrder !== undefined
                          ? `N${layer.maxOrder}`
                          : "actif"}
                    </Badge>
                  </li>
                );
              })}
            </ul>
            <p className="text-muted-foreground">
              Du dessus vers le dessous. Une couche hors du champ est retirée de la mémoire.
            </p>
            {(
              [
                ...(mayShow("dss2-sharp")
                  ? [["Affiner le fond DSS2", sharpened, toggleSharpening] as const]
                  : []),
                ["Images ultra-détaillées", deepImagesVisible, toggleDeepImages],
              ] as const
            ).map(([label, checked, toggle]) => (
              <label key={label} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-cyan-400"
                  checked={checked}
                  disabled={!overlayConnection}
                  onChange={(event) => toggle(event.target.checked)}
                />
                {label}
              </label>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">État Sky Map</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Masters actifs</p>
              <p className="text-2xl font-semibold">{masters.length}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Sources standard</p>
              <p className="text-2xl font-semibold">{hipsPointer?.source_count ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Ordre standard</p>
              <p className="font-semibold">{hipsPointer ? `N${hipsPointer.hips_order}` : "—"}</p>
              {hipsPointer && (
                <p className="text-[11px] text-muted-foreground">
                  ≈ {hipsPixelScaleArcsec(hipsPointer.hips_order).toFixed(3)}″/px
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Ordre Deep</p>
              <p className="font-semibold">
                {deepHipsPointer ? `N${deepHipsPointer.hips_order}` : "en attente de sources"}
              </p>
              {deepHipsPointer && (
                <p className="text-[11px] text-muted-foreground">
                  ≈ {hipsPixelScaleArcsec(deepHipsPointer.hips_order).toFixed(3)}″/px
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Zoom progressif</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Le fond DSS2 reste le même à tous les zooms. Sa netteté est calculée dans votre
              navigateur, sans changer ses couleurs. Quand il n'a plus de détail à montrer, une
              image plus fine apparaît si elle existe. Leur position a été vérifiée sur les étoiles
              ; les images mal placées sont écartées.
            </p>
            <p>
              Sky Map publie séparément une pyramide Deep N10–N14, calculée uniquement avec les
              sources dont la résolution astrométrique native justifie ce niveau de détail.
            </p>
            <p>
              Les données de bandes incompatibles restent des produits séparés ; leur combinaison
              visuelle n'altère jamais les FITS scientifiques sources.
            </p>
            {failedLayers.length > 0 && (
              <div
                className="space-y-2 rounded-md border border-amber-400/20 bg-amber-950/20 p-3"
                role="status"
              >
                <p className="text-amber-100">
                  Sans réponse pour le moment :{" "}
                  {failedLayers.map((slot) => describeLayer(slot).label).join(", ")}. Les autres
                  couches restent affichées.
                </p>
                <Button size="sm" variant="outline" onClick={() => controllerRef.current?.retry()}>
                  Réessayer
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
