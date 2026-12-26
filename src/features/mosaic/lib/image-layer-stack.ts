import type { AladinApi, AladinImageSurvey, AladinInstance } from "./aladin-lite";
import { awaitHipsMetadata, awaitImageLayerReady } from "./hips-layer-ready";

export interface ImageLayerSpec<Slot extends string> {
  slot: Slot;
  url: string;
  label: string;
  /** The background: replaced at once, when its first tiles are painted. */
  opaque: boolean;
}

export type ImageLayerState = "loading" | "ready" | "failed";

interface AttachedLayer<Slot extends string> {
  spec: ImageLayerSpec<Slot>;
  name: string;
  state: ImageLayerState;
  aborter: AbortController;
  layer?: AladinImageSurvey;
  /** Opacity on screen, which follows the wanted one smoothly. */
  opacity: number;
}

export interface ImageLayerStackOptions<Slot extends string> {
  /** Bottom to top. */
  order: readonly Slot[];
  /**
   * Resolves once a HiPS has tiles to show: all of them for a background, the
   * first ones for a layer that lets the sky underneath show through.
   */
  awaitTiles: (url: string, signal: AbortSignal, wanted: "all" | "first") => Promise<void>;
  onChange: (states: ReadonlyMap<Slot, ImageLayerState>) => void;
  onError: (slot: Slot, reason: unknown) => void;
}

const STARTUP_POLL_MS = 100;
const STARTUP_TIMEOUT_MS = 20_000;
/** Fastest complete fade, for a sudden zoom or a layer that loads late. */
const FADE_DURATION_MS = 500;
const FRAME_MS = 16;

const nextFrame = (callback: () => void) => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(callback);
  else setTimeout(callback, FRAME_MS);
};

let nextStackId = 0;

/**
 * Keeps Aladin's image layers equal to the wanted list.
 *
 * Layers that leave the list fade out, then are really removed: at opacity 0
 * Aladin 3.8.2 keeps downloading their tiles and holding their textures. The
 * background is only dropped once its replacement is painted, so the sky never
 * goes blank.
 */
export function createImageLayerStack<Slot extends string>(
  api: AladinApi,
  aladin: AladinInstance,
  options: ImageLayerStackOptions<Slot>,
) {
  const stackId = ++nextStackId;
  const attached = new Map<Slot, AttachedLayer<Slot>>();
  /** Removed from the list, still fading out. */
  const leaving = new Map<Slot, AttachedLayer<Slot>>();
  let wanted = new Map<Slot, ImageLayerSpec<Slot>>();
  let sequence = 0;
  let disposed = false;
  let opacityOf: (slot: Slot) => number = () => 1;
  let animating = false;
  let lastFrame = 0;
  // Aladin registers a layer asynchronously; one at a time keeps its internal
  // order identical to the order reported by getStackLayers().
  let registration: Promise<void> = Promise.resolve();

  const publish = () => {
    if (disposed) return;
    options.onChange(new Map([...attached].map(([slot, entry]) => [slot, entry.state])));
  };

  const detach = (slot: Slot) => {
    const entry = attached.get(slot);
    if (!entry) return;
    attached.delete(slot);
    entry.aborter.abort();
    aladin.removeImageLayer(entry.name);
  };

  const animate = () => {
    if (disposed) return;
    const now = performance.now();
    const step = (now - lastFrame) / FADE_DURATION_MS;
    lastFrame = now;
    animating = false;
    const follow = (entry: AttachedLayer<Slot>, wantedOpacity: number) => {
      const missing = wantedOpacity - entry.opacity;
      if (missing === 0) return;
      const next =
        Math.abs(missing) <= step ? wantedOpacity : entry.opacity + Math.sign(missing) * step;
      entry.opacity = next;
      entry.layer?.setOpacity(next);
      if (next !== wantedOpacity) animating = true;
    };
    for (const [slot, entry] of attached) {
      if (entry.state === "ready" && !entry.spec.opaque) follow(entry, opacityOf(slot));
    }
    for (const [slot, entry] of [...leaving]) {
      follow(entry, 0);
      if (entry.opacity > 0) continue;
      leaving.delete(slot);
      aladin.removeImageLayer(entry.name);
    }
    if (animating) nextFrame(animate);
  };

  const startFading = () => {
    if (animating || disposed) return;
    animating = true;
    lastFrame = performance.now();
    nextFrame(animate);
  };

  /** A visible layer fades out before it is removed. */
  const leave = (slot: Slot) => {
    const entry = attached.get(slot);
    if (!entry || entry.spec.opaque || entry.state !== "ready" || entry.opacity === 0) {
      detach(slot);
      return;
    }
    attached.delete(slot);
    const previous = leaving.get(slot);
    if (previous) aladin.removeImageLayer(previous.name);
    leaving.set(slot, entry);
    startFading();
  };

  const sortLayers = () => {
    const rank = new Map<string, number>();
    for (const entry of [...attached.values(), ...leaving.values()]) {
      rank.set(entry.name, options.order.indexOf(entry.spec.slot));
    }
    // A layer that never loaded keeps its name in the list but does not exist.
    const current = aladin
      .getStackLayers()
      .filter((name) => aladin.getOverlayImageLayer(name) !== undefined);
    // Layers owned by others (the user's comparison image) stay on top.
    const target = current
      .map((name, position) => ({ name, rank: rank.get(name) ?? options.order.length + position }))
      .sort((left, right) => left.rank - right.rank)
      .map(({ name }) => name);
    for (let position = 0; position < target.length; position += 1) {
      if (current[position] === target[position]) continue;
      const other = current.indexOf(target[position]!);
      aladin.swapImageLayers(current[position]!, current[other]!);
      [current[position], current[other]] = [current[other]!, current[position]!];
    }
  };

  const settle = () => {
    if (disposed) return;
    const backgroundPending = [...wanted.values()].some(
      (spec) => spec.opaque && attached.get(spec.slot)?.state !== "ready",
    );
    for (const [slot, entry] of [...attached]) {
      if (wanted.has(slot)) continue;
      // An opaque background is the only thing that can leave a hole behind.
      if (backgroundPending && entry.spec.opaque && entry.state === "ready") continue;
      leave(slot);
    }
    publish();
  };

  const attach = async (spec: ImageLayerSpec<Slot>) => {
    const entry: AttachedLayer<Slot> = {
      spec,
      name: `sky-map-stack-${stackId}-${spec.slot}-${++sequence}`,
      state: "loading",
      aborter: new AbortController(),
      opacity: 0,
    };
    attached.set(spec.slot, entry);
    const { signal } = entry.aborter;
    const current = () => !disposed && attached.get(spec.slot) === entry;
    try {
      const layer = api.imageHiPS(entry.name, {
        url: spec.url,
        name: spec.label,
        successCallback: () => {
          if (current() && entry.state !== "failed") return;
          // Cancelled while the SDK was registering it. The callback runs just
          // before registration ends, so remove the layer in the next task.
          setTimeout(() => aladin.removeImageLayer(entry.name), 0);
        },
      });
      entry.layer = layer;
      // As an option, Aladin 3.8.2 would read 0 as "not given" and use 1.
      layer.setOpacity(0);
      await awaitHipsMetadata(layer, signal);
      const previous = registration;
      let release!: () => void;
      registration = new Promise((resolve) => (release = resolve));
      try {
        await previous;
        if (!current()) return;
        aladin.setOverlayImageLayer(layer, entry.name);
        // No abort signal: the next layer must wait until this one is settled.
        await awaitImageLayerReady(layer);
        if (current()) sortLayers();
      } finally {
        release();
      }
      if (!current()) return;
      await options.awaitTiles(spec.url, signal, spec.opaque ? "all" : "first");
      if (!current()) return;
      if (spec.opaque) {
        entry.opacity = 1;
        layer.setOpacity(1);
      }
      entry.state = "ready";
      startFading();
    } catch (reason) {
      if (!current()) return;
      entry.state = "failed";
      aladin.removeImageLayer(entry.name);
      options.onError(spec.slot, reason);
    }
    settle();
  };

  return {
    /** Takes over the layer Aladin was started with, instead of loading it twice. */
    adopt(spec: ImageLayerSpec<Slot>) {
      const name = aladin.getStackLayers()[0];
      if (disposed || !name) return;
      const entry: AttachedLayer<Slot> = {
        spec,
        name,
        state: "loading",
        aborter: new AbortController(),
        opacity: 1,
      };
      attached.set(spec.slot, entry);
      const deadline = Date.now() + STARTUP_TIMEOUT_MS;
      const inspect = () => {
        if (disposed) return;
        const layer = aladin.getOverlayImageLayer(name);
        if (!layer && Date.now() < deadline) {
          setTimeout(inspect, STARTUP_POLL_MS);
          return;
        }
        if (attached.get(spec.slot) !== entry) {
          // No longer wanted, but it could not be removed before it existed.
          aladin.removeImageLayer(name);
          return;
        }
        // When its first layer fails, Aladin silently puts opaque DSS2 under
        // the same name. That would hide every survey below this slot.
        if (layer?.url === spec.url) {
          entry.layer = layer;
          entry.state = "ready";
          startFading();
        } else {
          entry.state = "failed";
          aladin.removeImageLayer(name);
          options.onError(spec.slot, new Error("La couche de démarrage n'a pas pu être chargée"));
        }
        settle();
      };
      inspect();
    },
    set(specs: readonly ImageLayerSpec<Slot>[]) {
      if (disposed) return;
      wanted = new Map(specs.map((spec) => [spec.slot, spec]));
      for (const spec of specs) {
        const existing = attached.get(spec.slot);
        if (existing && existing.spec.url === spec.url && existing.state !== "failed") continue;
        detach(spec.slot);
        const returning = leaving.get(spec.slot);
        if (returning?.spec.url === spec.url) {
          // Wanted again before it has faded out: no need to load it again.
          leaving.delete(spec.slot);
          attached.set(spec.slot, returning);
          startFading();
        } else void attach(spec);
      }
      settle();
    },
    /** Sets the opacity wanted for each layer, typically at every zoom step. */
    fade(wantedOpacityOf: (slot: Slot) => number) {
      opacityOf = wantedOpacityOf;
      startFading();
    },
    states(): ReadonlyMap<Slot, ImageLayerState> {
      return new Map([...attached].map(([slot, entry]) => [slot, entry.state]));
    },
    dispose() {
      disposed = true;
      for (const entry of attached.values()) entry.aborter.abort();
      attached.clear();
      leaving.clear();
    },
  };
}
