import { parseBlendFile, unzip, type Halo } from "../seamless/blend-file";
import { alphaOver } from "../seamless/blend";
import { MESH, tileMesh } from "../seamless/frame";
import { enlarge } from "./filters";
import {
  alignmentOf,
  move,
  PLATE_MARGIN,
  PLATE_SIZE,
  preparePlate,
  sharpenTile,
  TILE_SIZE,
  type Planes,
  type Plate,
  type TilePosition,
} from "./recipe";

/**
 * A plate needs a tile and its eight neighbours, ordered by row then column.
 * The centre is at position 4; missing neighbours are null.
 */
export type TileRing = readonly (Blob | null)[];

export type SharpenRequest =
  | { kind: "plate"; plate: number; dss2: TileRing; panStarrs: TileRing | null }
  | { kind: "forget"; plate: number }
  /** Where Pan-STARRS replaces a burnt DSS2, see scripts/deep-sky. */
  | { kind: "halos"; content: ArrayBuffer }
  /** A published DSS2 tile to move to its exact place, without sharpening. */
  | { kind: "align"; id: number; dss2: Blob; panStarrs: Blob }
  | {
      kind: "tile";
      id: number;
      plate: number;
      position: TilePosition;
      order: number;
      index: number;
      detail: Blob | null;
      /** The detail is the parent tile: only this quarter of it is used. */
      quarter: { row: number; column: number } | null;
    };
export type SharpenReply = { id: number; tile: Blob } | { id: number; error: string };

async function readPixels(blob: Blob): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(blob);
  const context = new OffscreenCanvas(TILE_SIZE, TILE_SIZE).getContext("2d", {
    willReadFrequently: true,
  })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
}

function emptyPlanes(size: number): Planes {
  const plane = () => new Float32Array(size * size);
  return [plane(), plane(), plane()];
}

async function readTile(blob: Blob): Promise<Planes> {
  const pixels = await readPixels(blob);
  const planes = emptyPlanes(TILE_SIZE);
  for (let i = 0; i < TILE_SIZE * TILE_SIZE; i += 1) {
    for (let c = 0; c < 3; c += 1) planes[c]![i] = pixels[4 * i + c]!;
  }
  return planes;
}

/** A tile with the edge of its neighbours, so that filters see no border. */
async function readRing(ring: TileRing): Promise<Planes> {
  const tiles = await Promise.all(
    ring.map((blob, position) => {
      if (!blob) return null;
      // An unreadable neighbour is treated as missing, not the centre.
      return position === 4 ? readPixels(blob) : readPixels(blob).catch(() => null);
    }),
  );
  const centre = tiles[4];
  if (!centre) throw new Error("Tuile centrale absente");
  const planes = emptyPlanes(PLATE_SIZE);
  const clamp = (value: number) => Math.min(TILE_SIZE - 1, Math.max(0, value));
  for (let y = 0; y < PLATE_SIZE; y += 1) {
    const row = y - PLATE_MARGIN;
    const tileRow = Math.floor(row / TILE_SIZE);
    for (let x = 0; x < PLATE_SIZE; x += 1) {
      const column = x - PLATE_MARGIN;
      const tileColumn = Math.floor(column / TILE_SIZE);
      const neighbour = tiles[(tileRow + 1) * 3 + tileColumn + 1];
      const from = neighbour
        ? (row - tileRow * TILE_SIZE) * TILE_SIZE + column - tileColumn * TILE_SIZE
        : clamp(row) * TILE_SIZE + clamp(column);
      const pixels = neighbour ?? centre;
      for (let c = 0; c < 3; c += 1) planes[c]![y * PLATE_SIZE + x] = pixels[4 * from + c]!;
    }
  }
  return planes;
}

let halos: Promise<readonly Halo[]> = Promise.resolve([]);

/** Share of the relief of Pan-STARRS in every pixel, or null outside the halos. */
async function haloOver(order: number, index: number, size: number): Promise<Float32Array | null> {
  let strongest: Float32Array | null = null;
  const known = await halos;
  if (known.length === 0) return null;
  const mesh = tileMesh(order, index);
  for (const halo of known) {
    const alpha = alphaOver(halo, mesh, size)?.alpha;
    if (!alpha) continue;
    strongest = strongest ? strongest.map((value, i) => Math.max(value, alpha[i]!)) : alpha;
  }
  return strongest;
}

type AnyPlate = Pick<Plate, "original"> & Partial<Plate>;
/** Plates are the published tiles of DSS2. */
const PLATE_ORDER = 9;
const plates = new Map<number, Promise<AnyPlate>>();

async function buildPlate(
  plate: number,
  dss2: TileRing,
  panStarrs: TileRing | null,
): Promise<AnyPlate> {
  const original = await readRing(dss2);
  if (!panStarrs) return { original };
  const inHalo = (await haloOver(PLATE_ORDER, plate, MESH)) !== null;
  return preparePlate(original, await readRing(panStarrs), inHalo);
}

async function buildTile(request: Extract<SharpenRequest, { kind: "tile" }>): Promise<Blob> {
  const plate = await plates.get(request.plate);
  if (!plate) throw new Error("Plaque absente");
  let detail = request.detail ? await readTile(request.detail) : null;
  if (detail && request.quarter) {
    const half = TILE_SIZE / 2;
    const origin = { row: request.quarter.row * half, column: request.quarter.column * half };
    const part = (plane: Float32Array) => enlarge(plane, TILE_SIZE, origin, 2, TILE_SIZE, false);
    detail = [part(detail[0]), part(detail[1]), part(detail[2])];
  }
  const halo = plate.tone ? await haloOver(request.order, request.index, TILE_SIZE) : null;
  const pixels = sharpenTile(plate, detail, request.position, halo);
  // Transparent where a tile is missing; Safari answers with PNG instead.
  return encode(pixels, "image/webp");
}

function encode(
  pixels: Uint8ClampedArray<ArrayBuffer>,
  type: "image/jpeg" | "image/webp",
): Promise<Blob> {
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE);
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, TILE_SIZE, TILE_SIZE), 0, 0);
  return canvas.convertToBlob({ type, quality: 0.95 });
}

async function alignTile(dss2: Blob, panStarrs: Blob): Promise<Blob> {
  const [published, reference] = await Promise.all([readTile(dss2), readTile(panStarrs)]);
  const offset = alignmentOf(published, reference);
  if (!offset) return dss2;
  const planes = move(published, offset);
  const pixels = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4).fill(255);
  for (let i = 0; i < TILE_SIZE * TILE_SIZE; i += 1) {
    for (let c = 0; c < 3; c += 1) pixels[4 * i + c] = planes[c]![i]!;
  }
  return encode(pixels, "image/jpeg");
}

self.onmessage = ({ data }: MessageEvent<SharpenRequest>) => {
  if (data.kind === "forget") {
    plates.delete(data.plate);
    return;
  }
  if (data.kind === "halos") {
    halos = unzip(data.content).then((content) => parseBlendFile(content).halos);
    halos = halos.catch(() => []);
    return;
  }
  if (data.kind === "plate") {
    const plate = buildPlate(data.plate, data.dss2, data.panStarrs);
    // The failure is reported by the tiles that need this plate.
    plate.catch(() => undefined);
    plates.set(data.plate, plate);
    return;
  }
  (data.kind === "align" ? alignTile(data.dss2, data.panStarrs) : buildTile(data))
    .then((tile): SharpenReply => ({ id: data.id, tile }))
    .catch((error: unknown): SharpenReply => ({ id: data.id, error: String(error) }))
    .then((reply) => self.postMessage(reply));
};
