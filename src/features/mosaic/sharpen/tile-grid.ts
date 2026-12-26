/**
 * Neighbouring HiPS tiles. In a published tile, image rows follow the HEALPix
 * x axis and columns the y axis.
 */
export interface GridPosition {
  face: number;
  x: number;
  y: number;
}

export function gridPosition(order: number, index: number): GridPosition {
  const perFace = 4 ** order;
  let rest = index % perFace;
  let x = 0;
  let y = 0;
  for (let bit = 1; bit < 2 ** order; bit *= 2) {
    x += (rest % 2) * bit;
    rest = Math.floor(rest / 2);
    y += (rest % 2) * bit;
    rest = Math.floor(rest / 2);
  }
  return { face: Math.floor(index / perFace), x, y };
}

/** Index of a cell, or null beyond the edge of its base face. */
export function gridIndex(order: number, { face, x, y }: GridPosition): number | null {
  const side = 2 ** order;
  if (x < 0 || y < 0 || x >= side || y >= side) return null;
  let index = 0;
  for (let bit = side / 2; bit >= 1; bit /= 2) {
    index = index * 4 + (Math.floor(x / bit) % 2) + 2 * (Math.floor(y / bit) % 2);
  }
  return face * 4 ** order + index;
}

export function tilePath(order: number, index: number, extension: string): string {
  return `Norder${order}/Dir${Math.floor(index / 10_000) * 10_000}/Npix${index}.${extension}`;
}
