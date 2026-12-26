import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AladinApi, AladinInstance } from "./aladin-lite";
import { createImageLayerStack, type ImageLayerSpec } from "./image-layer-stack";

type Slot = "wide" | "sharp" | "overlay" | "own";

const spec = (slot: Slot, opaque = slot === "wide" || slot === "sharp"): ImageLayerSpec<Slot> => ({
  slot,
  url: `https://sky.example/${slot}`,
  label: slot,
  opaque,
});

interface FakeLayer {
  url: string;
  alpha: number;
  added: boolean;
  query: Promise<unknown>;
  successCallback: (() => void) | undefined;
  setOpacity(value: number): void;
}

/** Reproduces the asynchronous registration of Aladin 3.8.2. */
function fakeAladin(failing: ReadonlySet<string> = new Set()) {
  const layers = new Map<string, FakeLayer>();
  let order: string[] = ["boot"];
  const make = (url: string, alpha: number, successCallback?: () => void): FakeLayer => ({
    url,
    // Like Aladin, takes a starting opacity of 0 for a missing one.
    alpha: alpha || 1,
    successCallback,
    added: false,
    query: failing.has(url) ? Promise.reject(new Error(`down ${url}`)) : Promise.resolve(),
    setOpacity(value) {
      this.alpha = value;
    },
  });
  const register = (name: string, layer: FakeLayer) => {
    layer.successCallback?.();
    layers.set(name, layer);
    layer.added = true;
    if (!order.includes(name)) order.push(name);
  };
  const aladin = {
    getStackLayers: () => order,
    getOverlayImageLayer: (name: string) => layers.get(name),
    setOverlayImageLayer: vi.fn((layer: FakeLayer, name: string) => {
      setTimeout(() => register(name, layer), 20);
    }),
    removeImageLayer: vi.fn((name: string) => {
      if (layers.delete(name)) order = order.filter((entry) => entry !== name);
    }),
    swapImageLayers: (first: string, second: string) => {
      if (!layers.has(first) || !layers.has(second)) throw new Error("layer not in the stack");
      const [a, b] = [order.indexOf(first), order.indexOf(second)];
      [order[a], order[b]] = [order[b]!, order[a]!];
    },
  };
  const api = {
    imageHiPS: (
      _name: string,
      options: { url: string; opacity?: number; successCallback: () => void },
    ) => make(options.url, options.opacity ?? 1, options.successCallback),
  };
  return {
    api: api as unknown as AladinApi,
    aladin: aladin as unknown as AladinInstance,
    removed: aladin.removeImageLayer,
    boot: (url: string) => register("boot", make(url, 1)),
    addForeign: (name: string) => register(name, make(`https://sky.example/${name}`, 1)),
    shown: () =>
      order.flatMap((name) => {
        const layer = layers.get(name);
        return layer ? `${layer.url.split("/").pop()}@${layer.alpha}` : [];
      }),
  };
}

function setup(failing?: ReadonlySet<string>) {
  const sdk = fakeAladin(failing);
  const tiles = new Map<string, () => void>();
  const patience = new Map<string, string>();
  const onError = vi.fn();
  const stack = createImageLayerStack<Slot>(sdk.api, sdk.aladin, {
    order: ["wide", "sharp", "overlay", "own"],
    awaitTiles: (url, _signal, wanted) => {
      patience.set(url, wanted);
      return new Promise((resolve) => tiles.set(url, resolve));
    },
    onChange: vi.fn(),
    onError,
  });
  const paint = async (slot: Slot) => {
    tiles.get(`https://sky.example/${slot}`)?.();
    await vi.advanceTimersByTimeAsync(600);
  };
  return { ...sdk, stack, onError, paint, patience };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("image layer stack", () => {
  it("puts every layer at its place under the one Aladin started with", async () => {
    const { stack, boot, shown, paint } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    stack.set([spec("wide"), spec("overlay"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(shown()).toEqual(["wide@0", "overlay@0", "own@1"]);
    await paint("wide");
    await paint("overlay");
    expect(shown()).toEqual(["wide@1", "overlay@1", "own@1"]);
  });

  it("keeps the old background until the new one is painted, then really removes it", async () => {
    const { stack, boot, shown, paint } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    stack.set([spec("wide"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");

    stack.set([spec("sharp"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(shown()).toEqual(["wide@1", "sharp@0", "own@1"]);
    await paint("sharp");
    expect(shown()).toEqual(["sharp@1", "own@1"]);
  });

  it("fades a hidden layer out before removing it", async () => {
    const { stack, boot, shown, paint } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    stack.set([spec("wide"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");
    stack.set([spec("wide")]);
    expect(stack.states().has("own")).toBe(false);
    await vi.advanceTimersByTimeAsync(250);
    const [, own] = shown();
    const opacity = Number(own?.split("@")[1]);
    expect(opacity).toBeGreaterThan(0.2);
    expect(opacity).toBeLessThan(0.8);
    await vi.advanceTimersByTimeAsync(400);
    expect(shown()).toEqual(["wide@1"]);
  });

  it("follows the opacity wanted at each zoom step, without a jump", async () => {
    const { stack, shown, paint, patience } = setup();
    let wanted = 0;
    const opacity = () => Number(shown()[0]?.split("@")[1]);
    stack.fade(() => wanted);
    stack.set([spec("overlay")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("overlay");
    expect(patience.get("https://sky.example/overlay")).toBe("first");
    expect(opacity()).toBe(0);
    for (const step of [0.3, 0.7, 1, 0.4]) {
      const before = opacity();
      wanted = step;
      stack.fade(() => wanted);
      await vi.advanceTimersByTimeAsync(48);
      expect(Math.abs(opacity() - before)).toBeLessThanOrEqual(0.13);
      await vi.advanceTimersByTimeAsync(500);
      expect(opacity()).toBeCloseTo(step, 5);
    }
  });

  it("stays invisible until its first tiles arrive, then fades in", async () => {
    const { stack, shown, paint } = setup();
    stack.set([spec("overlay")]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()).toEqual(["overlay@0"]);
    await paint("overlay");
    expect(shown()).toEqual(["overlay@1"]);
  });

  it("brings back a layer that is still fading out instead of loading it again", async () => {
    const { stack, shown, paint, aladin } = setup();
    stack.set([spec("overlay")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("overlay");
    stack.set([]);
    await vi.advanceTimersByTimeAsync(200);
    stack.set([spec("overlay")]);
    await vi.advanceTimersByTimeAsync(600);
    expect(shown()).toEqual(["overlay@1"]);
    expect(aladin.setOverlayImageLayer).toHaveBeenCalledOnce();
  });

  it("leaves nothing behind when a layer is cancelled while loading", async () => {
    const { stack, boot, shown } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    for (let round = 0; round < 5; round += 1) {
      stack.set([spec("overlay"), spec("own")]);
      await vi.advanceTimersByTimeAsync(round * 7);
      stack.set([spec("own")]);
      await vi.advanceTimersByTimeAsync(round * 5);
    }
    await vi.advanceTimersByTimeAsync(2_000);
    expect(shown()).toEqual(["own@1"]);
  });

  it("keeps a comparison image added by the user on top", async () => {
    const { stack, boot, shown, addForeign, paint } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    await vi.advanceTimersByTimeAsync(200);
    addForeign("comparison");
    stack.set([spec("wide"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");
    expect(shown()).toEqual(["wide@1", "own@1", "comparison@1"]);
  });

  it("reports a failed survey and keeps the background in place", async () => {
    const { stack, boot, shown, onError, paint } = setup(new Set(["https://sky.example/sharp"]));
    stack.adopt(spec("own"));
    boot("https://sky.example/own");
    stack.set([spec("wide"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");
    stack.set([spec("sharp"), spec("own")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(onError).toHaveBeenCalledWith("sharp", expect.any(Error));
    expect(shown()).toContain("wide@1");
  });

  it("discards the opaque survey Aladin substitutes for a failed start", async () => {
    const { stack, boot, shown, onError } = setup();
    stack.adopt(spec("own"));
    boot("https://sky.example/fallback");
    await vi.advanceTimersByTimeAsync(200);
    expect(onError).toHaveBeenCalledWith("own", expect.any(Error));
    expect(shown()).toEqual([]);
  });

  it("removes the first layer even when it is unwanted before it has loaded", async () => {
    const { stack, boot, shown, paint } = setup();
    stack.adopt(spec("own"));
    stack.set([spec("wide")]);
    await vi.advanceTimersByTimeAsync(50);
    boot("https://sky.example/own");
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");
    expect(shown()).toEqual(["wide@1"]);
  });

  it("still orders the other layers when the first one never loads", async () => {
    const { stack, shown, onError, paint } = setup();
    stack.adopt(spec("own"));
    stack.set([spec("overlay"), spec("wide")]);
    await vi.advanceTimersByTimeAsync(500);
    await paint("wide");
    await paint("overlay");
    expect(shown()).toEqual(["wide@1", "overlay@1"]);
    expect(onError).not.toHaveBeenCalled();
  });
});
