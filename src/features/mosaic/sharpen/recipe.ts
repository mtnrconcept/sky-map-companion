import { measureOffset, type Offset } from "./align";
import { blockMean, blockMedian, dilate, enlarge, gaussian, median, opening } from "./filters";

/**
 * A sharper DSS2, with the look of DSS2.
 *
 * DSS2 has the beautiful nebulae but blurred stars: its photographic plates
 * resolve 2 to 3 arcseconds. Pan-STARRS has fine stars but spoils nebulae and
 * bright cores. Each one gives what it does best:
 *   1. DSS2 is moved to the exact place given by the stars of Pan-STARRS;
 *   2. its blurred stars are erased, its nebulae and colours stay;
 *   3. the stars of Pan-STARRS are placed there instead;
 *   4. galaxies and nebulae receive its fine relief, never its colours.
 *
 * A "plate" is one DSS2 tile of the deepest order (0.8 arcsec per pixel) with
 * a margin taken from its neighbours, so that no filter sees a border.
 */
export const TILE_SIZE = 512;
export const PLATE_MARGIN = 32;
export const PLATE_SIZE = TILE_SIZE + 2 * PLATE_MARGIN;

/** Red, green and blue planes, 0 to 255. */
export type Planes = readonly [Float32Array, Float32Array, Float32Array];

const BACKGROUND_BLOCK = 4;
const NOISE_BLOCK = 16;
const ENCLOSURE_FLOOR = 120;
const DARKEST_RELIEF = 0.3;

export interface Plate {
  /** DSS2 at its exact place. */
  original: Planes;
  /** DSS2 without the stars that Pan-STARRS shows better. */
  starless: Planes;
  /** Sky level of Pan-STARRS, on blocks of 4 pixels. */
  level: Planes;
  /** Noise of Pan-STARRS, on blocks of 16 pixels. */
  noise: Float32Array;
  /** Pan-STARRS luminance at the resolution of DSS2. */
  blurred: Float32Array;
  /** 1 where Pan-STARRS is unusable. */
  defects: Float32Array;
  /**
   * Tones of the nebula seen by Pan-STARRS, only where they are needed, and how
   * far its finest details can be trusted.
   */
  tone?: { base: Float32Array; fine: Float32Array; trust: Float32Array };
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

function luminance([red, green, blue]: Planes): Float32Array {
  const result = new Float32Array(red.length);
  for (let i = 0; i < result.length; i += 1) result[i] = (red[i]! + green[i]! + blue[i]!) / 3;
  return result;
}

function mapPlanes(planes: Planes, transform: (plane: Float32Array) => Float32Array): Planes {
  return [transform(planes[0]), transform(planes[1]), transform(planes[2])];
}

/** Always measured on the same 512 pixels, so every order moves alike. */
export function alignmentOf(dss2: Planes, panStarrs: Planes): Offset | null {
  const size = Math.sqrt(dss2[0].length);
  const margin = (size - TILE_SIZE) / 2;
  const centre = (planes: Planes) => {
    const light = luminance(planes);
    if (margin === 0) return light;
    const result = new Float32Array(TILE_SIZE * TILE_SIZE);
    for (let y = 0; y < TILE_SIZE; y += 1) {
      const start = (y + margin) * size + margin;
      result.set(light.subarray(start, start + TILE_SIZE), y * TILE_SIZE);
    }
    return result;
  };
  return measureOffset(centre(dss2), centre(panStarrs), TILE_SIZE);
}

export function move(planes: Planes, offset: Offset | null): Planes {
  if (!offset) return planes;
  const size = Math.sqrt(planes[0].length);
  return mapPlanes(planes, (plane) => enlarge(plane, size, offset, 1, size, true));
}

/** Saturated in one colour and empty in another, or no data at all. */
function isDefect([red, green, blue]: Planes, i: number): boolean {
  const high = Math.max(red[i]!, green[i]!, blue[i]!);
  return high < 2 || (high > 235 && Math.min(red[i]!, green[i]!, blue[i]!) < 20);
}

/** Brightness of Pan-STARRS from 0 to 1, without its green defects. */
function reliefLight([red, green, blue]: Planes): Float32Array {
  const result = new Float32Array(red.length);
  for (let i = 0; i < result.length; i += 1) {
    const sum = red[i]! + Math.min(green[i]!, Math.max(red[i]!, blue[i]!)) + blue[i]!;
    // Its black patches are mostly a sky level subtracted twice: never quite black.
    result[i] = Math.hypot(Math.asinh(sum / 90) / Math.asinh(255 / 30), DARKEST_RELIEF);
  }
  return result;
}

/**
 * 1 where the relief of Pan-STARRS is that of the sky, 0 around its defects: the
 * pierced cores of its bright stars, and patches without data or of a pure colour.
 */
function reliefTrust([red, green, blue]: Planes, size: number): Float32Array {
  const lowest = red.map((value, i) => Math.min(value, green[i]!, blue[i]!));
  const around = gaussian(lowest, size, 3);
  const defects = lowest.map((low, i) => {
    const others = Math.max(red[i]!, blue[i]!);
    const empty = Math.max(others, green[i]!) < 4;
    const pierced = low < 20 && around[i]! > 50;
    return empty || pierced || green[i]! - others > 40 ? 1 : 0;
  });
  const near = gaussian(dilate(defects, size, 2), size, 1);
  for (let i = 0; i < near.length; i += 1) near[i] = 1 - clamp01(1.2 * near[i]!);
  return near;
}

/** Replaces what cannot be trusted by what surrounds it, from nearby if possible. */
function fillDefects(relief: Float32Array, trust: Float32Array, size: number): Float32Array {
  const known = relief.map((value, i) => value * trust[i]!);
  const filled = known.slice();
  const missing = trust.map((value) => 1 - value);
  if (missing.every((value) => value === 0)) return filled;
  const fill = (light: Float32Array, weight: Float32Array) => {
    for (let i = 0; i < filled.length; i += 1) {
      const share = missing[i]! * clamp01(4 * weight[i]!);
      if (share === 0) continue;
      filled[i] = filled[i]! + (share * light[i]!) / weight[i]!;
      missing[i] = missing[i]! - share;
    }
  };
  fill(gaussian(known, size, 2), gaussian(trust, size, 2));
  // Further away, blocks are precise enough and sixteen times faster.
  const coarse = size / BACKGROUND_BLOCK;
  const blocks = [known, trust].map((plane) => blockMean(plane, size, BACKGROUND_BLOCK));
  for (const reach of [8, 32]) {
    const [light, weight] = blocks.map((plane) =>
      enlarge(
        gaussian(plane, coarse, reach / BACKGROUND_BLOCK),
        coarse,
        { row: 0, column: 0 },
        BACKGROUND_BLOCK,
        size,
        false,
      ),
    );
    fill(light!, weight!);
  }
  for (let i = 0; i < filled.length; i += 1) {
    filled[i] = filled[i]! + missing[i]! * DARKEST_RELIEF;
  }
  return filled;
}

/** Colours of the nebulae of DSS2, from the darkest to the brightest. */
const NEBULA_TONES = [
  [14, 13, 16],
  [66, 60, 64],
  [136, 117, 110],
  [205, 180, 158],
  [255, 240, 224],
] as const;

function nebulaColour(tone: number, channel: 0 | 1 | 2): number {
  const position = clamp01(tone) * (NEBULA_TONES.length - 1);
  const below = Math.min(NEBULA_TONES.length - 2, Math.floor(position));
  const low = NEBULA_TONES[below]![channel];
  return low + (NEBULA_TONES[below + 1]![channel] - low) * (position - below);
}

export function preparePlate(published: Planes, panStarrs: Planes, withTone = false): Plate {
  const size = PLATE_SIZE;
  const dss2 = move(published, alignmentOf(published, panStarrs));
  const light = luminance(panStarrs);

  const coarse = size / BACKGROUND_BLOCK;
  const level = mapPlanes(panStarrs, (plane) =>
    gaussian(median(blockMean(plane, size, BACKGROUND_BLOCK), coarse, 2), coarse, 0.7),
  );
  const levelLight = enlarge(
    luminance(level),
    coarse,
    { row: 0, column: 0 },
    BACKGROUND_BLOCK,
    size,
    false,
  );

  // The noise varies a lot: a nebula or a galaxy is noisier than the sky.
  const fine = gaussian(light, size, 1);
  for (let i = 0; i < fine.length; i += 1) fine[i] = Math.abs(light[i]! - fine[i]!);
  const blocks = size / NOISE_BLOCK;
  const noise = gaussian(median(blockMedian(fine, size, NOISE_BLOCK), blocks, 1), blocks, 1);
  for (let i = 0; i < noise.length; i += 1) noise[i] = noise[i]! * 2.6 + 1.2;
  const noiseMap = enlarge(noise, blocks, { row: 0, column: 0 }, NOISE_BLOCK, size, false);

  // A star is a narrow peak, well above its surroundings.
  const around = gaussian(light, size, 2.2);
  const stars = new Float32Array(light.length);
  const brightStars = new Float32Array(light.length);
  const defects = new Float32Array(light.length);
  for (let i = 0; i < light.length; i += 1) {
    const sigma = noiseMap[i]!;
    const peak = light[i]! - around[i]!;
    if (
      peak > Math.max(4 * sigma, 0.16 * (levelLight[i]! + 12)) &&
      light[i]! - levelLight[i]! > 5 * sigma
    ) {
      stars[i] = 1;
      if (light[i]! > 200) brightStars[i] = 1;
    }
    if (isDefect(panStarrs, i)) defects[i] = 1;
  }
  const erased = dilate(stars, size, 4);
  const erasedBright = dilate(brightStars, size, 7);
  for (let i = 0; i < erased.length; i += 1) erased[i] = Math.max(erased[i]!, erasedBright[i]!);
  const mask = gaussian(erased, size, 1.1);

  const starless = mapPlanes(dss2, (plane) => {
    const sky = gaussian(opening(plane, size, 4), size, 1.5);
    for (let i = 0; i < sky.length; i += 1) {
      sky[i] = plane[i]! + (sky[i]! - plane[i]!) * clamp01(mask[i]!);
    }
    return sky;
  });

  let tone: Plate["tone"];
  if (withTone) {
    const trust = reliefTrust(panStarrs, size);
    const relief = fillDefects(reliefLight(panStarrs), trust, size);
    const fineRelief = gaussian(relief, size, 2.5);
    const base = gaussian(relief, size, 10);
    for (let i = 0; i < base.length; i += 1) {
      base[i] = 0.2 + 0.34 * base[i]! + 0.24 * fineRelief[i]!;
    }
    tone = { base, fine: fineRelief, trust };
  }

  return {
    ...(tone ? { tone } : {}),
    original: dss2,
    starless,
    level,
    noise,
    blurred: gaussian(light, size, 1.6),
    defects: gaussian(dilate(defects, size, 2), size, 1),
  };
}

/**
 * Brightness that surrounds each pixel on every side. Pan-STARRS pierces the
 * core of bright stars; the gap between two stars is not surrounded.
 */
function enclosure(light: Float32Array, size: number, reach: number): Float32Array {
  const result = new Float32Array(light.length).fill(Infinity);
  // Border pixels look into a copy extended by the reach.
  const wide = size + 2 * reach;
  const extended = new Float32Array(wide * wide);
  for (let y = 0; y < wide; y += 1) {
    const from = Math.min(size - 1, Math.max(0, y - reach)) * size;
    const to = y * wide;
    extended.fill(light[from]!, to, to + reach);
    extended.set(light.subarray(from, from + size), to + reach);
    extended.fill(light[from + size - 1]!, to + reach + size, to + wide);
  }
  for (const [dy, dx] of [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ] as const) {
    const steps = dy !== 0 && dx !== 0 ? Math.floor(reach / 1.4) : reach;
    for (const side of [1, -1]) {
      const stride = side * (dy * wide + dx);
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const i = y * size + x;
          const limit = result[i]!;
          // Only bright surroundings matter to the caller.
          if (limit < ENCLOSURE_FLOOR) continue;
          let position = (y + reach) * wide + x + reach;
          let highest = 0;
          for (let step = 0; step < steps; step += 1) {
            position += stride;
            const value = extended[position]!;
            if (value > highest) {
              highest = value;
              if (highest >= limit) break;
            }
          }
          if (highest < limit) result[i] = highest;
        }
      }
    }
  }
  return result;
}

export interface TilePosition {
  /** Orders below the plate: 1 or 2. */
  levels: number;
  /** Position of the tile inside its plate, in tiles. */
  row: number;
  column: number;
}

/** Final pixels of one tile, RGBA. Without Pan-STARRS, DSS2 is only smoothed. */
export function sharpenTile(
  plate: Pick<Plate, "original"> & Partial<Plate>,
  panStarrs: Planes | null,
  { levels, row, column }: TilePosition,
  /** Share of each pixel given to the relief of Pan-STARRS, where DSS2 is burnt out. */
  halo: Float32Array | null = null,
): Uint8ClampedArray<ArrayBuffer> {
  const size = TILE_SIZE;
  const zoom = 1 << levels;
  const part = size / zoom;
  const origin = (block: number) => ({
    row: (PLATE_MARGIN + row * part) / block,
    column: (PLATE_MARGIN + column * part) / block,
  });
  const cut = (plane: Float32Array, block = 1, smooth = false) =>
    enlarge(plane, PLATE_SIZE / block, origin(block), zoom * block, size, smooth);

  const pixels = new Uint8ClampedArray(size * size * 4);
  const original = mapPlanes(plate.original, (plane) => cut(plane, 1, true));
  const { starless, level, noise, blurred, defects } = plate;
  if (!panStarrs || !starless || !level || !noise || !blurred || !defects) {
    for (let i = 0; i < size * size; i += 1) {
      for (let c = 0; c < 3; c += 1) pixels[4 * i + c] = original[c]![i]!;
      pixels[4 * i + 3] = 255;
    }
    return pixels;
  }

  const sky = mapPlanes(starless, (plane) => cut(plane, 1, true));
  const levelHere = mapPlanes(level, (plane) => cut(plane, BACKGROUND_BLOCK));
  const noiseHere = cut(noise, NOISE_BLOCK);
  const blurredHere = cut(blurred);
  const defectsHere = cut(defects);

  // Fill the pierced star cores.
  // The darkest colour is used: star halos are white, coloured defects are not.
  const light = new Float32Array(size * size);
  for (let i = 0; i < light.length; i += 1) {
    light[i] = Math.min(panStarrs[0][i]!, panStarrs[1][i]!, panStarrs[2][i]!);
  }
  const enclosing = enclosure(light, size, 3 * zoom);
  const holes = new Float32Array(light.length);
  for (let i = 0; i < holes.length; i += 1) {
    holes[i] =
      clamp01((enclosing[i]! - light[i]! - 14) / 16) *
      clamp01((enclosing[i]! - ENCLOSURE_FLOOR) / 40);
  }
  const filling = gaussian(holes, size, 0.5);
  const detail = mapPlanes(panStarrs, (plane) => {
    const result = new Float32Array(plane.length);
    for (let i = 0; i < result.length; i += 1) {
      result[i] = plane[i]! + (enclosing[i]! - plane[i]!) * clamp01(filling[i]! * 1.6);
    }
    return result;
  });

  const detailLight = luminance(detail);
  const excess = new Float32Array(light.length);
  for (let i = 0; i < excess.length; i += 1) {
    excess[i] = detailLight[i]! - (levelHere[0][i]! + levelHere[1][i]! + levelHere[2][i]!) / 3;
  }
  // A sharper tile has noisier pixels: 1.35 times per order, measured.
  const noiseGain = levels === 1 ? 1.35 : 1.8;
  const steady = gaussian(excess, size, 0.45 * zoom);
  const visible = new Float32Array(steady.length);
  for (let i = 0; i < visible.length; i += 1) {
    const sigma = noiseHere[i]! * noiseGain;
    visible[i] = clamp01((steady[i]! - 1.6 * sigma) / (2.2 * sigma));
  }
  const presence = gaussian(visible, size, 0.25 * zoom);
  const relief = gaussian(detailLight, size, 0.5 * zoom);
  const nebula =
    halo && plate.tone
      ? {
          base: cut(plate.tone.base),
          fine: cut(plate.tone.fine),
          trust: cut(plate.tone.trust),
          light: reliefLight(detail),
          // Star cores just filled, and the glow around them.
          cores: gaussian(dilate(holes, size, 3 * zoom), size, 0.7 * zoom),
        }
      : null;

  for (let i = 0; i < size * size; i += 1) {
    const sigma = noiseHere[i]! * noiseGain;
    const red = Math.max(0, detail[0][i]! - levelHere[0][i]!);
    const green = Math.max(0, detail[1][i]! - levelHere[1][i]!);
    const blue = Math.max(0, detail[2][i]! - levelHere[2][i]!);
    const star = (red + green + blue) / 3;
    // No star is green: this is a defect of Pan-STARRS. Above a red sky, a white
    // core may look green once the sky is subtracted: it must have been so before.
    const excessGreen = Math.min(
      green - Math.max(red, blue),
      detail[1][i]! - Math.max(detail[0][i]!, detail[2][i]!),
    );
    const greenish = clamp01((excessGreen / Math.max(star, 1)) * 3 - 0.3);
    const strength = presence[i]! * (1 - greenish) * (1.15 + 0.45 * clamp01((star - 90) / 110));
    // A faint glow is as noisy as it is bright: only its smoothed light is
    // used, or it would appear dotted.
    const trust = clamp01((steady[i]! - 3 * sigma) / (4 * sigma));
    const glow = Math.max(0, steady[i]!) * (1 - trust);
    // Half of the colour, slightly warmer, to match the stars of DSS2.
    const warm = [
      (glow + trust * (star + 0.5 * (red - star))) * 1.05,
      glow + trust * (star + 0.5 * (green - star)),
      (glow + trust * (star + 0.5 * (blue - star))) * 0.92,
    ];
    const contrast =
      excess[i]! > 4 * sigma
        ? 1
        : 1 +
          0.8 *
            (Math.min(
              1.5,
              Math.max(0.55, (relief[i]! + 10 * sigma) / (blurredHere[i]! + 10 * sigma)),
            ) -
              1);
    const usable = 1 - clamp01(defectsHere[i]!);
    const originalLight = (original[0][i]! + original[1][i]! + original[2][i]!) / 3;
    // The white cores of DSS2 are perfect: keep them.
    const core = clamp01((originalLight - 200) / 35);
    for (let c = 0; c < 3; c += 1) {
      const base = Math.max(0, sky[c]![i]!);
      const sharp = base * contrast + warm[c]! * strength * (1 - Math.min(255, base) / 330);
      const kept = original[c]![i]!;
      const mixed = kept + (sharp - kept) * usable;
      const shown = mixed + Math.max(0, kept - mixed) * core;
      if (nebula && halo && halo[i]! > 0) {
        const trust = Math.max(nebula.trust[i]!, clamp01(nebula.cores[i]!));
        const tone = nebula.base[i]! + 0.35 * trust * (nebula.light[i]! - nebula.fine[i]!);
        const colour = nebulaColour(tone, c as 0 | 1 | 2);
        pixels[4 * i + c] = shown + (colour - shown) * halo[i]!;
      } else pixels[4 * i + c] = shown;
    }
    pixels[4 * i + 3] = 255;
  }
  return pixels;
}
