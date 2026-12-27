/**
 * Multi-Order Coverage maps: which HEALPix cells of the sky really hold data.
 *
 * Aladin 3.8.2 only makes a MOC usable once it is drawn on the map, so the
 * viewer reads the FITS files itself. Coverage is stored as sorted, disjoint
 * NESTED index ranges at one fixed deep order.
 */
export type CellCoverage = "full" | "partial" | "none";

export interface HealpixCell {
  order: number;
  index: number;
}

/** 12 × 4^24 stays below 2^53, so every index is an exact JavaScript number. */
const RANGE_ORDER = 24;
const SKY_END = 12 * 4 ** RANGE_ORDER;
const FITS_BLOCK = 2_880;
const FITS_CARD = 80;
/** IVOA MOC 2.0 "RANGE" serialization is always expressed at order 29. */
const FITS_RANGE_SHIFT = 4 ** (29 - RANGE_ORDER);

export class SkyMoc {
  private constructor(
    private readonly starts: Float64Array,
    private readonly ends: Float64Array,
  ) {}

  static fromRanges(ranges: Array<readonly [number, number]>): SkyMoc {
    const sorted = ranges
      .map(([start, end]) => [Math.max(0, start), Math.min(SKY_END, end)] as const)
      .filter(([start, end]) => end > start)
      .sort((left, right) => left[0] - right[0]);
    const starts: number[] = [];
    const ends: number[] = [];
    for (const [start, end] of sorted) {
      const last = ends.length - 1;
      if (last >= 0 && start <= ends[last]!) ends[last] = Math.max(ends[last]!, end);
      else {
        starts.push(start);
        ends.push(end);
      }
    }
    return new SkyMoc(Float64Array.from(starts), Float64Array.from(ends));
  }

  static fromCells(cells: Iterable<HealpixCell>): SkyMoc {
    const ranges: Array<readonly [number, number]> = [];
    for (const { order, index } of cells) {
      const width = cellWidth(order);
      ranges.push([index * width, (index + 1) * width]);
    }
    return SkyMoc.fromRanges(ranges);
  }

  static union(mocs: Iterable<SkyMoc>): SkyMoc {
    const ranges: Array<readonly [number, number]> = [];
    for (const moc of mocs) {
      for (let i = 0; i < moc.starts.length; i += 1) ranges.push([moc.starts[i]!, moc.ends[i]!]);
    }
    return SkyMoc.fromRanges(ranges);
  }

  get isEmpty(): boolean {
    return this.starts.length === 0;
  }

  get skyFraction(): number {
    let covered = 0;
    for (let i = 0; i < this.starts.length; i += 1) covered += this.ends[i]! - this.starts[i]!;
    return covered / SKY_END;
  }

  coverageOf({ order, index }: HealpixCell): CellCoverage {
    const width = cellWidth(order);
    const start = index * width;
    const end = start + width;
    // First range that ends after the cell begins.
    let low = 0;
    let high = this.ends.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.ends[middle]! > start) high = middle;
      else low = middle + 1;
    }
    if (low === this.starts.length || this.starts[low]! >= end) return "none";
    return this.starts[low]! <= start && this.ends[low]! >= end ? "full" : "partial";
  }

  complement(): SkyMoc {
    const ranges: Array<readonly [number, number]> = [];
    let cursor = 0;
    for (let i = 0; i < this.starts.length; i += 1) {
      ranges.push([cursor, this.starts[i]!]);
      cursor = this.ends[i]!;
    }
    ranges.push([cursor, SKY_END]);
    return SkyMoc.fromRanges(ranges);
  }

  /** Smallest set of cells describing the coverage, no finer than maxOrder. */
  toCells(maxOrder: number): HealpixCell[] {
    const cells: HealpixCell[] = [];
    const finest = cellWidth(maxOrder);
    // Rounding can make neighbours meet: merge them again, or their cells would overlap.
    const { starts, ends } = SkyMoc.fromRanges(
      Array.from(this.starts, (start, i) => [
        Math.floor(start / finest) * finest,
        Math.ceil(this.ends[i]! / finest) * finest,
      ]),
    );
    for (let i = 0; i < starts.length; i += 1) {
      let cursor = starts[i]!;
      const end = ends[i]!;
      while (cursor < end) {
        let order = maxOrder;
        while (order > 0) {
          const parentWidth = cellWidth(order - 1);
          if (cursor % parentWidth !== 0 || cursor + parentWidth > end) break;
          order -= 1;
        }
        const width = cellWidth(order);
        cells.push({ order, index: cursor / width });
        cursor += width;
      }
    }
    return cells;
  }
}

function cellWidth(order: number): number {
  if (!Number.isInteger(order) || order < 0 || order > RANGE_ORDER) {
    throw new RangeError("Ordre HEALPix invalide");
  }
  return 4 ** (RANGE_ORDER - order);
}

/** Aladin's JSON MOC: { "order": [cell indexes] }. */
export function mocJson(cells: readonly HealpixCell[]): Record<string, number[]> {
  const json: Record<string, number[]> = {};
  for (const { order, index } of cells) (json[String(order)] ??= []).push(index);
  return json;
}

function readHeader(bytes: Uint8Array, offset: number) {
  const cards = new Map<string, string>();
  const decoder = new TextDecoder("ascii");
  for (let position = offset; position + FITS_CARD <= bytes.length; position += FITS_CARD) {
    const card = decoder.decode(bytes.subarray(position, position + FITS_CARD));
    const keyword = card.slice(0, 8).trim();
    if (keyword === "END") {
      const length = position + FITS_CARD - offset;
      return { cards, end: offset + Math.ceil(length / FITS_BLOCK) * FITS_BLOCK };
    }
    if (card[8] !== "=") continue;
    const raw = card.slice(10);
    const quoted = /^\s*'([^']*)'/.exec(raw);
    cards.set(keyword, (quoted ? quoted[1]! : raw.split("/")[0]!).trim());
  }
  throw new Error("Carte de couverture FITS tronquée");
}

/** Reads the two serializations published by HiPS servers: NUNIQ and RANGE. */
export function parseMocFits(buffer: ArrayBuffer): SkyMoc {
  const bytes = new Uint8Array(buffer);
  const primary = readHeader(bytes, 0);
  if (primary.cards.get("SIMPLE") !== "T") throw new Error("Carte de couverture non FITS");
  const { cards, end } = readHeader(bytes, primary.end);
  const rowBytes = Number(cards.get("NAXIS1"));
  const rows = Number(cards.get("NAXIS2"));
  const format = /^(\d*)([JK])$/.exec(cards.get("TFORM1") ?? "");
  const coordinates = cards.get("COORDSYS") ?? "C";
  if (coordinates !== "C") throw new Error("Carte de couverture hors repère équatorial");
  if (cards.get("XTENSION") !== "BINTABLE" || !format) {
    throw new Error("Table de couverture FITS inconnue");
  }
  const valueBytes = format[2] === "K" ? 8 : 4;
  if (!Number.isSafeInteger(rows) || rows < 0 || rowBytes !== valueBytes) {
    throw new Error("Table de couverture FITS invalide");
  }
  if (end + rows * rowBytes > bytes.length) throw new Error("Carte de couverture FITS tronquée");

  const view = new DataView(buffer, end, rows * rowBytes);
  const read = (row: number) =>
    valueBytes === 8 ? Number(view.getBigInt64(row * 8)) : view.getInt32(row * 4);
  const ranges: Array<readonly [number, number]> = [];
  const ordering = cards.get("ORDERING") ?? "NUNIQ";
  if (ordering === "NUNIQ") {
    for (let row = 0; row < rows; row += 1) {
      const uniq = read(row);
      if (uniq < 4) throw new Error("Cellule de couverture invalide");
      const order = Math.floor(Math.log2(uniq / 4) / 2);
      const width = cellWidth(order);
      const index = uniq - 4 * 4 ** order;
      ranges.push([index * width, (index + 1) * width]);
    }
  } else if (ordering === "RANGE") {
    for (let row = 0; row + 1 < rows; row += 2) {
      ranges.push([
        Math.floor(read(row) / FITS_RANGE_SHIFT),
        Math.ceil(read(row + 1) / FITS_RANGE_SHIFT),
      ]);
    }
  } else {
    throw new Error("Encodage de couverture non pris en charge");
  }
  return SkyMoc.fromRanges(ranges);
}

/** Standard NUNIQ file, readable by Aladin and every IVOA client. */
export function encodeMocFits(cells: readonly HealpixCell[]): Uint8Array<ArrayBuffer> {
  const maxOrder = cells.reduce((order, cell) => Math.max(order, cell.order), 0);
  const card = (keyword: string, value: string) =>
    `${keyword.padEnd(8)}= ${value.startsWith("'") ? value.padEnd(20) : value.padStart(20)}`.padEnd(
      FITS_CARD,
    );
  const header = (cards: string[]) => {
    const text = [...cards, "END".padEnd(FITS_CARD)].join("");
    return text.padEnd(Math.ceil(text.length / FITS_BLOCK) * FITS_BLOCK);
  };
  const head = new TextEncoder().encode(
    header([card("SIMPLE", "T"), card("BITPIX", "8"), card("NAXIS", "0"), card("EXTEND", "T")]) +
      header([
        card("XTENSION", "'BINTABLE'"),
        card("BITPIX", "8"),
        card("NAXIS", "2"),
        card("NAXIS1", "8"),
        card("NAXIS2", String(cells.length)),
        card("PCOUNT", "0"),
        card("GCOUNT", "1"),
        card("TFIELDS", "1"),
        card("TTYPE1", "'UNIQ    '"),
        card("TFORM1", "'1K      '"),
        card("PIXTYPE", "'HEALPIX '"),
        card("ORDERING", "'NUNIQ   '"),
        card("COORDSYS", "'C       '"),
        card("MOCORDER", String(maxOrder)),
      ]),
  );
  const dataBytes = Math.ceil((cells.length * 8) / FITS_BLOCK) * FITS_BLOCK;
  const output = new Uint8Array(head.length + dataBytes);
  output.set(head);
  const view = new DataView(output.buffer);
  cells
    .map(({ order, index }) => 4 * 4 ** order + index)
    .sort((left, right) => left - right)
    .forEach((uniq, row) => view.setBigInt64(head.length + row * 8, BigInt(uniq)));
  return output;
}
