export interface ViewPosition {
  ra: number;
  dec: number;
  fovDeg: number;
}

export interface ViewReadoutStore {
  get(): ViewPosition;
  set(change: Partial<ViewPosition>): void;
  subscribe(listener: () => void): () => void;
}

/** Holds the live position outside React, so panning only redraws one line of text. */
export function createViewReadoutStore(initial: ViewPosition): ViewReadoutStore {
  let position = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => position,
    set(change) {
      position = { ...position, ...change };
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
