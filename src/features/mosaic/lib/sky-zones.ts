import { mocJson, type SkyMoc } from "../domain/moc";
import type { AladinApi, AladinInstance } from "./aladin-lite";

/** Finer borders would multiply the drawn cells without being visible. */
const MAX_ZONE_ORDER = 10;
const ZONE_OPACITY = 0.35;

/** Tints a part of the sky. Returns the function that removes it. */
export function drawSkyZones(
  api: AladinApi,
  aladin: AladinInstance,
  zones: SkyMoc,
  options: { name: string; color: string },
): () => void {
  const layer = api.MOCFromJSON(mocJson(zones.toCells(MAX_ZONE_ORDER)), {
    ...options,
    opacity: ZONE_OPACITY,
    fill: true,
  });
  aladin.addMOC(layer);
  return () => aladin.removeOverlay(layer);
}
