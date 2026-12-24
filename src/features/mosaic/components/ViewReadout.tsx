import { useSyncExternalStore } from "react";
import type { ViewReadoutStore } from "../lib/view-readout-store";

export function ViewReadout({ store }: { store: ViewReadoutStore }) {
  const { ra, dec, fovDeg } = useSyncExternalStore(store.subscribe, store.get, store.get);
  return (
    <span>
      RA {ra.toFixed(5)}° · Dec {dec.toFixed(5)}° · champ {fovDeg.toFixed(3)}°
    </span>
  );
}
