import { parseBlendFile, unzip, type Blend } from "./blend-file";
import { blendTile, type Pixels } from "./blend";
import { meshInFrame, tileMesh } from "./frame";

export interface SeamlessRequest {
  id: number;
  slot: string;
  /** Address of the corrections for this part of the sky. */
  file: string;
  /** The same published tile on several servers, by preference. */
  sources: readonly string[];
  order: number;
  index: number;
}
/** No tile where no picture shows. */
export type SeamlessReply = { id: number; tile: Blob | null } | { id: number; error: string };

const TILE_SIZE = 512;
const DOWNLOAD_TIMEOUT_MS = 12_000;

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

async function build({ slot, file, sources, order, index }: SeamlessRequest): Promise<Blob | null> {
  const mesh = tileMesh(order, index);
  const blends = (await loadBlends(file)).filter(
    (blend) => blend.slot === slot && meshInFrame(mesh, blend.frame) !== null,
  );
  if (blends.length === 0) return null;
  const published = await download(sources);
  if (!published) return null;
  const bitmap = await createImageBitmap(published, { premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data as Pixels;
  const blended = blendTile(pixels, TILE_SIZE, mesh, blends);
  if (!blended) return null;
  context.putImageData(new ImageData(blended, TILE_SIZE, TILE_SIZE), 0, 0);
  // Safari cannot write WebP and answers with PNG, which is as good.
  return canvas.convertToBlob({ type: "image/webp", quality: 0.95 });
}

self.onmessage = ({ data }: MessageEvent<SeamlessRequest>) => {
  build(data)
    .then((tile): SeamlessReply => ({ id: data.id, tile }))
    .catch((error: unknown): SeamlessReply => ({ id: data.id, error: String(error) }))
    .then((reply) => self.postMessage(reply));
};
