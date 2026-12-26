import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { interceptFetch } from "./local-survey";

const ROOT = "https://sky.example/api/mosaic/deep";

describe("tiles made in the page", () => {
  const decode = vi.fn(async () => "bitmap");
  const network = vi.fn(async () => new Response("network"));
  let stop: () => void;

  beforeEach(() => {
    decode.mockClear();
    vi.stubGlobal("window", { fetch: network, createImageBitmap: decode });
    stop = interceptFetch(ROOT, async (path) => new Response(path));
  });
  afterEach(() => vi.unstubAllGlobals());

  const load = async (url: string) => {
    const tile = await (await window.fetch(url)).blob();
    await window.createImageBitmap(tile);
    return tile;
  };

  it("are answered here, and the others by the network", async () => {
    expect(await (await window.fetch(`${ROOT}/Norder9/a.webp?x=1`)).text()).toBe("Norder9/a.webp");
    expect(await (await window.fetch("https://cds.example/a.jpg")).text()).toBe("network");
  });

  it("are decoded without their opacity, which Aladin applies itself", async () => {
    const tile = await load(`${ROOT}/a.webp`);
    expect(decode).toHaveBeenLastCalledWith(tile, { premultiplyAlpha: "none" });
  });

  it("leave the images of the others as they were", async () => {
    const tile = await load("https://cds.example/a.png");
    expect(decode).toHaveBeenLastCalledWith(tile);
    await window.createImageBitmap(tile, { resizeWidth: 8 });
    expect(decode).toHaveBeenLastCalledWith(tile, { resizeWidth: 8 });
  });

  it("give everything back when the map is closed", () => {
    stop();
    expect(window.fetch).toBe(network);
    expect(window.createImageBitmap).toBe(decode);
  });
});
