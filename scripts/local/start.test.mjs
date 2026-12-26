import { readFile, readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { addSampleCells, assertLocal, tilePath } from "./start.mjs";

describe("base locale", () => {
  it("n'écrit jamais dans une base distante", async () => {
    expect(() => assertLocal("http://127.0.0.1:54321")).not.toThrow();
    expect(() => assertLocal("https://projet.supabase.co")).toThrow(/refusée/);
    expect(() => assertLocal("https://127.0.0.1.exemple.com")).toThrow(/refusée/);
    await expect(addSampleCells("https://projet.supabase.co", "clé")).rejects.toThrow(/refusée/);
  });

  it("range les tuiles comme le moteur de production", () => {
    expect(tilePath("sky-ps1-r-o4-689", 1, 9, 705_762)).toBe(
      "hips/sky-ps1-r-o4-689/1/Norder9/Dir700000/Npix705762.webp",
    );
  });

  it("possède chaque tuile annoncée", async () => {
    const cells = new URL("./cells/", import.meta.url);
    const layers = JSON.parse(await readFile(new URL("index.json", cells), "utf8"));
    expect(layers.length).toBeGreaterThan(0);
    for (const { folder, tiles } of layers) {
      const files = await readdir(new URL(`${folder}/`, cells));
      expect(files.sort()).toEqual(tiles.map(([order, index]) => `${order}-${index}.webp`).sort());
    }
  });
});
