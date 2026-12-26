import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeepSlot } from "../domain/layer-plan";
import { createSeamlessSky, type DeepSource, type SeamlessSky } from "./seamless-sky";
import type { SeamlessReply, SeamlessRequest } from "./seamless.worker";

const SOURCES = new Map<DeepSlot, DeepSource>([
  ["space", { url: null, label: "Photos Hubble et Webb", maxOrder: 14, credit: "ESA (CC BY 4.0)" }],
  [
    "phat",
    {
      url: "https://alasky.cds.unistra.fr/PHAT/color",
      label: "PHAT",
      maxOrder: 12,
      credit: "PHAT",
    },
  ],
]);
/** In the Lagoon nebula, where blended pictures exist. */
const TILE = "Norder11/Dir29580000/Npix29584199.webp";

class FakeWorker {
  static all: FakeWorker[] = [];
  static reply: (request: SeamlessRequest) => SeamlessReply = ({ id }) => ({
    id,
    tile: new Blob(["blended"], { type: "image/webp" }),
    complete: true,
  });
  static usual = FakeWorker.reply;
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
  const get = (path: string) => window.fetch(`${sky!.url}/${path}`);

  beforeEach(() => {
    FakeWorker.all = [];
    FakeWorker.reply = FakeWorker.usual;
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

  it("describes one transparent survey as deep as the finest image", async () => {
    const properties = await (await get("properties")).text();
    expect(properties).toMatch(/hips_order = 14\n/);
    expect(properties).toMatch(/hips_order_min = 9\n/);
    expect(properties).toMatch(/hips_tile_format = webp/);
    expect(properties).toMatch(/obs_copyright = PHAT ; ESA \(CC BY 4\.0\)\n/);
  });

  it("starts nothing before the first tile", () => {
    expect(FakeWorker.all).toHaveLength(0);
  });

  it("computes a tile once, from the pictures of the agencies", async () => {
    const response = await get(TILE);
    expect(await response.text()).toBe("blended");
    await get(TILE);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ slots: ["phat", "space"], order: 11, index: 29584199 });
    expect(sent()[0]!.photos).toMatchObject({
      esahubble: "https://cdn.esahubble.org/archives/images/zoomable",
      noirlab: "https://sky.example/api/mosaic/photo/noirlab",
    });
    expect(sent()[0]!.files.join()).toMatch(/surveys-112.*,.*pictures-112/);
    expect(network).not.toHaveBeenCalled();
  });

  it("lays the pictures over the tiles of the surveys, from their server or its mirror", async () => {
    // In Andromeda.
    await get("Norder9/Dir160000/Npix167932.webp");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]!.files[0]).toMatch(/surveys-10/);
    expect(sent()[0]!.surveys).toEqual([
      {
        slot: "phat",
        depth: 0,
        patch: false,
        sources: [
          "https://alasky.cds.unistra.fr/PHAT/color/Norder9/Dir160000/Npix167932.png",
          "https://alaskybis.cds.unistra.fr/PHAT/color/Norder9/Dir160000/Npix167932.png",
        ],
      },
    ]);
  });

  it("reads the survey that replaces a burnt background in its own format", async () => {
    sky?.dispose();
    const url = "https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-i-r-g";
    const source = { url, label: "PS1", maxOrder: 11, extension: "jpg", credit: "PS1" } as const;
    sky = createSeamlessSky(
      new Map([...SOURCES, ["patch-north", source]]),
      () => new FakeWorker() as unknown as Worker,
    );
    await get(TILE);
    const patch = sent()[0]!.surveys.find(({ slot }) => slot === "patch-north");
    expect(patch).toMatchObject({ depth: 0, patch: true });
    expect(patch!.sources[0]).toBe(`${url}/${TILE.replace("webp", "jpg")}`);
  });

  it("enlarges a survey under a finer picture instead of leaving a hole", async () => {
    const index = 167932 * 4 ** 5 + 777;
    await get(`Norder14/Dir${Math.floor(index / 10_000) * 10_000}/Npix${index}.webp`);
    const [survey] = sent()[0]!.surveys;
    expect(survey!.depth).toBe(2);
    expect(survey!.sources[0]).toContain(`/Norder12/Dir10740000/Npix${Math.floor(index / 16)}.png`);
  });

  it("asks again for a tile in which an image was missing", async () => {
    FakeWorker.reply = (request) => ({ ...FakeWorker.usual(request), complete: false }) as never;
    expect((await get(TILE)).status).toBe(200);
    FakeWorker.reply = FakeWorker.usual;
    await get(TILE);
    await get(TILE);
    expect(sent()).toHaveLength(2);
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
