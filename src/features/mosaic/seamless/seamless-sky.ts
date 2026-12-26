import { DEEP_SLOTS, isPatchSlot, type DeepSlot } from "../domain/layer-plan";
import { hipsMirrors } from "../lib/hips-moc";
import {
  canComputeTiles,
  interceptFetch,
  parseTile,
  surveyProperties,
  WorkerPool,
} from "../lib/local-survey";
import { beginLocalTile } from "../lib/tile-activity";
import { Recent } from "../sharpen/recent";
import { tilePath } from "../sharpen/tile-grid";
import type { PublishedTile, SeamlessReply, SeamlessRequest } from "./seamless.worker";

/**
 * The deep images without any visible edge, laid over each other in the browser
 * with the small files of scripts/deep-sky/seamless_catalog.py:
 *   - the pictures of the space agencies and observatories, read from their own
 *     servers and drawn at their exact place;
 *   - the large surveys, whose published tiles are only corrected;
 *   - under some pictures, a survey that replaces a burnt DSS2.
 */
const ROOT_PATH = "/api/mosaic/deep";
/** Coarser tiles would only be seen before the images begin to appear. */
const FIRST_ORDER = 9;
const MAX_WORKERS = 3;
/** Finished tiles, about 100 KB each. */
const KEPT_TILES = 120;

/** Order of the cells into which the correction files are divided. */
const FILE_ORDER = 2;

const FILES = import.meta.glob<string>("../data/blend/*.bin", {
  query: "?url",
  import: "default",
  eager: true,
});

/** Where Pan-STARRS replaces a burnt DSS2 around some images. */
export function haloFile(): string | null {
  return fileUrl("halos");
}

function fileUrl(name: string): string | null {
  const address = FILES[`../data/blend/${name}.bin`];
  return address ? new URL(address, window.location.href).href : null;
}

/** Corrections, and credits of the pictures, around a position, or null. */
export function blendFile(
  kind: "surveys" | "pictures",
  order: number,
  index: number,
): string | null {
  return fileUrl(`${kind}-${Math.floor(index / 4 ** (order - FILE_ORDER))}`);
}

/**
 * Published tiles of the pictures. The server of NOIRLab does not let other
 * sites read its images: ours forwards them.
 */
function photoRoots(): Record<string, string> {
  return {
    esahubble: "https://cdn.esahubble.org/archives/images/zoomable",
    esawebb: "https://cdn.esawebb.org/archives/images/zoomable",
    eso: "https://cdn.eso.org/images/zoomable",
    noirlab: `${window.location.origin}/api/mosaic/photo/noirlab`,
  };
}

export interface DeepSource {
  /** Published survey, or null for the pictures. */
  url: string | null;
  label: string;
  maxOrder: number;
  /** Format of the tiles of a survey, PNG if absent. */
  extension?: "jpg" | "png";
  credit: string;
}

export interface SeamlessSky {
  url: string;
  dispose(): void;
}

/** Null when the browser cannot compute tiles. */
export function createSeamlessSky(
  sources: ReadonlyMap<DeepSlot, DeepSource>,
  createWorker: () => Worker = () =>
    new Worker(new URL("./seamless.worker.ts", import.meta.url), { type: "module" }),
): SeamlessSky | null {
  if (!canComputeTiles() || typeof DecompressionStream !== "function") return null;
  const rootUrl = `${window.location.origin}${ROOT_PATH}`;
  // Many visitors never zoom in enough: start nothing before the first tile.
  let pool: WorkerPool<SeamlessRequest, Extract<SeamlessReply, { tile: Blob | null }>> | null =
    null;

  const slots = DEEP_SLOTS.filter((slot) => sources.has(slot));
  const finest = Math.max(...slots.map((slot) => sources.get(slot)!.maxOrder));
  /** The published tile of each survey, or the one that contains the wanted one. */
  const published = (order: number, index: number): PublishedTile[] =>
    slots.flatMap((slot) => {
      const { url, maxOrder, extension = "png" } = sources.get(slot)!;
      if (url === null) return [];
      const depth = Math.max(0, order - maxOrder);
      const path = tilePath(order - depth, Math.floor(index / 4 ** depth), extension);
      const addresses = hipsMirrors(url).map((mirror) => `${mirror}/${path}`);
      return { slot, depth, patch: isPatchSlot(slot), sources: addresses };
    });

  const tiles = new Recent<string, Blob | null>(KEPT_TILES);
  const compute = (order: number, index: number) => {
    const key = `${order}/${index}`;
    return tiles.get(key, async () => {
      const files = (["surveys", "pictures"] as const).flatMap(
        (kind) => blendFile(kind, order, index) ?? [],
      );
      if (files.length === 0) return null;
      pool ??= new WorkerPool(MAX_WORKERS, createWorker);
      const { tile, complete } = await pool.request(index, (id) => ({
        id,
        slots,
        files,
        order,
        index,
        surveys: published(order, index),
        photos: photoRoots(),
      }));
      // Shown as it is, but the missing image is asked again next time.
      if (!complete) tiles.forget(key);
      return tile;
    });
  };

  const release = interceptFetch(rootUrl, async (path, url) => {
    const nothing = () => new Response(null, { status: 404 });
    if (path === "properties") {
      return surveyProperties({
        id: "deep",
        title: "Images ultra-détaillées",
        copyright: slots.map((slot) => sources.get(slot)!.credit).join(" ; "),
        orders: [FIRST_ORDER, finest],
        format: "webp",
      });
    }
    const tile = parseTile(path);
    if (!tile || tile.order < FIRST_ORDER || tile.order > finest) return nothing();
    const finished = beginLocalTile(url);
    let visible = false;
    try {
      const blob = await compute(tile.order, tile.index);
      visible = blob !== null;
      return blob ? new Response(blob, { headers: { "Content-Type": blob.type } }) : nothing();
    } catch (error) {
      console.warn("[seamless-sky] tile unavailable", url, error);
      return nothing();
    } finally {
      finished(visible);
    }
  });

  return {
    url: rootUrl,
    dispose() {
      release();
      pool?.dispose();
    },
  };
}
