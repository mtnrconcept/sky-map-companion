import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeMocFits } from "../domain/moc";
import { hipsMirrors, loadHipsCoverage, loadPublishedCoverage } from "./hips-moc";

const cell = { order: 5, index: 1_234 };
const REVISION = "0123456789abcdef";

function mocResponse(headers: Record<string, string> = {}): Response {
  return new Response(encodeMocFits([cell]), { status: 200, headers });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("survey coverage", () => {
  it("knows an independent mirror for CDS surveys only", () => {
    expect(hipsMirrors("https://alasky.cds.unistra.fr/PHAT/color/")).toEqual([
      "https://alasky.cds.unistra.fr/PHAT/color",
      "https://alaskybis.cds.unistra.fr/PHAT/color",
    ]);
    expect(hipsMirrors("https://sky.example/hips")).toEqual(["https://sky.example/hips"]);
  });

  it("uses the mirror when the main server fails, then remembers the result", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("alaskybis") ? mocResponse() : new Response("offline", { status: 502 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://alasky.cds.unistra.fr/test-mirror";
    expect((await loadHipsCoverage(url)).coverageOf(cell)).toBe("full");
    await loadHipsCoverage(url);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits before asking a failing server again, except on explicit retry", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("remote timeout");
    });
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://alasky.cds.unistra.fr/test-backoff";
    await expect(loadHipsCoverage(url)).rejects.toThrow("remote timeout");
    await expect(loadHipsCoverage(url)).rejects.toThrow("différé");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(loadHipsCoverage(url, { forceRetry: true })).rejects.toThrow("remote timeout");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("Sky Map coverage", () => {
  it("returns the published cells and their revision", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => mocResponse({ "X-Sky-Map-Revision": REVISION })),
    );
    const published = await loadPublishedCoverage("https://sky.example/hips", 1_000);
    expect(published?.revision).toBe(REVISION);
    expect(published?.moc.coverageOf(cell)).toBe("full");
  });

  it("opens the map without coverage when the server fails or stalls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503 })),
    );
    expect(await loadPublishedCoverage("https://sky.example/hips", 1_000)).toBeNull();

    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise((_resolve, reject) =>
            signal?.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      ),
    );
    const pending = loadPublishedCoverage("https://sky.example/hips", 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toBeNull();
  });
});
