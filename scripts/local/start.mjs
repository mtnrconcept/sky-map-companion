// Lance le site complet sur cet ordinateur, avec sa propre base de données.
//   npm run local         démarre la base puis le site
//   npm run local:stop    arrête la base (les données sont conservées)
// Voir docs/runbooks/local.md.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SUPABASE_CLI = "supabase@3.8.0";
/** Services que le site n'utilise pas. */
const UNUSED_SERVICES =
  "studio,imgproxy,edge-runtime,logflare,vector,mailpit,realtime,postgres-meta,supavisor";
const BUCKET = "astro-derived";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CELLS = path.join(ROOT, "scripts/local/cells");

/** Sous Windows, npx est un script : il lui faut un interpréteur de commandes. */
const SHELL = process.platform === "win32";

function supabase(args, options = {}) {
  return spawnSync("npx", ["--yes", SUPABASE_CLI, ...args], {
    cwd: ROOT,
    shell: SHELL,
    encoding: "utf8",
    ...options,
  });
}

function stopWith(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** Refuse toute adresse extérieure : ce script écrit des exemples dans la base. */
export function assertLocal(url) {
  const { hostname } = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
    throw new Error(`Base non locale refusée : ${hostname}`);
  }
}

export function tilePath(slug, generation, order, index) {
  const directory = Math.floor(index / 10_000) * 10_000;
  return `hips/${slug}/${generation}/Norder${order}/Dir${directory}/Npix${index}.webp`;
}

async function request(base, key, route, init = {}) {
  const response = await fetch(`${base}${route}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, ...init.headers },
  });
  if (!response.ok) throw new Error(`${route} : ${response.status} ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/** Publie les cellules d'exemple, une seule fois. */
export async function addSampleCells(base, key) {
  assertLocal(base);
  const insert = (table, rows) =>
    request(base, key, `/rest/v1/${table}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(rows),
    });
  const layers = JSON.parse(await readFile(path.join(CELLS, "index.json"), "utf8"));
  let added = 0;
  for (const layer of layers) {
    const known = await request(
      base,
      key,
      `/rest/v1/mosaic_layers?slug=eq.${layer.slug}&select=id`,
    );
    if (known.length > 0) continue;
    const tiles = await Promise.all(
      layer.tiles.map(async ([order, index]) => {
        const content = await readFile(path.join(CELLS, layer.folder, `${order}-${index}.webp`));
        const storagePath = tilePath(layer.slug, 1, order, index);
        await request(base, key, `/storage/v1/object/${BUCKET}/${storagePath}`, {
          method: "POST",
          headers: { "Content-Type": "image/webp", "x-upsert": "true" },
          body: content,
        });
        return {
          healpix_order: order,
          healpix_index: index,
          storage_path: storagePath,
          media_type: "image/webp",
          byte_size: content.byteLength,
          sha256: createHash("sha256").update(content).digest("hex"),
          source_upload_ids: [layer.source],
          contribution_weights: { [layer.source]: 1 },
        };
      }),
    );
    const [{ id: layerId }] = await insert("mosaic_layers", {
      slug: layer.slug,
      label: layer.label,
      spectral_band: layer.spectralBand,
    });
    const [{ id: generationId }] = await insert("mosaic_generations", {
      layer_id: layerId,
      generation: 1,
      status: "complete",
      pipeline_version: layer.pipelineVersion,
      recipe: layer.recipe,
      expected_tiles: tiles.length,
      published_tiles: tiles.length,
      activated_at: new Date().toISOString(),
    });
    await insert(
      "mosaic_tiles",
      tiles.map((tile) => ({ ...tile, generation_id: generationId })),
    );
    await request(base, key, `/rest/v1/mosaic_layers?id=eq.${layerId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_generation_id: generationId }),
    });
    added += tiles.length;
  }
  return added;
}

async function main() {
  if (process.argv.includes("--stop")) {
    supabase(["stop"], { stdio: "inherit" });
    return;
  }
  const docker = spawnSync("docker", ["info"], { shell: SHELL, stdio: "ignore" });
  if (docker.status !== 0) {
    stopWith("Docker Desktop doit être installé et démarré : https://docs.docker.com/desktop/");
  }
  console.log("Démarrage de la base locale (la première fois, environ 6 Go à télécharger)…");
  const started = supabase(["start", "-x", UNUSED_SERVICES], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (started.status !== 0) stopWith("La base locale n'a pas démarré. Le message est ci-dessus.");

  const status = supabase(["status", "-o", "json"]);
  const keys = JSON.parse(status.stdout.slice(status.stdout.indexOf("{")));
  const added = await addSampleCells(keys.API_URL, keys.SERVICE_ROLE_KEY);
  console.log(
    added > 0 ? `${added} tuiles d'exemple ajoutées.` : "Tuiles d'exemple déjà présentes.",
  );

  const site = spawn("npx", ["vite", "dev", "--host", "127.0.0.1", "--open", "/mosaic"], {
    cwd: ROOT,
    shell: SHELL,
    stdio: "inherit",
    env: {
      ...process.env,
      SUPABASE_URL: keys.API_URL,
      SUPABASE_PUBLISHABLE_KEY: keys.PUBLISHABLE_KEY,
      SUPABASE_SERVICE_ROLE_KEY: keys.SERVICE_ROLE_KEY,
      VITE_SUPABASE_URL: keys.API_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: keys.PUBLISHABLE_KEY,
    },
  });
  site.on("exit", (code) => process.exit(code ?? 0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => stopWith(String(error)));
}
