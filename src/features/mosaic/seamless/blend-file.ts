import { frameOf, type Frame } from "./frame";

/**
 * Corrections written by scripts/deep-sky/seamless_catalog.py: for each group
 * of pictures, how opaque and how corrected every point must be.
 */
export interface Grid {
  columns: number;
  rows: number;
  /** One plane after the other, row by row. */
  values: Float32Array;
}

export interface Piece {
  /** Lists of outlines: the points inside exactly those outlines are this piece. */
  shapes: readonly (readonly number[])[];
  /** Left, bottom, right, top in the frame. */
  box: readonly [number, number, number, number];
  /** Six planes: correction then local level, red green blue. */
  grid: Grid;
}

/** Around some groups, where the relief of Pan-STARRS replaces a burnt DSS2. */
export interface Halo {
  frame: Frame;
  alpha: Grid;
}

export interface Blend extends Halo {
  slot: string;
  /** Outlines of the source pictures: x1, y1, x2, y2… in the frame. */
  shapes: readonly Float64Array[];
  /** How far from its outline a picture may really end, in the frame. */
  bands: readonly number[];
  pieces: readonly Piece[];
}

interface FileRecord {
  frame: [number, number, number];
  alpha: number;
  slot?: string;
  shapes?: number[][];
  bands?: number[];
  pieces?: {
    shapes: number[][];
    box: [number, number, number, number];
    columns: number;
    rows: number;
  }[];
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
    if (record.slot === undefined) {
      halos.push(base);
      continue;
    }
    blends.push({
      ...base,
      slot: record.slot,
      shapes: (record.shapes ?? []).map((shape) => Float64Array.from(shape)),
      bands: record.bands ?? [],
      pieces: (record.pieces ?? []).map(({ shapes, box, columns, rows }) => {
        const plane = columns * rows;
        const values = take(
          columns,
          6 * rows,
          (value, index) =>
            (value - (index < 3 * plane ? CORRECTION_ZERO : LEVEL_ZERO)) * VALUE_STEP,
        );
        return { shapes, box, grid: { columns, rows, values } };
      }),
    });
  }
  return { blends, halos };
}
