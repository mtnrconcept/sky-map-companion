import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GLOBAL_MOSAIC_GEOMETRY_VERSION } from "../domain/global-hips";
import { SkyMoc, type HealpixCell } from "../domain/moc";

const PAGE_SIZE = 1_000;
const GENERATIONS_PER_QUERY = 100;
const COVERAGE_ORDER = 9;
/** Low-order previews are rebuilt from the other layers and add no coverage. */
const AGGREGATE_SLUG = /^sky-ps1-[grizy]-global-loworder$/;

interface Page<Row> {
  data: Row[] | null;
  error: { message: string } | null;
}

/** The API may return fewer rows than asked, so only an empty page ends the list. */
async function readAll<Row>(
  readPage: (from: number, to: number) => PromiseLike<Page<Row>>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await readPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data);
  }
}

export interface GlobalCoverage {
  revision: string;
  cells: HealpixCell[];
}

/**
 * Cells that resolve_global_mosaic_tile can serve. The filters below must stay
 * the same as in that SQL function, otherwise tiles are missing or requested
 * for nothing.
 */
export async function readGlobalCoverage(
  admin: Pick<SupabaseClient, "from">,
): Promise<GlobalCoverage> {
  const [layers, generations] = await Promise.all([
    readAll<{ slug: string; current_generation_id: string }>((from, to) =>
      admin
        .from("mosaic_layers")
        .select("slug,current_generation_id")
        .not("current_generation_id", "is", null)
        .order("id")
        .range(from, to),
    ),
    readAll<{ id: string }>((from, to) =>
      admin
        .from("mosaic_generations")
        .select("id")
        .eq("status", "complete")
        .not("activated_at", "is", null)
        .eq("recipe->>hips_pixel_geometry_version", GLOBAL_MOSAIC_GEOMETRY_VERSION)
        .order("id")
        .range(from, to),
    ),
  ]);
  const valid = new Set(generations.map(({ id }) => id));
  const published = layers.filter((layer) => valid.has(layer.current_generation_id));
  const revision = createHash("sha256")
    .update(
      published
        .map((layer) => layer.current_generation_id)
        .sort()
        .join("\n"),
    )
    .digest("hex")
    .slice(0, 16);

  const sources = published
    .filter((layer) => !AGGREGATE_SLUG.test(layer.slug))
    .map((layer) => layer.current_generation_id);
  const batches: string[][] = [];
  for (let start = 0; start < sources.length; start += GENERATIONS_PER_QUERY) {
    batches.push(sources.slice(start, start + GENERATIONS_PER_QUERY));
  }
  const tiles = (
    await Promise.all(
      batches.map((batch) =>
        readAll<{ generation_id: string; healpix_order: number; healpix_index: number }>(
          (from, to) =>
            admin
              .from("mosaic_tiles")
              .select("generation_id,healpix_order,healpix_index")
              .in("generation_id", batch)
              .eq("media_type", "image/webp")
              .like("storage_path", "hips/%")
              .order("id")
              .range(from, to),
        ),
      ),
    )
  ).flat();

  // A parent tile is far larger than the photograph it previews: only the
  // finest tiles of each publication describe the observed area.
  const finest = new Map<string, number>();
  for (const tile of tiles) {
    finest.set(
      tile.generation_id,
      Math.max(finest.get(tile.generation_id) ?? 0, tile.healpix_order),
    );
  }
  const moc = SkyMoc.fromCells(
    tiles
      .filter((tile) => tile.healpix_order === finest.get(tile.generation_id))
      .map((tile) => ({ order: tile.healpix_order, index: tile.healpix_index })),
  );
  return { revision, cells: moc.toCells(COVERAGE_ORDER) };
}

const MEMORY_MS = 60_000;
let remembered: { readAt: number; coverage: Promise<GlobalCoverage> } | null = null;

/** Same result for one minute, so repeated requests never multiply database reads. */
export function currentGlobalCoverage(
  createAdmin: () => Pick<SupabaseClient, "from">,
  now = Date.now(),
): Promise<GlobalCoverage> {
  if (remembered && now - remembered.readAt < MEMORY_MS) return remembered.coverage;
  const coverage = Promise.resolve().then(() => readGlobalCoverage(createAdmin()));
  const entry = { readAt: now, coverage };
  remembered = entry;
  coverage.catch(() => {
    if (remembered === entry) remembered = null;
  });
  return coverage;
}
