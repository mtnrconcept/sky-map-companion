const NOIRLAB_IMAGES = "https://storage.noirlab.edu/media/archives/images/zoomable";
const PHOTO_TILE = /^[\w.-]{1,80}\/TileGroup\d{1,4}\/\d{1,2}-\d{1,4}-\d{1,4}\.jpg$/;
const TIMEOUT_MS = 10_000;

function refuse(status: number, seconds: number): Response {
  return new Response(null, {
    status,
    headers: { "Cache-Control": `public, max-age=${seconds}, s-maxage=${seconds}` },
  });
}

/**
 * Tiles of the pictures of NOIRLab (CC BY 4.0). Its server does not allow other
 * sites to read them, unlike those of ESA and ESO, so ours forwards them. The
 * tiles never change: they are kept by the visitor's browser and by the CDN.
 */
export async function relayPhotoTile(path: string): Promise<Response> {
  if (!PHOTO_TILE.test(path) || path.includes("..")) return refuse(404, 86_400);
  try {
    const tile = await fetch(`${NOIRLAB_IMAGES}/${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (tile.status === 403 || tile.status === 404) return refuse(404, 86_400);
    if (!tile.ok) return refuse(502, 10);
    return new Response(await tile.arrayBuffer(), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=2592000, s-maxage=31536000, immutable",
      },
    });
  } catch {
    return refuse(502, 10);
  }
}
