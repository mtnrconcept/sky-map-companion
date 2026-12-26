import { afterEach, describe, expect, it, vi } from "vitest";
import { hipsServiceUrlForSurvey } from "../domain/hips-surveys";
import type { AladinInstance } from "./aladin-lite";

const DSS2_ID = "CDS/P/DSS2/color";

const sdkMock = vi.hoisted(() => ({
  aladin: vi.fn(),
}));

vi.mock("aladin-lite", () => ({
  default: {
    init: Promise.resolve(),
    aladin: sdkMock.aladin,
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  sdkMock.aladin.mockReset();
});

describe("Aladin Lite bundled loader", () => {
  it("loads the local SDK once and normalizes all-sky survey HiPS URLs", async () => {
    const baseLayer = vi.fn();
    const overlayLayer = vi.fn();
    const aladinInstance = {
      setBaseImageLayer: baseLayer,
      setOverlayImageLayer: overlayLayer,
    } as unknown as AladinInstance;
    sdkMock.aladin.mockReturnValue(aladinInstance);
    vi.stubGlobal("document", {});

    const { loadAladinLite } = await import("./aladin-lite");
    const [first, second] = await Promise.all([loadAladinLite(), loadAladinLite()]);
    expect(second).toBe(first);

    const zoom = { setAttribute: vi.fn(), closest: () => null };
    const element = {
      querySelectorAll: (selector: string) => (selector.includes("zoom-in") ? [zoom] : []),
    } as unknown as HTMLElement;
    const options = {
      survey: DSS2_ID,
      fov: 360,
      projection: "AIT",
      cooFrame: "ICRS",
      showReticle: true,
      showCooGridControl: true,
      showCooGrid: false,
      showSimbadPointerControl: true,
      showContextMenu: true,
      showFullscreenControl: true,
    };
    vi.stubGlobal("HTMLInputElement", class {});
    const viewer = first.aladin(element, options);
    expect(zoom.setAttribute).toHaveBeenCalledWith("aria-label", "Zoom avant");
    const baseUrl = hipsServiceUrlForSurvey(DSS2_ID);
    expect(sdkMock.aladin).toHaveBeenCalledWith(
      element,
      expect.objectContaining({
        ...options,
        survey: undefined,
        surveyUrl: [baseUrl],
        hipsList: expect.arrayContaining([
          { id: baseUrl, url: baseUrl, name: "Fond céleste actif" },
        ]),
      }),
    );

    // The default "P/DSS2/color" is an ID, never a relative browser path.
    // Both user-driven base switches and image overlays are normalized.
    viewer.setBaseImageLayer("P/DSS2/color");
    expect(baseLayer).toHaveBeenCalledWith(baseUrl);
    viewer.setOverlayImageLayer("P/DSS2/color", "reference");
    expect(overlayLayer).toHaveBeenCalledWith(baseUrl, "reference");
    expect(() => viewer.off("zoomChanged")).not.toThrow();
  });

  it("swaps layers without reloading them and releases the viewer", async () => {
    const swapLayers = vi.fn();
    const loseContext = vi.fn();
    const view = {
      swapLayers,
      redrawClbk: vi.fn(),
      imageCanvas: { getContext: () => ({ getExtension: () => ({ loseContext }) }) },
    };
    sdkMock.aladin.mockReturnValue({
      setBaseImageLayer: vi.fn(),
      setOverlayImageLayer: vi.fn(),
      view,
    });
    vi.stubGlobal("document", {});
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => callback());
    const { loadAladinLite, releaseAladin } = await import("./aladin-lite");
    const api = await loadAladinLite();
    const element = {
      replaceChildren: vi.fn(),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    const viewer = api.aladin(element, { survey: DSS2_ID } as never);

    viewer.swapImageLayers("a", "b");
    expect(swapLayers).toHaveBeenCalledWith("a", "b");

    const renderLoop = view.redrawClbk;
    releaseAladin(viewer, element);
    view.redrawClbk();
    expect(renderLoop).not.toHaveBeenCalled();
    expect(element.replaceChildren).toHaveBeenCalled();
    expect(loseContext).toHaveBeenCalledOnce();
  });
});
