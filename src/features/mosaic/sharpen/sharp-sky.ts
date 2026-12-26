import {
  canComputeTiles,
  interceptFetch,
  parseTile,
  surveyProperties,
  WorkerPool,
} from "../lib/local-survey";
import { beginLocalTile } from "../lib/tile-activity";
import { Recent } from "./recent";
import type { SharpenReply, SharpenRequest, TileRing } from "./sharpen.worker";
import { starSurveysFor, type StarSurvey } from "./star-surveys";
import { gridIndex, gridPosition, tilePath } from "./tile-grid";

/**
 * Two HiPS surveys that only exist in the visitor's browser:
 *   - the background: DSS2 as published down to order 8, moved to its exact
 *     place at order 9;
 *   - the detail laid over it: two finer orders, computed on demand. Its missing
 *     tiles are transparent, so the background shows until they are ready.
 *
 * Aladin loads every tile with window.fetch. Requests to the addresses below
 * are answered here and never reach the network; the route of the same name
 * sends the few others to the published DSS2. Nothing is stored or copied on a
 * server, which the DSS2 licence would not allow.
 */
const BACKGROUND_PATH = "/api/mosaic/dss2";
const DETAIL_FOLDER = "sharp/";
const PUBLISHED_ORDER = 9;
export const SHARP_SKY_ORDER = 11;
const MAX_WORKERS = 3;
/** Finished tiles, about 100 KB each. */
const KEPT_TILES = 160;
/** Published tiles shared by neighbouring plates, about 100 KB each. */
const KEPT_DOWNLOADS = 160;
/** Prepared plates in all workers, about 10 MB each. */
const KEPT_PLATES = 12;
/** Aladin loads few tiles at once: a silent server must not hold them all. */
const DOWNLOAD_TIMEOUT_MS = 8_000;
/** A published tile is worth more on time than perfectly placed. */
const ALIGNMENT_PATIENCE_MS = 2_500;
const FAILURES_BEFORE_PAUSE = 3;
const PAUSE_MS = 60_000;

const COPYRIGHT =
  "Digitized Sky Survey - STScI/NASA, Colored & Healpixed by CDS ; Pan-STARRS1 Science Consortium ; DESI Legacy Imaging Surveys ; DECaPS";
const TITLE = "DSS2 affiné par Sky Map";

export interface SharpSky {
  backgroundUrl: string;
  detailUrl: string;
  dispose(): void;
}

function defaultWorker(): Worker {
  return new Worker(new URL("./sharpen.worker.ts", import.meta.url), { type: "module" });
}

/** Null when the browser cannot compute tiles: the caller then uses DSS2 as is. */
export function createSharpSky(
  dss2Url: string,
  haloFile: string | null = null,
  createWorker: () => Worker = defaultWorker,
): SharpSky | null {
  if (!canComputeTiles()) return null;
  const backgroundUrl = `${window.location.origin}${BACKGROUND_PATH}`;
  const detailUrl = `${backgroundUrl}/sharp`;
  const networkFetch = window.fetch;
  const pool = new WorkerPool<SharpenRequest, Extract<SharpenReply, { tile: Blob }>>(
    MAX_WORKERS,
    createWorker,
  );
  // All the work on one plate goes to one worker, which prepares it only once.
  const send = (plate: number, message: SharpenRequest) => pool.send(plate, message);
  const request = async (plate: number, build: (id: number) => SharpenRequest) =>
    (await pool.request(plate, build)).tile;

  let halosSent: Promise<void> | null = null;
  /** Read before the first detailed tile. The map is complete without them. */
  const sendHalos = () =>
    (halosSent ??= (async () => {
      if (!haloFile) return;
      try {
        const response = await networkFetch.call(window, haloFile, {
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`Halos indisponibles (${response.status})`);
        pool.broadcast({ kind: "halos", content: await response.arrayBuffer() });
      } catch (error) {
        console.warn("[sharp-sky] halos unavailable", error);
      }
    })());

  // Without a star survey, DSS2 alone is shown: do not wait for it every time.
  const troubles = new Map<string, { failures: number; pausedUntil: number }>();
  const downloads = new Recent<string, Blob | null>(KEPT_DOWNLOADS);
  /** A published tile, or null where the survey has none. */
  const fetchTile = async (url: string): Promise<Blob | null> => {
    const response = await networkFetch.call(window, url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok) throw new Error(`Tuile indisponible (${response.status})`);
    return response.blob();
  };
  const downloadDss2 = (order: number, index: number) => {
    const url = `${dss2Url}/${tilePath(order, index, "jpg")}`;
    return downloads.get(url, () => fetchTile(url));
  };
  const downloadStars = (survey: StarSurvey, order: number, index: number) => {
    const url = `${survey.url}/${tilePath(order, index, survey.extension)}`;
    return downloads.get(url, async () => {
      const trouble = troubles.get(survey.url) ?? { failures: 0, pausedUntil: 0 };
      troubles.set(survey.url, trouble);
      if (Date.now() < trouble.pausedUntil) throw new Error(`${survey.name} en pause`);
      try {
        const tile = await fetchTile(url);
        trouble.failures = 0;
        return tile;
      } catch (error) {
        trouble.failures += 1;
        if (trouble.failures >= FAILURES_BEFORE_PAUSE) {
          trouble.failures = 0;
          trouble.pausedUntil = Date.now() + PAUSE_MS;
        }
        throw error;
      }
    });
  };

  const downloadRing = async (
    download: (order: number, index: number) => Promise<Blob | null>,
    index: number,
  ): Promise<TileRing | null> => {
    const centre = await download(PUBLISHED_ORDER, index);
    if (!centre) return null;
    const { face, x, y } = gridPosition(PUBLISHED_ORDER, index);
    return Promise.all(
      [-1, 0, 1].flatMap((dx) =>
        [-1, 0, 1].map((dy) => {
          if (dx === 0 && dy === 0) return centre;
          const neighbour = gridIndex(PUBLISHED_ORDER, { face, x: x + dx, y: y + dy });
          return neighbour === null ? null : download(PUBLISHED_ORDER, neighbour).catch(() => null);
        }),
      ),
    );
  };

  /** The star survey used for a plate, null where there is none. */
  const surveyOf = async (plate: number): Promise<StarSurvey | null> => {
    for (const survey of starSurveysFor(PUBLISHED_ORDER, plate)) {
      const tile = await downloadStars(survey, PUBLISHED_ORDER, plate).catch(() => null);
      if (tile) return survey;
    }
    return null;
  };

  const downloadPlate = async (plate: number, survey: StarSurvey | null) => {
    const [dss2, stars] = await Promise.all([
      downloadRing(downloadDss2, plate),
      survey
        ? downloadRing((order, index) => downloadStars(survey, order, index), plate).catch(
            () => null,
          )
        : null,
    ]);
    if (!dss2) throw new Error("Tuile DSS2 absente");
    return { dss2, stars };
  };

  /** Plates known by the workers, least recently used first. */
  const sentPlates = new Set<number>();
  const sendPlate = (plate: number, rings: Awaited<ReturnType<typeof downloadPlate>>) => {
    if (!sentPlates.delete(plate)) send(plate, { kind: "plate", plate, ...rings });
    sentPlates.add(plate);
    if (sentPlates.size > KEPT_PLATES) {
      const oldest = sentPlates.values().next().value!;
      sentPlates.delete(oldest);
      send(oldest, { kind: "forget", plate: oldest });
    }
  };

  /** Pan-STARRS has holes at its finest order: the order above fills them. */
  const downloadDetail = async (survey: StarSurvey | null, order: number, index: number) => {
    if (!survey) return { detail: null, quarter: null };
    const detail = await downloadStars(survey, order, index);
    if (detail) return { detail, quarter: null };
    const { x, y } = gridPosition(order, index);
    return {
      detail: await downloadStars(survey, order - 1, Math.floor(index / 4)),
      quarter: { row: x % 2, column: y % 2 },
    };
  };

  const align = async (index: number): Promise<Blob> => {
    const reference = surveyOf(index)
      .then((survey) => (survey ? downloadStars(survey, PUBLISHED_ORDER, index) : null))
      .catch(() => null);
    const dss2 = await downloadDss2(PUBLISHED_ORDER, index);
    if (!dss2) throw new Error("Tuile DSS2 absente");
    const stars = await Promise.race([
      reference,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ALIGNMENT_PATIENCE_MS)),
    ]);
    if (!stars) return dss2;
    return request(index, (id) => ({ kind: "align", id, dss2, stars })).catch(() => dss2);
  };

  const tiles = new Recent<string, Blob>(KEPT_TILES);
  const compute = (order: number, index: number): Promise<Blob> =>
    tiles.get(`${order}/${index}`, async () => {
      if (order === PUBLISHED_ORDER) return align(index);
      const levels = order - PUBLISHED_ORDER;
      const parts = 2 ** levels;
      const plate = Math.floor(index / 4 ** levels);
      const survey = await surveyOf(plate);
      const [source, rings] = await Promise.all([
        downloadDetail(survey, order, index).catch(() => ({ detail: null, quarter: null })),
        downloadPlate(plate, survey),
        sendHalos(),
      ]);
      const { x, y } = gridPosition(order, index);
      sendPlate(plate, rings);
      const position = { levels, row: x % parts, column: y % parts };
      return request(plate, (id) => ({
        kind: "tile",
        id,
        plate,
        position,
        order,
        index,
        ...source,
      })).catch((error: unknown) => {
        // Its plate may be the culprit: send it again next time.
        sentPlates.delete(plate);
        throw error;
      });
    });

  const answerTile = async (url: string, order: number, index: number): Promise<Response> => {
    const finished = beginLocalTile(url);
    let visible = false;
    try {
      const blob = await compute(order, index);
      visible = true;
      return new Response(blob, { headers: { "Content-Type": blob.type } });
    } catch (error) {
      console.warn("[sharp-sky] tile unavailable", url, error);
      // Aladin keeps showing the DSS2 tile above.
      return new Response(null, { status: 404 });
    } finally {
      finished(visible);
    }
  };

  const release = interceptFetch(backgroundUrl, async (fullPath, url, init) => {
    const detailed = fullPath.startsWith(DETAIL_FOLDER);
    const path = detailed ? fullPath.slice(DETAIL_FOLDER.length) : fullPath;
    if (path === "properties") {
      return surveyProperties({
        id: detailed ? "DSS2-sharp" : "DSS2-aligned",
        title: TITLE,
        copyright: COPYRIGHT,
        orders: detailed ? [PUBLISHED_ORDER + 1, SHARP_SKY_ORDER] : [0, PUBLISHED_ORDER],
        format: detailed ? "webp" : "jpeg",
      });
    }
    const tile = parseTile(path);
    if (tile && (detailed ? tile.order > PUBLISHED_ORDER : tile.order === PUBLISHED_ORDER)) {
      return answerTile(url, tile.order, tile.index);
    }
    if (detailed) return new Response(null, { status: 404 });
    return networkFetch.call(window, `${dss2Url}/${path}`, init);
  });

  return {
    backgroundUrl,
    detailUrl,
    dispose() {
      release();
      pool.dispose();
    },
  };
}
