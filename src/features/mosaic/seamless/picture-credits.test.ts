import { describe, expect, it } from "vitest";
import type { SkyView } from "../domain/view-cells";
import type { Blend, Picture } from "./blend-file";
import { frameOf } from "./frame";
import { creditOf, creditsInView } from "./picture-credits";

const picture = (site: string, id: string): Picture => ({
  site,
  id,
  title: `Title of ${id}`,
  credit: "NASA, ESA",
  scale: 0.05,
  size: [4000, 4000],
  halving: "stretched",
  across: [0.5, -0.5, 0],
  down: [0.5, 0, -0.5],
});

const blend = (item: Picture | null, ra: number, half: number, opacity = 1): Blend => ({
  slot: "space",
  frame: frameOf(ra, 20, half),
  alpha: { columns: 2, rows: 2, values: new Float32Array(4).fill(opacity) },
  box: [-1, -1, 1, 1],
  grid: { columns: 2, rows: 2, values: new Float32Array(24) },
  picture: item,
});

const view = (ra: number, fovDeg: number): SkyView => ({
  points: Array.from({ length: 81 }, (_, i): [number, number] => [
    ra + (((i % 9) / 8 - 0.5) * fovDeg) / Math.cos((20 * Math.PI) / 180),
    20 + (Math.floor(i / 9) / 8 - 0.5) * fovDeg,
  ]),
  pixelScaleArcsec: 0.2,
  fovDeg,
});

describe("credits of the pictures on screen", () => {
  it("links to the page of the agency", () => {
    expect(creditOf(picture("eso", "eso1625a")).url).toBe(
      "https://www.eso.org/public/images/eso1625a/",
    );
    expect(creditOf(picture("esahubble", "heic0601a"))).toEqual({
      key: "esahubble/heic0601a",
      title: "Title of heic0601a",
      credit: "NASA, ESA",
      url: "https://esahubble.org/images/heic0601a/",
    });
  });

  it("lists the pictures that are really visible, the widest first", () => {
    const blends = [
      blend(picture("esahubble", "small"), 150, 0.01),
      blend(picture("eso", "wide"), 150, 0.2),
      blend(picture("esawebb", "elsewhere"), 151, 0.05),
      blend(picture("noirlab", "faded"), 150, 0.2, 0.1),
      blend(null, 150, 0.2),
    ];
    expect(creditsInView(view(150, 0.05), blends).map(({ key }) => key)).toEqual([
      "eso/wide",
      "esahubble/small",
    ]);
    expect(creditsInView(view(10, 0.05), blends)).toEqual([]);
  });

  it("credits a mosaic cut into parts once, for all that it shows", () => {
    const mosaic = picture("esahubble", "mosaic");
    const blends = [
      blend(picture("eso", "middle"), 150, 0.02),
      blend(mosaic, 149.98, 0.018),
      blend(mosaic, 150.02, 0.018),
    ];
    expect(creditsInView(view(150, 0.08), blends).map(({ key }) => key)).toEqual([
      "esahubble/mosaic",
      "eso/middle",
    ]);
  });
});
