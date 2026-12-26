import { Recent } from "./recent";
import type { SharpenReply, SharpenRequest, TileRing } from "./sharpen.worker";
import { gridIndex, gridPosition, tilePath } from "./tile-grid";

/**
 * A HiPS survey that only exists in the visitor's browser: DSS2 as published
 * down to order 8, moved to its exact place at order 9, then two finer orders
 * computed on demand.
 *
 * Aladin loads every tile with window.fetch. Requests to the address below are
 * answered here and never reach the network; the route of the same name sends
 * the few others to the published DSS2. Nothing is stored or copied on a
 * server, which the DSS2 licence would not allow.
 */
const SHARP_SKY_PATH = "/api/mosaic/dss2-sharp";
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

const PROPERTIES = [
  "creator_did = ivo://sky-map/P/DSS2-sharp",
  "obs_title = DSS2 affiné par Sky Map",
  "obs_copyright = Digitized Sky Survey - STScI/NASA, Colored & Healpixed by CDS ; Pan-STARRS1 Science Consortium",
  "hips_version = 1.4",
  "hips_frame = equatorial",
  `hips_order = ${SHARP_SKY_ORDER}`,
  "hips_order_min = 0",
  "hips_tile_width = 512",
  "hips_tile_format = jpeg",
  "hips_status = private master unclonable",
  "dataproduct_type = image",
  "dataproduct_subtype = color",
  "obs_regime = Optical",
  "",
].join("\n");

export interface SharpSky {
  url: string;
  dispose(): void;
}

export function parseTile(path: string): { order: number; index: number } | null {
  const match = /^Norder(\d{1,2})\/Dir\d+\/Npix(\d+)\.jpg$/.exec(path);
  return match ? { order: Number(match[1]), index: Number(match[2]) } : null;
}

export function sharpSkySupported(): boolean {
  return (
    typeof Worker === "function" &&
    typeof OffscreenCanvas === "function" &&
    typeof createImageBitmap === "function" &&
    new OffscreenCanvas(1, 1).getContext("2d") !== null
  );
}

function defaultWorker(): Worker {
  return new Worker(new URL("./sharpen.worker.ts", import.meta.url), { type: "module" });
}

/** Null when the browser cannot compute tiles: the caller then uses DSS2 as is. */
export function createSharpSky(
  dss2Url: string,
  createWorker: () => Worker = defaultWorker,
): SharpSky | null {
  if (!sharpSkySupported()) return null;
  const root = `${window.location.origin}${SHARP_SKY_PATH}`;
  const networkFetch = window.fetch;
  const waiting = new Map<number, (reply: SharpenReply) => void>();
  let nextId = 0;
  const failAll = (error: string) => {
    for (const [id, answer] of [...waiting]) answer({ id, error });
  };
  const workers = Array.from(
    { length: Math.min(MAX_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) },
    () => {
      const worker = createWorker();
      worker.onmessage = ({ data }: MessageEvent<SharpenReply>) => waiting.get(data.id)?.(data);
      worker.onerror = () => failAll("Calcul interrompu");
      return worker;
    },
  );
  // All the work on one plate goes to one worker, which prepares it only once.
  const send = (plate: number, request: SharpenRequest) =>
    workers[plate % workers.length]!.postMessage(request);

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

  const request = (worker: number, build: (id: number) => SharpenRequest) =>
    new Promise<Blob>((resolve, reject) => {
      const id = (nextId += 1);
      waiting.set(id, (reply) => {
        waiting.delete(id);
        if ("tile" in reply) resolve(reply.tile);
        else reject(new Error(reply.error));
      });
      send(worker, build(id));
    });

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
      ]);
      const { x, y } = gridPosition(order, index);
      sendPlate(plate, rings);
      const position = { levels, row: x % parts, column: y % parts };
      return request(plate, (id) => ({ kind: "tile", id, plate, position, ...source })).catch(
        (error: unknown) => {
          // Its plate may be the culprit: send it again next time.
          sentPlates.delete(plate);
          throw error;
        },
      );
    });

  const answer = async (path: string, init?: RequestInit): Promise<Response> => {
    if (path === "properties") {
      return new Response(PROPERTIES, { headers: { "Content-Type": "text/plain" } });
    }
    const tile = parseTile(path);
    if (!tile || tile.order < PUBLISHED_ORDER) {
      return networkFetch.call(window, `${dss2Url}/${path}`, init);
    }
    try {
      const blob = await compute(tile.order, tile.index);
      return new Response(blob, { headers: { "Content-Type": "image/jpeg" } });
    } catch (error) {
      console.warn("[sharp-sky] tile unavailable", path, error);
      // Aladin keeps showing the DSS2 tile above.
      return new Response(null, { status: 404 });
    }
  };
  const localFetch: typeof window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.startsWith(`${root}/`)
      ? answer(url.slice(root.length + 1).split("?")[0]!)
      : networkFetch.call(window, input, init);
  };
  window.fetch = localFetch;

  return {
    url: root,
    dispose() {
      // Another script may have wrapped fetch since: then leave its chain alone.
      if (window.fetch === localFetch) window.fetch = networkFetch;
      for (const worker of workers) worker.terminate();
      failAll("Carte fermée");
    },
  };
}
