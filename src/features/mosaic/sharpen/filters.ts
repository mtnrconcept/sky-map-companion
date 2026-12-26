/** Small image filters on single-channel planes, with replicated borders. */

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(2 * radius + 1);
  let total = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const value = Math.exp((-i * i) / (2 * sigma * sigma));
    kernel[i + radius] = value;
    total += value;
  }
  return kernel.map((value) => value / total);
}

export function gaussian(source: Float32Array, size: number, sigma: number): Float32Array {
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const rows = new Float32Array(source.length);
  const result = new Float32Array(source.length);
  const line = new Float32Array(size + 2 * radius);
  for (let y = 0; y < size; y += 1) {
    const start = y * size;
    line.fill(source[start]!, 0, radius);
    line.set(source.subarray(start, start + size), radius);
    line.fill(source[start + size - 1]!, size + radius);
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let k = 0; k < kernel.length; k += 1) sum += kernel[k]! * line[x + k]!;
      rows[start + x] = sum;
    }
  }
  for (let k = 0; k < kernel.length; k += 1) {
    const weight = kernel[k]!;
    for (let y = 0; y < size; y += 1) {
      const from = Math.min(size - 1, Math.max(0, y + k - radius)) * size;
      const to = y * size;
      for (let x = 0; x < size; x += 1) result[to + x]! += weight * rows[from + x]!;
    }
  }
  return result;
}

/** Largest value within a disc. */
export function dilate(source: Float32Array, size: number, radius: number): Float32Array {
  // Rows of a disc are horizontal runs: extend each length once, then combine.
  const halfWidths = Array.from({ length: radius + 1 }, (_, dy) =>
    Math.floor(Math.sqrt(radius * radius + 0.5 - dy * dy)),
  );
  const runs = new Map<number, Float32Array>();
  let widest = source;
  let reached = 0;
  for (const half of [...new Set(halfWidths)].sort((a, b) => a - b)) {
    // A run of half-width h + 1 is made of three runs of half-width h.
    for (; reached < half; reached += 1) {
      const next = new Float32Array(source.length);
      for (let y = 0; y < size; y += 1) {
        const start = y * size;
        for (let x = 0; x < size; x += 1) {
          let value = widest[start + x]!;
          const left = x > 0 ? widest[start + x - 1]! : value;
          const right = x < size - 1 ? widest[start + x + 1]! : value;
          if (left > value) value = left;
          if (right > value) value = right;
          next[start + x] = value;
        }
      }
      widest = next;
    }
    runs.set(half, widest);
  }
  const result = new Float32Array(source.length).fill(-Infinity);
  for (let dy = -radius; dy <= radius; dy += 1) {
    const run = runs.get(halfWidths[Math.abs(dy)]!)!;
    for (let y = 0; y < size; y += 1) {
      const from = Math.min(size - 1, Math.max(0, y + dy)) * size;
      const to = y * size;
      for (let x = 0; x < size; x += 1) {
        const value = run[from + x]!;
        if (value > result[to + x]!) result[to + x] = value;
      }
    }
  }
  return result;
}

/** Removes everything bright and narrower than the disc, such as stars. */
export function opening(source: Float32Array, size: number, radius: number): Float32Array {
  const inverted = source.map((value) => -value);
  return dilate(
    dilate(inverted, size, radius).map((value) => -value),
    size,
    radius,
  );
}

export function median(source: Float32Array, size: number, radius: number): Float32Array {
  const result = new Float32Array(source.length);
  const window = new Float32Array((2 * radius + 1) ** 2);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let count = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const row = Math.min(size - 1, Math.max(0, y + dy)) * size;
        for (let dx = -radius; dx <= radius; dx += 1) {
          // Insertion keeps the few values sorted, faster than a general sort.
          const value = source[row + Math.min(size - 1, Math.max(0, x + dx))]!;
          let place = count;
          while (place > 0 && window[place - 1]! > value) {
            window[place] = window[place - 1]!;
            place -= 1;
          }
          window[place] = value;
          count += 1;
        }
      }
      result[y * size + x] = window[(count - 1) / 2]!;
    }
  }
  return result;
}

/** Mean of square blocks; the size must be a multiple of the block. */
export function blockMean(source: Float32Array, size: number, block: number): Float32Array {
  const small = size / block;
  const result = new Float32Array(small * small);
  for (let y = 0; y < size; y += 1) {
    const row = Math.floor(y / block) * small;
    for (let x = 0; x < size; x += 1) {
      result[row + Math.floor(x / block)]! += source[y * size + x]! / (block * block);
    }
  }
  return result;
}

export function blockMedian(source: Float32Array, size: number, block: number): Float32Array {
  const small = size / block;
  const result = new Float32Array(small * small);
  const values = new Float32Array(block * block);
  for (let row = 0; row < small; row += 1) {
    for (let column = 0; column < small; column += 1) {
      for (let y = 0; y < block; y += 1) {
        const start = (row * block + y) * size + column * block;
        values.set(source.subarray(start, start + block), y * block);
      }
      values.sort();
      result[row * small + column] = values[values.length >> 1]!;
    }
  }
  return result;
}

function weights(offset: number, smooth: boolean): number[] {
  if (!smooth) return [0, 1 - offset, offset, 0];
  // Catmull-Rom: passes through the pixels, without the steps of a linear zoom.
  const t = offset;
  return [
    ((2 - t) * t - 1) * t * 0.5,
    (t * t * (3 * t - 5) + 2) * 0.5,
    ((4 - 3 * t) * t + 1) * t * 0.5,
    (t - 1) * t * t * 0.5,
  ];
}

/**
 * Enlarged square part of a plane. The origin is the top-left corner of the
 * part, in source pixels, and may fall outside the plane.
 */
export function enlarge(
  source: Float32Array,
  size: number,
  origin: { row: number; column: number },
  scale: number,
  outputSize: number,
  smooth: boolean,
): Float32Array {
  const clamp = (value: number) => Math.min(size - 1, Math.max(0, value));
  const axis = (start: number) =>
    Array.from({ length: outputSize }, (_, i) => {
      const position = start + (i + 0.5) / scale - 0.5;
      const base = Math.floor(position);
      return {
        at: [clamp(base - 1), clamp(base), clamp(base + 1), clamp(base + 2)],
        by: weights(position - base, smooth),
      };
    });
  const rows = axis(origin.row);
  const columns = axis(origin.column);
  const result = new Float32Array(outputSize * outputSize);
  const lines = new Map<number, Float32Array>();
  const line = (row: number) => {
    let values = lines.get(row);
    if (!values) {
      values = new Float32Array(outputSize);
      const start = row * size;
      for (let x = 0; x < outputSize; x += 1) {
        const { at, by } = columns[x]!;
        values[x] =
          by[0]! * source[start + at[0]!]! +
          by[1]! * source[start + at[1]!]! +
          by[2]! * source[start + at[2]!]! +
          by[3]! * source[start + at[3]!]!;
      }
      lines.set(row, values);
    }
    return values;
  };
  for (let y = 0; y < outputSize; y += 1) {
    const { at, by } = rows[y]!;
    for (let k = 0; k < 4; k += 1) {
      const weight = by[k]!;
      if (weight === 0) continue;
      const values = line(at[k]!);
      for (let x = 0; x < outputSize; x += 1) result[y * outputSize + x]! += weight * values[x]!;
    }
  }
  return result;
}
