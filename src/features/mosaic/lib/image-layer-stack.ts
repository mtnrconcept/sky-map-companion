import type { AladinApi, AladinImageSurvey, AladinInstance } from "./aladin-lite";
import { awaitHipsMetadata, awaitImageLayerReady } from "./hips-layer-ready";

export interface ImageLayerSpec<Slot extends string> {
  slot: Slot;
  url: string;
  label: string;
  /** Opaque JPEG surveys stay hidden until painted, so they never flash black. */
  opaque: boolean;
}

export type ImageLayerState = "loading" | "ready" | "failed";

interface AttachedLayer<Slot extends string> {
  spec: ImageLayerSpec<Slot>;
  name: string;
  state: ImageLayerState;
  aborter: AbortController;
  layer?: AladinImageSurvey;
}

export interface ImageLayerStackOptions<Slot extends string> {
  /** Bottom to top. */
  order: readonly Slot[];
  /** Resolves once the first tiles of a HiPS have been received. */
  awaitTiles: (url: string, signal: AbortSignal) => Promise<void>;
  onChange: (states: ReadonlyMap<Slot, ImageLayerState>) => void;
  onError: (slot: Slot, reason: unknown) => void;
}

const STARTUP_POLL_MS = 100;
const STARTUP_TIMEOUT_MS = 20_000;

let nextStackId = 0;

/**
 * Keeps Aladin's image layers equal to the wanted list.
 *
 * Layers that leave the list are really removed: at opacity 0 Aladin 3.8.2
 * keeps downloading their tiles and holding their textures. A layer is only
 * dropped once its replacement is painted, so the sky never goes blank.
 */
export function createImageLayerStack<Slot extends string>(
  api: AladinApi,
  aladin: AladinInstance,
  options: ImageLayerStackOptions<Slot>,
) {
  const stackId = ++nextStackId;
  const attached = new Map<Slot, AttachedLayer<Slot>>();
  let wanted = new Map<Slot, ImageLayerSpec<Slot>>();
  let sequence = 0;
  let disposed = false;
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

  const sortLayers = () => {
    const rank = new Map<string, number>();
    for (const entry of attached.values()) {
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
      detach(slot);
    }
    publish();
  };

  const attach = async (spec: ImageLayerSpec<Slot>) => {
    const entry: AttachedLayer<Slot> = {
      spec,
      name: `sky-map-stack-${stackId}-${spec.slot}-${++sequence}`,
      state: "loading",
      aborter: new AbortController(),
    };
    attached.set(spec.slot, entry);
    const { signal } = entry.aborter;
    const current = () => !disposed && attached.get(spec.slot) === entry;
    try {
      const layer = api.imageHiPS(entry.name, {
        url: spec.url,
        name: spec.label,
        opacity: spec.opaque ? 0 : 1,
        successCallback: () => {
          if (current() && entry.state !== "failed") return;
          // Cancelled while the SDK was registering it. The callback runs just
          // before registration ends, so remove the layer in the next task.
          setTimeout(() => aladin.removeImageLayer(entry.name), 0);
        },
      });
      entry.layer = layer;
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
      if (spec.opaque) {
        await options.awaitTiles(spec.url, signal);
        if (!current()) return;
        layer.setOpacity(1);
      }
      entry.state = "ready";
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
        if (layer?.url === spec.url) entry.state = "ready";
        else {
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
        void attach(spec);
      }
      settle();
    },
    states(): ReadonlyMap<Slot, ImageLayerState> {
      return new Map([...attached].map(([slot, entry]) => [slot, entry.state]));
    },
    dispose() {
      disposed = true;
      for (const entry of attached.values()) entry.aborter.abort();
      attached.clear();
    },
  };
}
