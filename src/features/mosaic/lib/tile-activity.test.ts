import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awaitTiles, beginLocalTile } from "./tile-activity";

const HIPS = "https://sky.example/hips";
let report: (name: string) => void;
const disconnect = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  disconnect.mockReset();
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(callback: (list: { getEntries(): { name: string }[] }) => void) {
        report = (name) => callback({ getEntries: () => [{ name }] });
      }
      observe() {}
      disconnect = disconnect;
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function settledAfter(
  signal: AbortSignal,
  drive: () => Promise<void>,
  wanted: "all" | "first" = "all",
): Promise<boolean> {
  let settled = false;
  void awaitTiles(HIPS, signal, wanted).then(() => (settled = true));
  await drive();
  return settled;
}

describe("tile activity", () => {
  it("waits for a short silence after the last tile of this survey", async () => {
    const { signal } = new AbortController();
    const settled = await settledAfter(signal, async () => {
      for (let tile = 0; tile < 5; tile += 1) {
        report(`${HIPS}/Norder3/Dir0/Npix${tile}.jpg`);
        await vi.advanceTimersByTimeAsync(250);
      }
    });
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("does not wait for every tile of a layer laid over the background", async () => {
    const settled = await settledAfter(
      new AbortController().signal,
      async () => {
        for (let tile = 0; tile < 4; tile += 1) {
          report(`${HIPS}/Norder3/Dir0/Npix${tile}.jpg`);
          await vi.advanceTimersByTimeAsync(200);
        }
      },
      "first",
    );
    expect(settled).toBe(true);
  });

  it("follows the tiles computed in the page", async () => {
    const settled = await settledAfter(new AbortController().signal, async () => {
      const finish = [1, 2].map((tile) => beginLocalTile(`${HIPS}/Norder10/Dir0/Npix${tile}.webp`));
      const other = beginLocalTile("https://other.example/Norder10/Dir0/Npix1.webp");
      await vi.advanceTimersByTimeAsync(3_000);
      finish[0]!(true);
      await vi.advanceTimersByTimeAsync(1_000);
      finish[1]!(true);
      await vi.advanceTimersByTimeAsync(200);
      other(true);
    });
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("shows a computed layer once no part of the screen is left without an image", async () => {
    const tile = (order: number, index: number) =>
      beginLocalTile(`${HIPS}/Norder${order}/Dir0/Npix${index}.webp`);
    const early = tile(10, 3);
    const finer: ((visible: boolean) => void)[] = [];
    const settled = await settledAfter(
      new AbortController().signal,
      async () => {
        report(`${HIPS}/Norder3/Allsky.webp`);
        const [first, empty] = [tile(10, 1), tile(10, 2)];
        await vi.advanceTimersByTimeAsync(9_000);
        first(true);
        empty(false);
        // The visitor goes on zooming: these finer tiles have an image above them.
        finer.push(tile(11, 4), tile(12, 27));
        await vi.advanceTimersByTimeAsync(1_000);
      },
      "first",
    );
    expect(settled).toBe(false);
    early(true);
    await vi.advanceTimersByTimeAsync(310);
    expect(disconnect).toHaveBeenCalledOnce();
    for (const finish of finer) finish(true);
  });

  it("never blocks a survey that needs no tile or never stops loading", async () => {
    const { signal } = new AbortController();
    expect(await settledAfter(signal, () => vi.advanceTimersByTimeAsync(2_001).then())).toBe(true);
    const endless = await settledAfter(signal, async () => {
      for (let tile = 0; tile < 45; tile += 1) {
        report(`${HIPS}/Norder3/Dir0/Npix${tile}.jpg`);
        await vi.advanceTimersByTimeAsync(200);
      }
    });
    expect(endless).toBe(true);
  });

  it("stops at once when cancelled, even beforehand", async () => {
    const aborter = new AbortController();
    const settled = await settledAfter(aborter.signal, async () => {
      aborter.abort();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(settled).toBe(true);
    await expect(awaitTiles(HIPS, aborter.signal, "all")).resolves.toBeUndefined();
  });
});
