import type { DeepSlot } from "../domain/layer-plan";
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
import type { SeamlessReply, SeamlessRequest } from "./seamless.worker";

/**
 * The deep images without any visible edge. Their published tiles are corrected
 * in the browser with the small files of scripts/deep-sky/seamless_catalog.py:
 * same colours and brightness on both sides of every outline, and a gradual
 * transparency towards the background.
 */
const ROOT_PATH = "/api/mosaic/deep";
/** Coarser tiles would only be seen before the images begin to appear. */
const FIRST_ORDER = 9;
/** Order of the cells into which the correction files are divided. */
const FILE_ORDER = 1;
const MAX_WORKERS = 2;
/** Finished tiles, about 100 KB each. */
const KEPT_TILES = 120;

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

export interface DeepSource {
  url: string;
  label: string;
  maxOrder: number;
  credit: string;
}

export interface SeamlessSky {
  urls: ReadonlyMap<DeepSlot, string>;
  dispose(): void;
}

/** Null when the browser cannot compute tiles: the images are then shown as published. */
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

  const tiles = new Recent<string, Blob | null>(KEPT_TILES);
  const compute = (slot: DeepSlot, source: DeepSource, order: number, index: number) =>
    tiles.get(`${slot}/${order}/${index}`, async () => {
      const kind = slot.startsWith("euclid") ? "surveys" : "pictures";
      const file = fileUrl(`${kind}-${Math.floor(index / 4 ** (order - FILE_ORDER))}`);
      if (!file) return null;
      pool ??= new WorkerPool(MAX_WORKERS, createWorker);
      const { tile } = await pool.request(index, (id) => ({
        id,
        slot,
        file,
        sources: hipsMirrors(source.url).map((url) => `${url}/${tilePath(order, index, "png")}`),
        order,
        index,
      }));
      return tile;
    });

  const release = interceptFetch(rootUrl, async (path, url) => {
    const [name = "", ...rest] = path.split("/");
    const slot = name as DeepSlot;
    const source = sources.get(slot);
    const nothing = () => new Response(null, { status: 404 });
    if (!source) return nothing();
    const file = rest.join("/");
    if (file === "properties") {
      return surveyProperties({
        id: `deep-${slot}`,
        title: source.label,
        copyright: source.credit,
        orders: [FIRST_ORDER, source.maxOrder],
        format: "webp",
      });
    }
    const tile = parseTile(file);
    if (!tile || tile.order < FIRST_ORDER || tile.order > source.maxOrder) return nothing();
    const finished = beginLocalTile(url);
    try {
      const blob = await compute(slot, source, tile.order, tile.index);
      return blob ? new Response(blob, { headers: { "Content-Type": blob.type } }) : nothing();
    } catch (error) {
      console.warn("[seamless-sky] tile unavailable", url, error);
      return nothing();
    } finally {
      finished();
    }
  });

  return {
    urls: new Map([...sources.keys()].map((slot) => [slot, `${rootUrl}/${slot}`])),
    dispose() {
      release();
      pool?.dispose();
    },
  };
}
