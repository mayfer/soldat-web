import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { parsePmsMap } from "../src/shared/pms";

const mapsRoot = resolve(import.meta.dir, "../../soldat-base-master/shared/maps");

describe("PMS parser", () => {
  test("parses a representative map", async () => {
    const map = await parseMap("ctf_B2b.pms");
    expect(map.version).toBeGreaterThan(0);
    expect(map.polygons.length).toBeGreaterThan(0);
    expect(map.spawnpoints.length).toBeGreaterThan(0);
    expect(map.bounds.maxX).toBeGreaterThan(map.bounds.minX);
    expect(map.bounds.maxY).toBeGreaterThan(map.bounds.minY);
    expect(map.bytesRead).toBeGreaterThan(map.byteLength * 0.55);
    expect(map.trailingBytes).toBeGreaterThanOrEqual(0);
  });

  test("parses every bundled map", async () => {
    const entries = await readdir(mapsRoot);
    const mapNames = entries.filter((entry) => entry.toLowerCase().endsWith(".pms"));
    expect(mapNames.length).toBeGreaterThan(50);

    for (const mapName of mapNames) {
      const map = await parseMap(mapName);
      expect(map.polygons.length, mapName).toBeGreaterThan(0);
      expect(map.bytesRead, mapName).toBeGreaterThan(map.byteLength * 0.45);
      expect(map.trailingBytes, mapName).toBeGreaterThanOrEqual(0);
    }
  });
});

async function parseMap(name: string) {
  const buffer = await Bun.file(resolve(mapsRoot, name)).arrayBuffer();
  return parsePmsMap(buffer);
}
