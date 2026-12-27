import { describe, expect, test } from "vitest";
import {
  altAzOf,
  createProjector,
  directionOf,
  MAX_FOV,
  MIN_FOV,
  normalizeView,
  panView,
  zoomView,
} from "./sky-view";

const W = 1000;
const H = 600;

describe("projection", () => {
  test("le centre de la vue est au centre de l'écran, l'est à droite du sud à gauche", () => {
    const south = createProjector({ az: 180, alt: 35, fov: 100 }, W, H);
    const center = south.project(directionOf(35, 180))!;
    expect(center[0]).toBeCloseTo(W / 2);
    expect(center[1]).toBeCloseTo(H / 2);
    // Face au sud, l'est est à gauche.
    expect(south.project(directionOf(35, 150))![0]).toBeLessThan(W / 2);
    expect(south.project(directionOf(60, 180))![1]).toBeLessThan(H / 2);
  });

  test("le champ vertical annoncé est celui affiché", () => {
    const view = createProjector({ az: 0, alt: 0, fov: 80 }, W, H);
    expect(view.project(directionOf(40, 0))![1]).toBeCloseTo(0);
    expect(view.project(directionOf(-40, 0))![1]).toBeCloseTo(H);
  });

  test("unproject est l'inverse de project", () => {
    const view = createProjector({ az: 210, alt: 55, fov: 90 }, W, H);
    for (const [alt, az] of [
      [10, 180],
      [80, 30],
      [55, 210],
      [-5, 240],
    ] as const) {
      const [x, y] = view.project(directionOf(alt, az))!;
      const back = altAzOf(view.unproject(x, y));
      expect(back.alt).toBeCloseTo(alt, 6);
      expect(back.az).toBeCloseTo(az, 6);
    }
  });

  test.each([35, 0, -20, 80])("cercle d'horizon exact à %s° de hauteur", (alt) => {
    const view = createProjector({ az: 120, alt, fov: 100 }, W, H);
    const { x, y, radius, skyInside } = view.horizon;
    const inside = (altitude: number, az: number) => {
      const [px, py] = view.project(directionOf(altitude, az))!;
      return Math.hypot(px - x, py - y) < radius;
    };
    for (const az of [80, 120, 160]) {
      expect(inside(3, az)).toBe(skyInside);
      expect(inside(-3, az)).toBe(!skyInside);
    }
  });
});

describe("gestes", () => {
  const view = { az: 180, alt: 35, fov: 60 };

  test("glisser vers la droite montre ce qui était à gauche", () => {
    const moved = panView(view, 100, 0, H);
    expect(moved.az).toBeLessThan(180);
    expect(panView(view, 0, 100, H).alt).toBeGreaterThan(35);
  });

  test("le point saisi reste sous le doigt, même haut dans le ciel", () => {
    for (const alt of [10, 35, 65]) {
      const start = { az: 180, alt, fov: 60 };
      const grabbed = createProjector(start, W, H).unproject(W / 2, H / 2);
      const after = createProjector(panView(start, 30, 0, H), W, H).project(grabbed)!;
      expect(Math.abs(after[0] - (W / 2 + 30))).toBeLessThan(2);
    }
  });

  test("zoomer garde le point visé presque sur place et respecte les limites", () => {
    const at = { x: 700, y: 200 };
    const pointed = createProjector(view, W, H).unproject(at.x, at.y);
    const zoomed = zoomView(view, 0.8, at, W, H);
    const [x, y] = createProjector(zoomed, W, H).project(pointed)!;
    expect(Math.hypot(x - at.x, y - at.y)).toBeLessThan(25);
    expect(zoomView(view, 1e-6, at, W, H).fov).toBe(MIN_FOV);
    expect(zoomView(view, 1e6, at, W, H).fov).toBe(MAX_FOV);
  });

  test("normalizeView ramène l'azimut dans le tour et borne la hauteur", () => {
    expect(normalizeView({ az: -10, alt: 120, fov: 500 })).toEqual({
      az: 350,
      alt: 89,
      fov: MAX_FOV,
    });
  });
});
