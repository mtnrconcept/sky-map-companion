import { describe, expect, it } from "vitest";
import {
  deepSkyNeeded,
  desiFootprintNeeded,
  planLayers,
  type LayerPlanInput,
  type LayerSlot,
} from "./layer-plan";
import { SkyMoc } from "./moc";
import { cellsInView, viewCoverage, VIEW_GRID_SIDE, type SkyView } from "./view-cells";

const SCREEN_PX = 1_000;

function viewAt(ra: number, dec: number, fovDeg: number): SkyView {
  const steps = Array.from(
    { length: VIEW_GRID_SIDE },
    (_, step) => (step / (VIEW_GRID_SIDE - 1) - 0.5) * fovDeg,
  );
  const points =
    fovDeg > 60
      ? []
      : steps.flatMap((dy) =>
          steps.map((dx) => {
            const y = dec + dy;
            return Math.abs(y) > 90
              ? undefined
              : ([ra + dx / Math.max(0.05, Math.cos((y * Math.PI) / 180)), y] as const);
          }),
        );
  return { points, fovDeg, pixelScaleArcsec: (fovDeg * 3_600) / SCREEN_PX };
}

function footprintAt(ra: number, dec: number, fovDeg = 0.05): SkyMoc {
  return SkyMoc.fromCells(cellsInView(viewAt(ra, dec, fovDeg)));
}

const wholeSky = SkyMoc.fromCells([]).complement();

function plan(view: SkyView, input: Partial<LayerPlanInput> = {}): LayerSlot[] {
  return planLayers({
    view,
    coverage: new Map([["desi", wholeSky]]),
    interiors: new Map(),
    current: new Set(),
    unavailable: new Set(),
    skyMapVisible: false,
    refinements: new Set(),
    ...input,
  });
}

describe("cells in view", () => {
  it("finds a tiny footprint anywhere on the screen", () => {
    const view = viewAt(150, 2, 1);
    for (const [ra, dec] of [
      [150, 2],
      [150.43, 2.41],
      [149.61, 1.57],
    ] as const) {
      expect(viewCoverage(footprintAt(ra, dec, 0.01), view)).toBe("partial");
    }
    expect(viewCoverage(footprintAt(150, 6), view)).toBe("none");
    expect(viewCoverage(wholeSky, view)).toBe("full");
  });

  it("never reports full coverage when part of the screen is outside the sky", () => {
    const view = viewAt(0, 89.8, 1);
    expect(view.points).toContain(undefined);
    expect(viewCoverage(wholeSky, view)).toBe("partial");
  });
});

describe("layers on screen", () => {
  it("keeps the same background at every close zoom level, so stars never move", () => {
    for (const fov of [30, 10, 3, 1, 0.3, 0.1, 0.02]) {
      expect(plan(viewAt(95, 10, fov))).toEqual(["pan-starrs"]);
    }
    for (const fov of [1, 0.3, 0.1, 0.02]) {
      expect(plan(viewAt(95, -60, fov))).toEqual(["dss2", "desi"]);
    }
  });

  it("uses the all-sky survey for wide views and south of Pan-STARRS", () => {
    expect(plan(viewAt(180, 0, 360))).toEqual(["dss2"]);
    expect(plan(viewAt(95, -60, 40))).toEqual(["dss2"]);
    // One corner beyond −30° is enough: Pan-STARRS would be black there.
    expect(plan(viewAt(95, -29.5, 2))[0]).toBe("dss2");
  });

  it("does not flicker around a zoom limit", () => {
    const view = viewAt(95, 10, 50);
    expect(plan(view)[0]).toBe("dss2");
    expect(plan(view, { current: new Set(["pan-starrs"]) })[0]).toBe("pan-starrs");
  });

  it("adds a deep image only where it exists and once the background has no more detail", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([["webb", footprintAt(150, 2, 0.02)]]);
    expect(plan(viewAt(150, 2, 0.05), { coverage })).toEqual(["pan-starrs", "webb"]);
    expect(plan(viewAt(150, 2, 0.1), { coverage })).toEqual(["pan-starrs"]);
    expect(plan(viewAt(150, 2, 5), { coverage })).toEqual(["pan-starrs"]);
    expect(plan(viewAt(200, 2, 0.05), { coverage })).toEqual(["pan-starrs"]);
  });

  it("skips the images hidden under a deep image without any hole", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["webb", wholeSky],
      ["hubble", wholeSky],
      ["euclid-dr1", wholeSky],
    ]);
    const view = viewAt(150, 2, 0.05);
    expect(plan(view, { coverage })).toEqual(["pan-starrs", "euclid-dr1", "hubble", "webb"]);
    expect(plan(view, { coverage, interiors: new Map([["hubble", wholeSky]]) })).toEqual([
      "pan-starrs",
      "hubble",
      "webb",
    ]);
    // A hole anywhere on screen lets the image underneath show through.
    const partial = new Map([["webb" as const, footprintAt(150, 2, 0.01)]]);
    expect(plan(view, { coverage, interiors: partial })).toHaveLength(4);
  });

  it("falls back when a survey server is down", () => {
    expect(plan(viewAt(95, 10, 1), { unavailable: new Set(["pan-starrs"]) })).toEqual([
      "dss2",
      "desi",
    ]);
  });

  it("shows Sky Map publications only on request", () => {
    const refinements = new Set<LayerSlot>(["sky-map-standard", "sky-map-deep"]);
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["sky-map-standard", footprintAt(95, 10)],
      ["sky-map-deep", footprintAt(200, 10)],
    ]);
    const view = viewAt(95, 10, 0.5);
    expect(plan(view, { refinements, coverage })).toEqual(["pan-starrs"]);
    expect(plan(view, { refinements, coverage, skyMapVisible: true })).toEqual([
      "pan-starrs",
      "sky-map",
      "sky-map-standard",
    ]);
    expect(plan(view, { refinements, skyMapVisible: true })).toContain("sky-map-deep");
  });

  it("downloads coverage only when it can matter", () => {
    expect(desiFootprintNeeded(viewAt(95, 10, 5))).toBe(false);
    expect(desiFootprintNeeded(viewAt(95, -60, 5))).toBe(true);
    expect(deepSkyNeeded(viewAt(180, 0, 360))).toBe(false);
    expect(deepSkyNeeded(viewAt(95, 10, 5))).toBe(false);
    expect(deepSkyNeeded(viewAt(95, 10, 0.5))).toBe(true);
  });
});
