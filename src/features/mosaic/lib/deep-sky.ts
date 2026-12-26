import type { DeepSlot } from "../domain/layer-plan";
import { SkyMoc } from "../domain/moc";

export interface DeepSky {
  /** Where each collection was verified: sharper than the background and well placed. */
  coverage: ReadonlyMap<DeepSlot, SkyMoc>;
  /** Parts of these images without any hole. */
  interiors: ReadonlyMap<DeepSlot, SkyMoc>;
  /** Centres of the finest pictures, [right ascension, declination] in degrees. */
  targets: readonly (readonly [number, number])[];
}

/** Collections made of framed pictures, worth visiting one by one. */
const SHOWCASE_SLOTS: ReadonlySet<string> = new Set(["hubble", "webb"]);

let loading: Promise<DeepSky> | null = null;

function readCells(cells: Record<string, number[]>): SkyMoc {
  return SkyMoc.fromCells(
    Object.entries(cells).flatMap(([order, indexes]) =>
      indexes.map((index) => ({ order: Number(order), index })),
    ),
  );
}

/**
 * Coverage written by scripts/deep-sky. It is a separate chunk, downloaded
 * once and only by visitors who zoom in.
 */
export function loadDeepSky(): Promise<DeepSky> {
  loading ??= import("../data/deep-sky.json")
    .then(({ default: catalog }) => ({
      coverage: new Map(
        catalog.surveys.map((survey) => [survey.slot as DeepSlot, readCells(survey.coverage)]),
      ),
      interiors: new Map(
        catalog.surveys.map((survey) => [survey.slot as DeepSlot, readCells(survey.interior)]),
      ),
      targets: catalog.surveys
        .filter((survey) => SHOWCASE_SLOTS.has(survey.slot))
        .flatMap((survey) => survey.targets as [number, number][]),
    }))
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}
