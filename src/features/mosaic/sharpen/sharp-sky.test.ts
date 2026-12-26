import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTile } from "../lib/local-survey";
import { createSharpSky, type SharpSky } from "./sharp-sky";
import { DECAPS, DESI, PAN_STARRS, starSurveysFor } from "./star-surveys";
import type { SharpenReply, SharpenRequest } from "./sharpen.worker";

const DSS2 = "https://mirror.example/dss2";
const N11 = "Norder11/Dir23400000/Npix23402889.webp";

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: SharpenReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  requests: SharpenRequest[] = [];
  respond = true;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(request: SharpenRequest) {
    this.requests.push(request);
    if ("id" in request && this.respond) {
      queueMicrotask(() =>
        this.onmessage?.({ data: { id: request.id, tile: new Blob(["sharp"]) } }),
      );
    }
  }
  terminate() {
    this.terminated = true;
  }
}

const sent = () => FakeWorker.all.flatMap((worker) => worker.requests);

describe("local sharpened survey", () => {
  let network: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>;
  let sky: SharpSky | null = null;

  const open = () => {
    sky = createSharpSky(DSS2, null, () => new FakeWorker() as unknown as Worker);
    return sky!;
  };
  const get = (path: string) => window.fetch(`${sky!.backgroundUrl}/${path}`);
  const getDetail = (path: string) => window.fetch(`${sky!.detailUrl}/${path}`);

  beforeEach(() => {
    FakeWorker.all = [];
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
    network = vi.fn(async () => new Response(new Blob(["tile"])));
    vi.stubGlobal("window", { location: { origin: "https://sky.example" }, fetch: network });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    sky?.dispose();
    sky = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("describes the background, and a transparent detail two orders finer", async () => {
    open();
    const background = await (await get("properties")).text();
    expect(background).toMatch(/hips_order = 9\n/);
    expect(background).toMatch(/hips_tile_format = jpeg/);
    const detail = await (await getDetail("properties")).text();
    expect(detail).toMatch(/hips_order_min = 10\n/);
    expect(detail).toMatch(/hips_order = 11\n/);
    expect(detail).toMatch(/hips_tile_format = webp/);
    expect(network).not.toHaveBeenCalled();
  });

  it("leaves the wide orders to the background", async () => {
    open();
    expect((await getDetail("Norder9/Dir1460000/Npix1462680.webp")).status).toBe(404);
    expect((await getDetail("Moc.fits")).status).toBe(404);
    expect(network).not.toHaveBeenCalled();
  });

  it("serves the wide orders from the DSS2 mirror, untouched", async () => {
    open();
    await get("Norder8/Dir360000/Npix365670.jpg");
    expect(network).toHaveBeenCalledExactlyOnceWith(
      `${DSS2}/Norder8/Dir360000/Npix365670.jpg`,
      undefined,
    );
    expect(sent()).toEqual([]);
  });

  it("moves the finest published order to its exact place", async () => {
    open();
    expect(await (await get("Norder9/Dir1460000/Npix1462680.jpg")).text()).toBe("sharp");
    expect(sent().map(({ kind }) => kind)).toEqual(["align"]);
  });

  it("shows the published tile as is when it cannot be aligned", async () => {
    network.mockImplementation(async (url) =>
      url.includes("Pan-STARRS") ? new Response(null, { status: 404 }) : new Response("dss2"),
    );
    open();
    expect(await (await get("Norder9/Dir1460000/Npix1462680.jpg")).text()).toBe("dss2");
    expect(sent()).toEqual([]);
  });

  it("computes the finer orders once, and prepares each plate once", async () => {
    open();
    const response = await getDetail(N11);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("sharp");
    await getDetail(N11);
    await getDetail("Norder11/Dir23400000/Npix23402888.webp");
    expect(sent().map(({ kind }) => kind)).toEqual(["plate", "tile", "tile"]);
    const tile = sent()[1];
    // 23402889 is the child 9 of the plate 1462680: row 1, column 2.
    expect(tile).toMatchObject({
      plate: 1_462_680,
      position: { levels: 2, row: 1, column: 2 },
      quarter: null,
    });
    const urls = network.mock.calls.map(([url]) => url);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("uses the order above where Pan-STARRS has a hole", async () => {
    network.mockImplementation(async (url) =>
      url.includes("Norder11") ? new Response(null, { status: 404 }) : new Response("tile"),
    );
    open();
    await getDetail(N11);
    expect(sent()[1]).toMatchObject({ kind: "tile", quarter: { row: 1, column: 0 } });
    expect(
      network.mock.calls.some(([url]) => url.endsWith("Norder10/Dir5850000/Npix5850722.jpg")),
    ).toBe(true);
  });

  it("sharpens the southern sky with the surveys that cover it", async () => {
    const SOUTH = "Norder11/Dir35160000/Npix35160063.webp";
    open();
    expect((await getDetail(SOUTH)).status).toBe(200);
    const asked = network.mock.calls.map(([url]) => url).filter((url) => !url.startsWith(DSS2));
    expect(asked.length).toBeGreaterThan(1);
    for (const url of asked) expect(url).toMatch(/DESI-Legacy-Surveys_DR11.*\.png$/);
  });

  it("takes the Milky Way of the south from the survey that observed it", async () => {
    network.mockImplementation(async (url) =>
      url.includes("DESI") ? new Response(null, { status: 404 }) : new Response("tile"),
    );
    open();
    const plate = 2_720_128;
    const tile = 16 * plate + 5;
    const path = `Norder11/Dir${Math.floor(tile / 10_000) * 10_000}/Npix${tile}.webp`;
    expect((await getDetail(path)).status).toBe(200);
    expect(sent()[0]).toMatchObject({ kind: "plate", plate, stars: { length: 9 } });
    const urls = network.mock.calls.map(([url]) => url);
    expect(urls.some((url) => url.includes("DECaPS") && url.includes("Norder11"))).toBe(true);
    expect(urls.some((url) => url.includes("Pan-STARRS"))).toBe(false);
  });

  it("changes survey at the limit seen from Hawaii", () => {
    expect(starSurveysFor(9, 111_616)).toEqual([PAN_STARRS]);
    expect(starSurveysFor(9, 1_054_059)).toEqual([DESI, DECAPS]);
  });

  it("shows DSS2 alone when Pan-STARRS is down, and stops asking for it", async () => {
    network.mockImplementation(async (url) => {
      if (url.includes("Pan-STARRS")) throw new TypeError("offline");
      return new Response("tile");
    });
    open();
    expect((await getDetail(N11)).status).toBe(200);
    expect(sent()[0]).toMatchObject({ kind: "plate", stars: null });
    expect(sent()[1]).toMatchObject({ kind: "tile", detail: null });
    await getDetail("Norder11/Dir23400000/Npix23402888.webp");
    await getDetail("Norder11/Dir23400000/Npix23402887.webp");
    const failed = network.mock.calls.filter(([url]) => url.includes("Pan-STARRS")).length;
    await getDetail("Norder11/Dir23400000/Npix23400000.webp");
    expect(network.mock.calls.filter(([url]) => url.includes("Pan-STARRS"))).toHaveLength(failed);
  });

  it("reports a missing tile so that Aladin keeps the one above", async () => {
    network.mockRejectedValue(new TypeError("offline"));
    open();
    expect((await getDetail(N11)).status).toBe(404);
  });

  it("leaves every other request alone and cleans up", async () => {
    const { dispose } = open();
    await window.fetch("https://elsewhere.example/data.json");
    expect(network).toHaveBeenLastCalledWith("https://elsewhere.example/data.json", undefined);
    for (const worker of FakeWorker.all) worker.respond = false;
    const pending = getDetail(N11);
    await vi.waitFor(() => expect(sent().some(({ kind }) => kind === "tile")).toBe(true));
    dispose();
    expect((await pending).status).toBe(404);
    expect(window.fetch).toBe(network);
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
  });

  it("gives way to plain DSS2 on browsers that cannot compute tiles", () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect(createSharpSky(DSS2)).toBeNull();
    expect(window.fetch).toBe(network);
  });

  it("only recognises HiPS tiles", () => {
    expect(parseTile("Norder3/Dir0/Npix12.jpg")).toEqual({ order: 3, index: 12 });
    expect(parseTile("Norder3/Allsky.jpg")).toBeNull();
    expect(parseTile("Moc.fits")).toBeNull();
  });
});
