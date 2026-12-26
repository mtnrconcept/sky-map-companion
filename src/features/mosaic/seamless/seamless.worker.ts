import {
  alphaOver,
  emptyCanvas,
  layOver,
  strengthAt,
  toPixels,
  visibleOnly,
  widenGaps,
  type Pixels,
} from "./blend";
import { parseBlendFile, unzip, type Blend, type Picture } from "./blend-file";
import { meshInFrame, tileMesh } from "./frame";
import { gridPosition } from "../sharpen/tile-grid";
import { cleanPatch } from "./patch";
import { drawPhoto, PHOTO_TILE, photoTilePath, planPhoto, type PhotoPlan } from "./photo";

/** A tile of a survey, on several servers by preference. */
export interface PublishedTile {
  slot: string;
  sources: readonly string[];
  /** How many orders above the wanted tile: 0 is the tile itself, 1 its parent. */
  depth: number;
  /** Replaces a burnt DSS2: its stars and colours are repaired first. */
  patch: boolean;
}

export interface SeamlessRequest {
  id: number;
  /** Collections, from the bottom to the top. */
  slots: readonly string[];
  /** Addresses of the corrections for this part of the sky. */
  files: readonly string[];
  order: number;
  index: number;
  surveys: readonly PublishedTile[];
  /** Where the tiles of the pictures of each agency are. */
  photos: Readonly<Record<string, string>>;
}
interface SeamlessTile {
  /** No tile where nothing shows. */
  tile: Blob | null;
  /** False when an image could not be downloaded. */
  complete: boolean;
}
export type SeamlessReply = ({ id: number } & SeamlessTile) | { id: number; error: string };

const TILE_SIZE = 512;
const DOWNLOAD_TIMEOUT_MS = 12_000;
/** Pixel of a published tile of order 0, in arcseconds. */
const ORDER_ZERO_PIXEL = (58.6323 * 3_600) / TILE_SIZE;
/** Enlarging an image further shows nothing new: the tile above is enough. */
const LARGEST_ENLARGEMENT = 1.9;

const files = new Map<string, Promise<Blend[]>>();

function loadBlends(address: string): Promise<Blend[]> {
  let loading = files.get(address);
  if (!loading) {
    loading = fetch(address, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
      .then((response) => {
        if (!response.ok) throw new Error(`Fondu indisponible (${response.status})`);
        return response.arrayBuffer();
      })
      .then(unzip)
      .then((content) => parseBlendFile(content).blends);
    files.set(address, loading);
    // A failure must not be remembered: the next tile tries again.
    loading.catch(() => files.delete(address));
  }
  return loading;
}

async function download(sources: readonly string[]): Promise<Blob | null> {
  let failure: unknown;
  for (const source of sources) {
    try {
      const response = await fetch(source, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (response.status === 404 || response.status === 403) return null;
      if (!response.ok) throw new Error(`Tuile indisponible (${response.status})`);
      return await response.blob();
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function newContext(width: number, height: number): OffscreenCanvasRenderingContext2D {
  return new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
}

async function surveyPixels(
  { sources, depth, patch }: PublishedTile,
  order: number,
  index: number,
) {
  const published = await download(sources);
  if (!published) return null;
  const bitmap = await createImageBitmap(published, { premultiplyAlpha: "none" });
  const context = newContext(TILE_SIZE, TILE_SIZE);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data as Pixels;
  widenGaps(pixels, TILE_SIZE);
  if (patch) cleanPatch(pixels, TILE_SIZE, ORDER_ZERO_PIXEL / 2 ** (order - depth));
  if (depth === 0) return pixels;
  // Rows of a published tile follow the x axis of HEALPix, columns the y axis.
  const { x, y } = gridPosition(depth, index % 4 ** depth);
  const side = TILE_SIZE / 2 ** depth;
  context.putImageData(new ImageData(pixels, TILE_SIZE, TILE_SIZE), 0, 0);
  const enlarged = newContext(TILE_SIZE, TILE_SIZE);
  const [left, top] = [y * side, x * side];
  enlarged.drawImage(context.canvas, left, top, side, side, 0, 0, TILE_SIZE, TILE_SIZE);
  return enlarged.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data as Pixels;
}

/** The published tiles under a tile of the sky, side by side; nothing if one was withdrawn. */
async function photoPixels(
  root: string,
  picture: Picture,
  plan: PhotoPlan,
): Promise<Pixels | null> {
  const context = newContext(plan.columns * PHOTO_TILE, plan.rows * PHOTO_TILE);
  const draw = async (column: number, row: number) => {
    const path = photoTilePath(picture, plan.level, plan.column + column, plan.row + row);
    const address = `${root}/${path}`;
    const tile = await download([address, address]);
    if (!tile) return false;
    const bitmap = await createImageBitmap(tile);
    context.drawImage(bitmap, column * PHOTO_TILE, row * PHOTO_TILE);
    bitmap.close();
    return true;
  };
  const all: Promise<boolean>[] = [];
  for (let row = 0; row < plan.rows; row += 1) {
    for (let column = 0; column < plan.columns; column += 1) all.push(draw(column, row));
  }
  // With a hole in it, the picture would look like a blurred veil over the background.
  if ((await Promise.all(all)).includes(false)) return null;
  return context.getImageData(0, 0, plan.columns * PHOTO_TILE, plan.rows * PHOTO_TILE)
    .data as Pixels;
}

async function build(request: SeamlessRequest): Promise<SeamlessTile> {
  const { slots, files, order, index, photos } = request;
  const surveys = new Map(request.surveys.map((survey) => [survey.slot, survey]));
  const mesh = tileMesh(order, index);
  const pixel = ORDER_ZERO_PIXEL / 2 ** order;
  const blends = (await Promise.all(files.map(loadBlends)))
    .flat()
    .filter(({ slot, picture }) => (picture ? photos[picture.site] : surveys.get(slot)));
  // Within a collection, the order of the file is already from the bottom to the top.
  const layers = visibleOnly(
    slots.flatMap((slot) =>
      blends.flatMap((blend) => {
        const strength = strengthAt(slot, pixel);
        const place = blend.slot === slot ? alphaOver(blend, mesh, TILE_SIZE, strength) : null;
        return place ? [{ blend, place }] : [];
      }),
    ),
  );
  const finest = Math.min(
    ...layers.map(
      ({ blend }) => blend.picture?.scale ?? pixel * 2 ** surveys.get(blend.slot)!.depth,
    ),
  );
  if (finest > pixel * LARGEST_ENLARGEMENT) return { tile: null, complete: true };

  // Several parts of a survey share the same tile.
  const published = new Map<string, Promise<Pixels | null>>();
  const draw = async ({ blend, place }: (typeof layers)[number]) => {
    const { picture, slot } = blend;
    if (!picture) {
      const pixels = published.get(slot) ?? surveyPixels(surveys.get(slot)!, order, index);
      published.set(slot, pixels);
      return pixels;
    }
    const plan = planPhoto(picture, meshInFrame(mesh, blend.frame)!, place, TILE_SIZE, pixel);
    if (!plan) return null;
    const source = await photoPixels(`${photos[picture.site]}/${picture.id}`, picture, plan);
    return source && drawPhoto(plan, source, place);
  };
  const drawn = await Promise.allSettled(layers.map(draw));
  const failures = drawn.filter((result) => result.status === "rejected");
  const canvas = emptyCanvas(TILE_SIZE);
  let empty = true;
  layers.forEach(({ blend, place }, i) => {
    const result = drawn[i]!;
    if (result.status === "rejected" || !result.value) return;
    layOver(canvas, result.value, blend, place);
    empty = false;
  });
  // One silent server must not hide the images of the others.
  if (empty && failures.length > 0) throw failures[0]!.reason;
  const complete = failures.length === 0;
  if (empty) return { tile: null, complete };
  const context = newContext(TILE_SIZE, TILE_SIZE);
  context.putImageData(new ImageData(toPixels(canvas), TILE_SIZE, TILE_SIZE), 0, 0);
  // Safari cannot write WebP and answers with PNG, which is as good.
  const tile = await context.canvas.convertToBlob({ type: "image/webp", quality: 0.95 });
  return { tile, complete };
}

self.onmessage = ({ data }: MessageEvent<SeamlessRequest>) => {
  build(data)
    .then((tile): SeamlessReply => ({ id: data.id, ...tile }))
    .catch((error: unknown): SeamlessReply => ({ id: data.id, error: String(error) }))
    .then((reply) => self.postMessage(reply));
};
