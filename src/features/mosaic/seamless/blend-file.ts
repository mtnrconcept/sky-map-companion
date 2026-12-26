import { frameOf, type Frame } from "./frame";

/**
 * Corrections written by scripts/deep-sky/seamless_catalog.py: for each picture
 * or part of a survey, how opaque and how corrected every point must be.
 */
export interface Grid {
  columns: number;
  rows: number;
  /** One plane after the other, row by row. */
  values: Float32Array;
}

/** Around some pictures, where the relief of Pan-STARRS replaces a burnt DSS2. */
export interface Halo {
  frame: Frame;
  alpha: Grid;
}

/** A published picture and its exact place, from scripts/deep-sky/picture_catalog.py. */
/**
 * How the agency halved an odd size: the picture was cut to the size below,
 * stretched to the size above, or padded to it.
 */
export type Halving = "cut" | "stretched" | "padded";

export interface Picture {
  site: string;
  id: string;
  title: string;
  credit: string;
  /** Size of an original pixel on the sky, in arcseconds. */
  scale: number;
  /** Width and height of the original. */
  size: readonly [number, number];
  halving: Halving;
  /** Place in the picture, from 0 to 1, as polynomials of the place in the frame. */
  across: readonly number[];
  down: readonly number[];
}

export interface Blend extends Halo {
  slot: string;
  /** Part of the frame covered by the grid: left, bottom, right, top. */
  box: readonly [number, number, number, number];
  /** Six planes: correction then local level, red green blue. */
  grid: Grid;
  /** Null for a survey, whose tiles are published at their place. */
  picture: Picture | null;
}

interface FileRecord {
  frame: [number, number, number];
  alpha: number;
  slot?: string;
  box?: [number, number, number, number];
  columns?: number;
  rows?: number;
  picture?: Picture;
}

const MAGIC = 0x42594b53; // "SKYB"
const VALUE_STEP = 1.6;
const CORRECTION_ZERO = 128;
const LEVEL_ZERO = 48;

export async function unzip(content: ArrayBuffer): Promise<ArrayBuffer> {
  // A server may already have expanded the file.
  if (content.byteLength >= 4 && new DataView(content).getUint32(0, true) === MAGIC) return content;
  const stream = new Blob([content]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export function parseBlendFile(content: ArrayBuffer): { blends: Blend[]; halos: Halo[] } {
  const view = new DataView(content);
  if (content.byteLength < 8 || view.getUint32(0, true) !== MAGIC) {
    throw new Error("Fichier de fondu illisible");
  }
  const length = view.getUint32(4, true);
  const records = JSON.parse(
    new TextDecoder().decode(new Uint8Array(content, 8, length)),
  ) as FileRecord[];
  let position = 8 + length;
  /** Rows of 8-bit differences between neighbours. */
  const take = (
    columns: number,
    rows: number,
    convert: (value: number, index: number) => number,
  ) => {
    const packed = new Uint8Array(content, position, columns * rows);
    const values = new Float32Array(packed.length);
    let value = 0;
    for (let i = 0; i < packed.length; i += 1) {
      value = i % columns === 0 ? packed[i]! : (value + packed[i]!) & 255;
      values[i] = convert(value, i);
    }
    position += packed.length;
    return values;
  };
  const blends: Blend[] = [];
  const halos: Halo[] = [];
  for (const record of records) {
    const side = record.alpha;
    const base: Halo = {
      frame: frameOf(...record.frame),
      alpha: { columns: side, rows: side, values: take(side, side, (value) => value / 255) },
    };
    const { slot, box, columns, rows, picture } = record;
    if (slot === undefined || !box || !columns || !rows) {
      halos.push(base);
      continue;
    }
    const half = 3 * columns * rows;
    const values = take(
      columns,
      6 * rows,
      (value, index) => (value - (index < half ? CORRECTION_ZERO : LEVEL_ZERO)) * VALUE_STEP,
    );
    blends.push({
      ...base,
      slot,
      box,
      grid: { columns, rows, values },
      picture: picture ?? null,
    });
  }
  return { blends, halos };
}
