import * as healpix from "@hscmap/healpix";

export type Vector = readonly [number, number, number];

/** A square of the sky seen on its tangent plane, from -1 to 1. */
export interface Frame {
  centre: Vector;
  east: Vector;
  north: Vector;
  /** Half of the side, in radians. */
  half: number;
}

const RADIAN = Math.PI / 180;
/** Cells per side of the mesh on which positions are computed exactly. */
export const MESH = 16;
const NODES = MESH + 1;

export function frameOf(raDeg: number, decDeg: number, halfDeg: number): Frame {
  const [ra, dec] = [raDeg * RADIAN, decDeg * RADIAN];
  const centre: Vector = [
    Math.cos(dec) * Math.cos(ra),
    Math.cos(dec) * Math.sin(ra),
    Math.sin(dec),
  ];
  const east: Vector = [-Math.sin(ra), Math.cos(ra), 0];
  const north: Vector = [
    -Math.sin(dec) * Math.cos(ra),
    -Math.sin(dec) * Math.sin(ra),
    Math.cos(dec),
  ];
  return { centre, east, north, half: halfDeg * RADIAN };
}

/** Unit vector towards a position given in degrees. */
export function directionOf(raDeg: number, decDeg: number): Vector {
  const [ra, dec] = [raDeg * RADIAN, decDeg * RADIAN];
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
}

/** Place of a direction in a frame, or null behind it. */
export function placeInFrame(direction: Vector, frame: Frame): [number, number] | null {
  const depth = dot(direction, frame.centre);
  if (depth < 0.1) return null;
  return [
    dot(direction, frame.east) / (depth * frame.half),
    dot(direction, frame.north) / (depth * frame.half),
  ];
}

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export interface TileMesh {
  /** Directions of the nodes, row by row. Rows follow the HEALPix x axis. */
  nodes: readonly Vector[];
}

/** Exact sky positions on a regular mesh over a tile. */
export function tileMesh(order: number, index: number): TileMesh {
  const nside = healpix.order2nside(order);
  const nodes: Vector[] = [];
  for (let row = 0; row < NODES; row += 1) {
    for (let column = 0; column < NODES; column += 1) {
      nodes.push(healpix.pixcoord2vec_nest(nside, index, row / MESH, column / MESH) as Vector);
    }
  }
  return { nodes };
}

export interface MeshInFrame {
  x: Float64Array;
  y: Float64Array;
}

/** The mesh in the frame, or null when the tile is entirely outside. */
export function meshInFrame({ nodes }: TileMesh, frame: Frame): MeshInFrame | null {
  const x = new Float64Array(nodes.length);
  const y = new Float64Array(nodes.length);
  for (let i = 0; i < nodes.length; i += 1) {
    const place = placeInFrame(nodes[i]!, frame);
    if (!place) return null;
    [x[i], y[i]] = place;
  }
  const outside = (values: Float64Array) =>
    values.every((value) => value < -1) || values.every((value) => value > 1);
  return outside(x) || outside(y) ? null : { x, y };
}

/** Value at the centre of every pixel of a tile, from the values at the nodes. */
export function spread(nodes: Float64Array, size: number): Float32Array {
  const result = new Float32Array(size * size);
  const cell = size / MESH;
  for (let row = 0; row < size; row += 1) {
    const v = (row + 0.5) / cell;
    const top = Math.floor(v);
    const fy = v - top;
    for (let block = 0; block < MESH; block += 1) {
      const from = top * NODES + block;
      const left = nodes[from]! + (nodes[from + NODES]! - nodes[from]!) * fy;
      const right = nodes[from + 1]! + (nodes[from + NODES + 1]! - nodes[from + 1]!) * fy;
      const step = (right - left) / cell;
      const start = row * size + block * cell;
      for (let i = 0; i < cell; i += 1) result[start + i] = left + step * (i + 0.5);
    }
  }
  return result;
}
