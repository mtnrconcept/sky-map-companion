import { useCallback, useEffect, useRef, useState } from "react";
import { Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { selectionFromClick, type MapSelection } from "../domain/cell-selection";
import {
  GLOBAL_MOSAIC_HIPS_URL,
  GLOBAL_MOSAIC_MAX_ORDER,
  versionedGlobalMosaicUrl,
} from "../domain/global-hips";
import { HIPS_SURVEYS, surveyForLayer } from "../domain/hips-surveys";
import {
  hipsPixelScaleArcsec,
  IVOA_HIPS_DEEP_POINTER_PATH,
  IVOA_HIPS_DEEP_STORAGE_PREFIX,
  IVOA_HIPS_POINTER_PATH,
  IVOA_HIPS_STORAGE_PREFIX,
  parseIvoaHipsPointer,
  type IvoaHipsPointer,
} from "../domain/ivoa-hips";
import { LAYER_ORDER, type LayerSlot } from "../domain/layer-plan";
import type { SkyMoc } from "../domain/moc";
import {
  ALADIN_LITE_VERSION,
  loadAladinLite,
  releaseAladin,
  type AladinInstance,
} from "../lib/aladin-lite";
import { drawCellOutline } from "../lib/cell-outline";
import { resolveHealthyDss2Mirror } from "../lib/hips-health";
import { loadPublishedCoverage } from "../lib/hips-moc";
import {
  createSkyViewController,
  type SkyViewSnapshot,
  type SurveySource,
} from "../lib/sky-view-controller";
import { createStellarIdentifier, type StellarIdentifier } from "../lib/stellar-identification";
import { drawUncoveredVeil } from "../lib/uncovered-veil";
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
/** The map opens without waiting longer than this for its own coverage. */
const COVERAGE_STARTUP_TIMEOUT_MS = 3_000;
const SKY_MAP_LABEL = "Mosaïque Sky Map";
const NO_LAYERS: SkyViewSnapshot = {
  layers: new Map(),
  unavailable: new Set(),
  missingFootprints: new Set(),
};

type Projection = "AIT" | "SIN";

interface MasterSummary {
  object_id: string;
  source_uploads_count: number;
}

interface PublishedSkyLayer {
  pointer: IvoaHipsPointer;
  hipsUrl: string;
}

/** DSS2 is added later, once one of its mirrors has really served a tile. */
function publicSurveySources(): Map<LayerSlot, SurveySource> {
  const sources = new Map<LayerSlot, SurveySource>();
  for (const { layerSlot, serviceUrl, label } of HIPS_SURVEYS) {
    if (layerSlot && layerSlot !== "dss2") sources.set(layerSlot, { url: serviceUrl, label });
  }
  return sources;
}

function describeLayer(slot: LayerSlot): { label: string; provider: string; maxOrder?: number } {
  const survey = surveyForLayer(slot);
  if (survey) return survey;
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
  const [skyMapVisible, setSkyMapVisible] = useState(true);
  const [coverage, setCoverage] = useState<SkyMoc | null>(null);
  const [veilVisible, setVeilVisible] = useState(false);

  useEffect(() => {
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

  useEffect(() => {
    if (!overlayConnection || !coverage || !veilVisible) return;
    return drawUncoveredVeil(overlayConnection.api, overlayConnection.aladin, coverage);
  }, [overlayConnection, coverage, veilVisible]);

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
      setCoverage(null);
      setSkyMapVisible(true);

      const rootUrl = new URL(GLOBAL_MOSAIC_HIPS_URL, window.location.origin).href;
      const [api, published] = await Promise.all([
        loadAladinLite(),
        loadPublishedCoverage(rootUrl, COVERAGE_STARTUP_TIMEOUT_MS),
      ]);
      if (cancelled) return;
      const skyMapUrl = published ? versionedGlobalMosaicUrl(rootUrl, published.revision) : rootUrl;
      setCoverage(published?.moc ?? null);

      // Aladin starts on our own server: a stalled remote survey would block
      // its whole image queue. Public surveys are placed underneath afterwards.
      element.replaceChildren();
      const aladin = api.aladin(element, {
        survey: skyMapUrl,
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
      const controller = createSkyViewController(api, aladin, {
        surveys: publicSurveySources(),
        skyMap: { url: skyMapUrl, label: SKY_MAP_LABEL },
        onChange: setLayerSnapshot,
        onStackChange: () => restoreImageOrderRef.current(),
      });
      controllerRef.current = controller;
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

      void resolveHealthyDss2Mirror(aborter.signal).then((mirror) => {
        if (cancelled) return;
        if (!mirror.verified) {
          setBackgroundWarning(
            "Aucun serveur du fond DSS2 ne répond. La mosaïque Sky Map et les relevés profonds restent utilisables.",
          );
          return;
        }
        setMirrorHost(new URL(mirror.url).hostname);
        controller.addSurvey("dss2", { url: mirror.url, label: describeLayer("dss2").label });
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
      stellarIdentifierRef.current?.dispose();
      stellarIdentifierRef.current = null;
      const aladin = aladinRef.current;
      aladinRef.current = null;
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

  const toggleSkyMap = useCallback(() => {
    const visible = !skyMapVisible;
    setSkyMapVisible(visible);
    controllerRef.current?.setSkyMapVisible(visible);
  }, [skyMapVisible]);

  // Top to bottom, as a reader would list what covers what.
  const visibleLayers = LAYER_ORDER.filter((slot) => layerSnapshot.layers.has(slot)).reverse();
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
            <Button
              size="sm"
              variant="secondary"
              disabled={!overlayConnection}
              onClick={toggleSkyMap}
            >
              {skyMapVisible ? "Masquer la mosaïque Sky Map" : "Afficher la mosaïque Sky Map"}
            </Button>
            <Button
              size="sm"
              variant={veilVisible ? "destructive" : "secondary"}
              disabled={!overlayConnection || !coverage}
              aria-pressed={veilVisible}
              onClick={() => setVeilVisible((visible) => !visible)}
            >
              Zones à observer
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

      <div className="grid content-start gap-4">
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
                <p className="font-medium">Dessus · mosaïque Sky Map</p>
                <p className="text-xs text-muted-foreground">
                  Les cellules validées par Sky Map. Elles sont transparentes partout où rien n'a
                  encore été publié.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span
                className="mt-0.5 size-4 shrink-0 rounded-sm border border-blue-300/50 bg-gradient-to-br from-blue-100 via-indigo-500 to-slate-950"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium">Dessous · relevés publics</p>
                <p className="text-xs text-muted-foreground">
                  Un même point du ciel garde les mêmes relevés à tous les zooms rapprochés : les
                  étoiles ne se déplacent pas quand la vue devient plus fine.
                </p>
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
                  Le bouton « Zones à observer » teinte le ciel que Sky Map n'a pas encore couvert.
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
              Pan-STARRS sert de fond au nord de −30°, DSS2 et DESI au sud. À fort zoom, Euclid et
              PHAT se superposent uniquement à l'intérieur de leur empreinte réelle.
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
