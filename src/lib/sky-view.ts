import { DEG, RAD } from "@/lib/astro";

/** Direction dans le ciel : est, nord, haut. */
export type Direction = readonly [number, number, number];
export type Point = readonly [number, number];

/** Ce que montre la carte : centre et champ vertical, en degrés. */
export interface View {
  az: number;
  alt: number;
  fov: number;
}

export const MIN_FOV = 4;
export const MAX_FOV = 150;
const MIN_ALT = -80;
const MAX_ALT = 89;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const wrap = (angle: number) => ((angle % 360) + 360) % 360;
const turn = (from: number, to: number) => wrap(to - from + 180) - 180;

export function normalizeView({ az, alt, fov }: View): View {
  return { az: wrap(az), alt: clamp(alt, MIN_ALT, MAX_ALT), fov: clamp(fov, MIN_FOV, MAX_FOV) };
}

export function directionOf(alt: number, az: number): Direction {
  const horizontal = Math.cos(alt * DEG);
  return [horizontal * Math.sin(az * DEG), horizontal * Math.cos(az * DEG), Math.sin(alt * DEG)];
}

export function altAzOf([east, north, up]: Direction): { alt: number; az: number } {
  return {
    alt: Math.asin(clamp(up, -1, 1)) * RAD,
    az: wrap(Math.atan2(east, north) * RAD),
  };
}

export interface Projector {
  /** Position à l'écran, ou null derrière l'observateur. */
  project(direction: Direction): Point | null;
  unproject(x: number, y: number): Direction;
  /** Cercle de l'horizon à l'écran ; `skyInside` : le ciel est à l'intérieur. */
  horizon: { x: number; y: number; radius: number; skyInside: boolean };
}

/** Projection stéréographique : les constellations gardent leur forme jusqu'aux bords. */
export function createProjector(view: View, width: number, height: number): Projector {
  const a = view.alt * DEG;
  const az = view.az * DEG;
  const center = directionOf(view.alt, view.az);
  const right: Direction = [Math.cos(az), -Math.sin(az), 0];
  const up: Direction = [-Math.sin(a) * Math.sin(az), -Math.sin(a) * Math.cos(az), Math.cos(a)];
  const scale = height / (4 * Math.tan((view.fov * DEG) / 4));
  const cx = width / 2;
  const cy = height / 2;
  const dot = (p: Direction, q: Direction) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

  // Pile à l'horizontale le cercle devient une droite ; un dixième de degré suffit à l'éviter.
  const tilt = (Math.abs(view.alt) < 0.1 ? 0.1 * (view.alt < 0 ? -1 : 1) : view.alt) * DEG;

  return {
    project(direction) {
      const depth = dot(direction, center);
      if (depth < -0.6) return null;
      const k = (2 / (1 + depth)) * scale;
      return [cx + dot(direction, right) * k, cy - dot(direction, up) * k];
    },
    unproject(x, y) {
      const X = (x - cx) / scale;
      const Y = (cy - y) / scale;
      const r = Math.hypot(X, Y);
      if (r === 0) return center;
      const theta = 2 * Math.atan(r / 2);
      const side = Math.sin(theta) / r;
      const forward = Math.cos(theta);
      const axis = (i: 0 | 1 | 2) => forward * center[i] + side * (X * right[i] + Y * up[i]);
      return [axis(0), axis(1), axis(2)];
    },
    horizon: {
      x: cx,
      y: cy - (2 / Math.tan(tilt)) * scale,
      radius: Math.abs(2 / Math.sin(tilt)) * scale,
      skyInside: tilt > 0,
    },
  };
}

/** Déplace la vue pour que le ciel suive le doigt ou la souris. */
export function panView(view: View, dx: number, dy: number, height: number): View {
  const degreesPerPixel = (4 * Math.tan((view.fov * DEG) / 4) * RAD) / height;
  // Près du zénith, un même déplacement balaie bien plus d'azimut.
  const horizontal = Math.max(0.15, Math.cos(view.alt * DEG));
  return normalizeView({
    ...view,
    az: view.az - (dx * degreesPerPixel) / horizontal,
    alt: view.alt + dy * degreesPerPixel,
  });
}

/** Zoome vers un point de l'écran ; `factor` < 1 resserre le champ. */
export function zoomView(
  view: View,
  factor: number,
  at: { x: number; y: number },
  width: number,
  height: number,
): View {
  const fov = clamp(view.fov * factor, MIN_FOV, MAX_FOV);
  if (fov === view.fov) return view;
  const pointed = altAzOf(createProjector(view, width, height).unproject(at.x, at.y));
  const pull = 1 - fov / view.fov;
  return normalizeView({
    fov,
    az: view.az + turn(view.az, pointed.az) * pull,
    alt: view.alt + (pointed.alt - view.alt) * pull,
  });
}
