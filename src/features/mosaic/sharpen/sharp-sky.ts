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
const PAN_STARRS_URL = "https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-i-r-g";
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
  "Digitized Sky Survey - STScI/NASA, Colored & Healpixed by CDS ; Pan-STARRS1 Science Consortium";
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

  // Without Pan-STARRS, DSS2 alone is shown: do not wait for it every time.
  let failures = 0;
  let pausedUntil = 0;
  const downloads = new Recent<string, Blob | null>(KEPT_DOWNLOADS);
  /** A published tile, or null where the survey has none. */
  const download = (survey: string, order: number, index: number) => {
    const url = `${survey}/${tilePath(order, index, "jpg")}`;
    return downloads.get(url, async () => {
      const optional = survey === PAN_STARRS_URL;
      if (optional && Date.now() < pausedUntil) throw new Error("Pan-STARRS en pause");
      try {
        const response = await networkFetch.call(window, url, {
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        });
        const missing = response.status === 404 || response.status === 403;
        if (!missing && !response.ok) throw new Error(`Tuile indisponible (${response.status})`);
        const tile = missing ? null : await response.blob();
        if (optional) failures = 0;
        return tile;
      } catch (error) {
        if (optional && (failures += 1) >= FAILURES_BEFORE_PAUSE) {
          failures = 0;
          pausedUntil = Date.now() + PAUSE_MS;
        }
        throw error;
      }
    });
  };

  const downloadRing = async (survey: string, index: number): Promise<TileRing | null> => {
    const centre = await download(survey, PUBLISHED_ORDER, index);
    if (!centre) return null;
    const { face, x, y } = gridPosition(PUBLISHED_ORDER, index);
    return Promise.all(
      [-1, 0, 1].flatMap((dx) =>
        [-1, 0, 1].map((dy) => {
          if (dx === 0 && dy === 0) return centre;
          const neighbour = gridIndex(PUBLISHED_ORDER, { face, x: x + dx, y: y + dy });
          return neighbour === null
            ? null
            : download(survey, PUBLISHED_ORDER, neighbour).catch(() => null);
        }),
      ),
    );
  };

  const downloadPlate = async (plate: number) => {
    const [dss2, panStarrs] = await Promise.all([
      downloadRing(dss2Url, plate),
      downloadRing(PAN_STARRS_URL, plate).catch(() => null),
    ]);
    if (!dss2) throw new Error("Tuile DSS2 absente");
    return { dss2, panStarrs };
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
  const downloadDetail = async (order: number, index: number) => {
    const detail = await download(PAN_STARRS_URL, order, index);
    if (detail) return { detail, quarter: null };
    const { x, y } = gridPosition(order, index);
    return {
      detail: await download(PAN_STARRS_URL, order - 1, Math.floor(index / 4)),
      quarter: { row: x % 2, column: y % 2 },
    };
  };

  const align = async (index: number): Promise<Blob> => {
    const reference = download(PAN_STARRS_URL, PUBLISHED_ORDER, index).catch(() => null);
    const dss2 = await download(dss2Url, PUBLISHED_ORDER, index);
    if (!dss2) throw new Error("Tuile DSS2 absente");
    const panStarrs = await Promise.race([
      reference,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ALIGNMENT_PATIENCE_MS)),
    ]);
    if (!panStarrs) return dss2;
    return request(index, (id) => ({ kind: "align", id, dss2, panStarrs })).catch(() => dss2);
  };

  const tiles = new Recent<string, Blob>(KEPT_TILES);
  const compute = (order: number, index: number): Promise<Blob> =>
    tiles.get(`${order}/${index}`, async () => {
      if (order === PUBLISHED_ORDER) return align(index);
      const levels = order - PUBLISHED_ORDER;
      const parts = 2 ** levels;
      const plate = Math.floor(index / 4 ** levels);
      const [source, rings] = await Promise.all([
        downloadDetail(order, index).catch(() => ({ detail: null, quarter: null })),
        downloadPlate(plate),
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
    try {
      const blob = await compute(order, index);
      return new Response(blob, { headers: { "Content-Type": blob.type } });
    } catch (error) {
      console.warn("[sharp-sky] tile unavailable", url, error);
      // Aladin keeps showing the DSS2 tile above.
      return new Response(null, { status: 404 });
    } finally {
      finished();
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
