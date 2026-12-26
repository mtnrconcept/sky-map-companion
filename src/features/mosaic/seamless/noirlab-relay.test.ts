import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { relayPhotoTile } from "./noirlab-relay";

const network = vi.fn<(url: string) => Promise<Response>>();

describe("relay of the NOIRLab pictures", () => {
  beforeEach(() => {
    network.mockReset().mockImplementation(async () => new Response("tile"));
    vi.stubGlobal("fetch", network);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("forwards a tile, to be kept for good", async () => {
    const answer = await relayPhotoTile("noirlab2521a/TileGroup12/7-101-3.jpg");
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("tile");
    expect(answer.headers.get("Content-Type")).toBe("image/jpeg");
    expect(answer.headers.get("Cache-Control")).toContain("immutable");
    expect(network.mock.calls[0]![0]).toBe(
      "https://storage.noirlab.edu/media/archives/images/zoomable/noirlab2521a/TileGroup12/7-101-3.jpg",
    );
  });

  it("reads nothing but the tiles of the pictures", async () => {
    for (const path of [
      "",
      "../secret/TileGroup0/0-0-0.jpg",
      "../TileGroup0/0-0-0.jpg",
      "noirlab2521a/original.tif",
      "https://example.org/TileGroup0/0-0-0.jpg",
      "noirlab2521a/TileGroup0/0-0-0.jpg?x=1",
      "noirlab2521a/TileGroup0/0-0-0.jpg\n",
    ]) {
      expect((await relayPhotoTile(path)).status).toBe(404);
    }
    expect(network).not.toHaveBeenCalled();
  });

  it("does not keep a failure for long", async () => {
    network.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const broken = await relayPhotoTile("a/TileGroup0/0-0-0.jpg");
    expect([broken.status, broken.headers.get("Cache-Control")]).toEqual([
      502,
      "public, max-age=10, s-maxage=10",
    ]);
    network.mockRejectedValueOnce(new TypeError("offline"));
    expect((await relayPhotoTile("a/TileGroup0/0-0-0.jpg")).status).toBe(502);
    network.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await relayPhotoTile("a/TileGroup0/0-0-0.jpg")).status).toBe(404);
  });
});
