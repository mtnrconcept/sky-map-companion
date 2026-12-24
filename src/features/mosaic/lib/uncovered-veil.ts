import { mocJson, type SkyMoc } from "../domain/moc";
import type { AladinApi, AladinInstance } from "./aladin-lite";

/** Finer borders would multiply the drawn cells without being visible. */
const VEIL_MAX_ORDER = 9;
const VEIL_COLOR = "#b91c1c";
const VEIL_OPACITY = 0.35;

/** Tints the sky Sky Map has not photographed yet. Returns the removal function. */
export function drawUncoveredVeil(
  api: AladinApi,
  aladin: AladinInstance,
  coverage: SkyMoc,
): () => void {
  const veil = api.MOCFromJSON(mocJson(coverage.complement().toCells(VEIL_MAX_ORDER)), {
    name: "Zones à observer",
    color: VEIL_COLOR,
    opacity: VEIL_OPACITY,
    fill: true,
  });
  aladin.addMOC(veil);
  return () => aladin.removeOverlay(veil);
}
