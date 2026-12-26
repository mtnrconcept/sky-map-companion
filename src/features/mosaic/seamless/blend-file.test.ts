import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEEP_SLOTS } from "../domain/layer-plan";
import { parseBlendFile, unzip } from "./blend-file";

const FOLDER = join(import.meta.dirname, "../data/blend");

async function read(name: string) {
  const file = readFileSync(join(FOLDER, name));
  const content = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  return parseBlendFile(await unzip(content as ArrayBuffer));
}

describe("published corrections", () => {
  const names = readdirSync(FOLDER).filter((name) => name.endsWith(".bin"));

  it("are complete and readable by the viewer", async () => {
    const slots = new Set<string>();
    for (const name of names) {
      const { blends, halos } = await read(name);
      if (name === "halos.bin") {
        expect(blends).toHaveLength(0);
        expect(halos.length).toBeGreaterThan(0);
        continue;
      }
      expect(halos, name).toHaveLength(0);
      expect(blends.length, name).toBeGreaterThan(0);
      for (const { slot, frame, alpha, box, grid, picture } of blends) {
        slots.add(slot);
        expect(picture === null).toBe(name.startsWith("surveys-"));
        expect(alpha.values).toHaveLength(alpha.columns * alpha.rows);
        expect(box[2]).toBeGreaterThan(box[0]);
        expect(box[3]).toBeGreaterThan(box[1]);
        expect(Math.min(grid.columns, grid.rows)).toBeGreaterThanOrEqual(2);
        expect(grid.values).toHaveLength(6 * grid.columns * grid.rows);
        expect(grid.values.some(Number.isNaN)).toBe(false);
        if (!picture) continue;
        expect(picture.title && picture.credit && picture.id, picture.id).toBeTruthy();
        expect([3, 6, 10, 15, 21, 28, 36]).toContain(picture.across.length);
        expect(picture.down).toHaveLength(picture.across.length);
        // The middle of the frame, a published position that can be an arcminute
        // off, is inside the picture. A part of a panorama is a square that only
        // has to reach it.
        const half = (frame.half * 180 * 3600) / Math.PI;
        const reach = picture.size.map((side) =>
          slot === "panorama" ? 0.5 + half / (side * picture.scale) : 0.3,
        );
        expect(Math.abs(picture.across[0]! - 0.5), picture.id).toBeLessThan(reach[0]!);
        expect(Math.abs(picture.down[0]! - 0.5), picture.id).toBeLessThan(reach[1]!);
      }
    }
    expect([...slots].sort()).toEqual([...DEEP_SLOTS].sort());
    // Every file of the sky, where a visitor reads one or two: slow on a busy machine.
  }, 20_000);

  it("stay light: a visitor reads one or two of these files", () => {
    for (const name of names) {
      expect(readFileSync(join(FOLDER, name)).byteLength, name).toBeLessThan(400_000);
    }
  });

  it("refuses anything else", () => {
    expect(() => parseBlendFile(new ArrayBuffer(4))).toThrow(/illisible/);
    expect(() => parseBlendFile(new TextEncoder().encode("<!doctype html>").buffer)).toThrow(
      /illisible/,
    );
  });
});
