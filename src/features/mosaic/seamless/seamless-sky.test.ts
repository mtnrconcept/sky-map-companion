import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeepSlot } from "../domain/layer-plan";
import { createSeamlessSky, type SeamlessSky } from "./seamless-sky";
import type { SeamlessReply, SeamlessRequest } from "./seamless.worker";

const SOURCES = new Map<DeepSlot, { url: string; label: string; maxOrder: number; credit: string }>(
  [
    [
      "hubble",
      {
        url: "https://alasky.cds.unistra.fr/HST",
        label: "Images Hubble",
        maxOrder: 14,
        credit: "NASA, ESA",
      },
    ],
  ],
);
/** In the Lagoon nebula, where blended pictures exist. */
const TILE = "Norder11/Dir29580000/Npix29584199.webp";

class FakeWorker {
  static all: FakeWorker[] = [];
  static reply: (request: SeamlessRequest) => SeamlessReply = ({ id }) => ({
    id,
    tile: new Blob(["blended"], { type: "image/webp" }),
  });
  onmessage: ((event: { data: SeamlessReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  requests: SeamlessRequest[] = [];
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(request: SeamlessRequest) {
    this.requests.push(request);
    queueMicrotask(() => this.onmessage?.({ data: FakeWorker.reply(request) }));
  }
  terminate() {
    this.terminated = true;
  }
}
const sent = () => FakeWorker.all.flatMap((worker) => worker.requests);

describe("deep images without edges", () => {
  const network = vi.fn(async () => new Response("network"));
  let sky: SeamlessSky | null = null;
  const get = (path: string) => window.fetch(`${sky!.urls.get("hubble")}/${path}`);

  beforeEach(() => {
    FakeWorker.all = [];
    network.mockClear();
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return {};
        }
      },
    );
    vi.stubGlobal("createImageBitmap", () => undefined);
    vi.stubGlobal("window", {
      location: { origin: "https://sky.example", href: "https://sky.example/mosaic" },
      fetch: network,
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    sky = createSeamlessSky(SOURCES, () => new FakeWorker() as unknown as Worker);
  });

  afterEach(() => {
    sky?.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("describes a transparent survey as deep as the published one", async () => {
    const properties = await (await get("properties")).text();
    expect(properties).toMatch(/hips_order = 14\n/);
    expect(properties).toMatch(/hips_order_min = 9\n/);
    expect(properties).toMatch(/hips_tile_format = webp/);
    expect(properties).toMatch(/obs_copyright = NASA, ESA\n/);
  });

  it("starts nothing before the first tile", () => {
    expect(FakeWorker.all).toHaveLength(0);
  });

  it("computes a tile once, from the published one or its mirror", async () => {
    const response = await get(TILE);
    expect(await response.text()).toBe("blended");
    await get(TILE);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      slot: "hubble",
      order: 11,
      index: 29584199,
      sources: [
        "https://alasky.cds.unistra.fr/HST/Norder11/Dir29580000/Npix29584199.png",
        "https://alaskybis.cds.unistra.fr/HST/Norder11/Dir29580000/Npix29584199.png",
      ],
    });
    expect(sent()[0]!.file).toMatch(/pictures-28/);
    expect(network).not.toHaveBeenCalled();
  });

  it("is transparent where no picture shows, or when a tile fails", async () => {
    const original = FakeWorker.reply;
    FakeWorker.reply = ({ id }) => ({ id, tile: null });
    expect((await get(TILE)).status).toBe(404);
    FakeWorker.reply = ({ id }) => ({ id, error: "panne" });
    const next = "Norder11/Dir29580000/Npix29584198.webp";
    expect((await get(next)).status).toBe(404);
    // A failure is not remembered.
    FakeWorker.reply = original;
    expect((await get(next)).status).toBe(200);
  });

  it("never downloads the coarse orders nor unknown files", async () => {
    for (const path of ["Moc.fits", "Norder3/Dir0/Npix451.webp", "Norder15/Dir0/Npix1.webp"]) {
      expect((await get(path)).status).toBe(404);
    }
    expect(FakeWorker.all).toHaveLength(0);
    expect(network).not.toHaveBeenCalled();
  });

  it("gives the network back when the map closes", async () => {
    await get(TILE);
    sky!.dispose();
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
    expect(window.fetch).toBe(network);
  });

  it("leaves old browsers with the published images", () => {
    vi.stubGlobal("DecompressionStream", undefined);
    expect(createSeamlessSky(SOURCES)).toBeNull();
  });
});
