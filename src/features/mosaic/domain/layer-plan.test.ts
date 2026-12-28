import { describe, expect, it } from "vitest";
import {
  DEEP_FADE,
  deepSkyNeeded,
  opacityAt,
  planLayers,
  type LayerPlan,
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

function fullPlan(view: SkyView, input: Partial<LayerPlanInput> = {}): LayerPlan {
  return planLayers({
    view,
    coverage: new Map(),
    interiors: new Map(),
    current: new Set(),
    unavailable: new Set(),
    skyMapVisible: false,
    deepImagesVisible: true,
    // Most cases below are about the other layers.
    sharpeningVisible: false,
    refinements: new Set(),
    ...input,
  });
}

const plan = (...input: Parameters<typeof fullPlan>): LayerSlot[] => fullPlan(...input).layers;
/** A browser that cannot lay the images over each other shows them one by one. */
const old: Partial<LayerPlanInput> = { unavailable: new Set<LayerSlot>(["deep"]) };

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
  it("keeps DSS2 everywhere and at every zoom, so stars never move", () => {
    for (const fov of [360, 30, 3, 0.3, 0.05, 0.02]) {
      for (const dec of [60, 0, -60]) expect(plan(viewAt(95, dec, fov))).toEqual(["dss2"]);
    }
  });

  it("adds the deep images only where they exist and from the zoom where they fade in", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([["space", footprintAt(150, 2, 0.02)]]);
    expect(plan(viewAt(150, 2, 0.05), { coverage })).toEqual(["dss2", "deep"]);
    expect(plan(viewAt(150, 2, 0.6), { coverage })).toEqual(["dss2", "deep"]);
    expect(plan(viewAt(150, 2, 0.8), { coverage })).toEqual(["dss2"]);
    // A small step back does not make them blink.
    const current = new Set<LayerSlot>(["deep"]);
    expect(plan(viewAt(150, 2, 0.8), { coverage, current })).toEqual(["dss2", "deep"]);
    expect(plan(viewAt(150, 2, 5), { coverage })).toEqual(["dss2"]);
    expect(plan(viewAt(200, 2, 0.05), { coverage })).toEqual(["dss2"]);
  });

  it("puts all the deep images in one layer, so that they fade in as one image", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["space", wholeSky],
      ["euclid-south", wholeSky],
    ]);
    const view = viewAt(150, 2, 0.1);
    expect(fullPlan(view, { coverage })).toEqual({
      layers: ["dss2", "deep"],
      deepImages: ["euclid-south", "space"],
    });
    expect(fullPlan(view, { coverage, ...old })).toEqual({
      layers: ["dss2", "euclid-south", "space"],
      deepImages: ["euclid-south", "space"],
    });
  });

  it("skips the images hidden under a deep image without any hole", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["space", wholeSky],
      ["cosmos-web", wholeSky],
      ["euclid-dr1", wholeSky],
    ]);
    const view = viewAt(150, 2, 0.04);
    const interiors = new Map([["cosmos-web" as const, wholeSky]]);
    const all = { coverage, sharpeningVisible: true };
    expect(fullPlan(view, all)).toEqual({
      layers: ["dss2", "dss2-sharp", "deep"],
      deepImages: ["euclid-dr1", "cosmos-web", "space"],
    });
    expect(fullPlan(view, { ...all, interiors })).toEqual({
      layers: ["dss2", "deep"],
      deepImages: ["cosmos-web", "space"],
    });
    expect(plan(view, { ...all, ...old, interiors })).toEqual(["dss2", "cosmos-web", "space"]);
    // While it fades in, what is underneath is still visible.
    expect(fullPlan(viewAt(150, 2, 0.4), { ...all, interiors })).toEqual({
      layers: ["dss2", "deep"],
      deepImages: ["euclid-dr1", "cosmos-web", "space"],
    });
    expect(plan(view, { coverage, deepImagesVisible: false })).toEqual(["dss2"]);
    // A hole anywhere on screen lets the image underneath show through.
    const partial = new Map([["space" as const, footprintAt(150, 2, 0.01)]]);
    expect(fullPlan(view, { coverage, interiors: partial }).deepImages).toHaveLength(3);
  });

  it("adds the sharpened detail from the zoom where DSS2 becomes blurred", () => {
    const sharpeningVisible = true;
    expect(plan(viewAt(95, 10, 0.3), { sharpeningVisible })).toEqual(["dss2"]);
    expect(plan(viewAt(95, 10, 0.15), { sharpeningVisible })).toEqual(["dss2", "dss2-sharp"]);
    expect(plan(viewAt(95, 10, 0.15))).toEqual(["dss2"]);
  });

  it("shows a whole nebula, not only its details", () => {
    // Field of the Horsehead picture, 8.6 arcminutes, on a map 900 pixels wide.
    expect(opacityAt("deep", (8.6 * 60) / 900)).toBe(1);
    // Twice as far, it is already clearly there.
    expect(opacityAt("deep", (17.2 * 60) / 900)).toBeGreaterThan(0.6);
  });

  it("raises the opacity steadily with the zoom", () => {
    expect(opacityAt("dss2", 100)).toBe(1);
    expect(opacityAt("sky-map", 100)).toBe(1);
    expect(opacityAt("deep", DEEP_FADE.from)).toBe(0);
    expect(opacityAt("deep", DEEP_FADE.to)).toBeCloseTo(1, 10);
    expect(opacityAt("deep", 5)).toBe(0);
    expect(opacityAt("deep", 0.01)).toBe(1);
    // Zoom steps of 10 %: no step adds more than a sixth.
    let previous = 0;
    for (let scale = DEEP_FADE.from; scale > DEEP_FADE.to; scale /= 1.1) {
      const opacity = opacityAt("deep", scale);
      expect(opacity).toBeGreaterThanOrEqual(previous);
      expect(opacity - previous).toBeLessThan(1 / 6);
      previous = opacity;
    }
  });

  it("leaves out a survey whose server is down", () => {
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["space", wholeSky],
      ["cosmos-web", wholeSky],
    ]);
    const unavailable = new Set<LayerSlot>(["deep", "space"]);
    expect(plan(viewAt(95, 10, 0.05), { coverage, unavailable })).toEqual(["dss2", "cosmos-web"]);
  });

  it("puts the Gaia map in the background only where DSS2 cannot be shown", () => {
    const unavailable = new Set<LayerSlot>(["dss2"]);
    for (const fov of [180, 5, 0.05])
      expect(plan(viewAt(95, 10, fov), { unavailable })).toEqual(["gaia"]);
    expect(plan(viewAt(95, 10, 5), { unavailable: new Set<LayerSlot>(["gaia"]) })).toEqual([
      "dss2",
    ]);
  });

  it("shows Sky Map publications only on request", () => {
    const refinements = new Set<LayerSlot>(["sky-map-standard", "sky-map-deep"]);
    const coverage = new Map<LayerSlot, SkyMoc>([
      ["sky-map-standard", footprintAt(95, 10)],
      ["sky-map-deep", footprintAt(200, 10)],
    ]);
    const view = viewAt(95, 10, 0.5);
    expect(plan(view, { refinements, coverage })).toEqual(["dss2"]);
    expect(plan(view, { refinements, coverage, skyMapVisible: true })).toEqual([
      "dss2",
      "sky-map",
      "sky-map-standard",
    ]);
    expect(plan(view, { refinements, skyMapVisible: true })).toContain("sky-map-deep");
  });

  it("downloads coverage only when it can matter", () => {
    expect(deepSkyNeeded(viewAt(180, 0, 360))).toBe(false);
    expect(deepSkyNeeded(viewAt(95, 10, 5))).toBe(false);
    expect(deepSkyNeeded(viewAt(95, 10, 0.5))).toBe(true);
  });
});
