import { readdir } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { parsePmsMap, type PmsMap } from "../shared/pms";

export const BASE_ROOT = resolve(
  Bun.env.SOLDAT_BASE_ROOT ?? resolve(import.meta.dir, "../../../soldat-base-master"),
);
export const MAP_ROOT = resolve(BASE_ROOT, "shared/maps");
export const DEFAULT_MAP = "ctf_B2b.pms";

const mapCache = new Map<string, PmsMap>();
let mapListCache: string[] | undefined;

export async function listMaps(): Promise<string[]> {
  if (mapListCache) {
    return mapListCache;
  }
  const entries = await readdir(MAP_ROOT, { withFileTypes: true });
  mapListCache = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".pms"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  return mapListCache;
}

export async function normalizeMapName(name: string | undefined): Promise<string> {
  const maps = await listMaps();
  if (!name) {
    return DEFAULT_MAP;
  }
  const decoded = decodeURIComponent(name);
  const match = maps.find((map) => map.toLowerCase() === decoded.toLowerCase());
  return match ?? DEFAULT_MAP;
}

export async function loadMap(name: string | undefined): Promise<PmsMap> {
  const normalized = await normalizeMapName(name);
  const cached = mapCache.get(normalized);
  if (cached) {
    return cached;
  }
  const file = Bun.file(resolve(MAP_ROOT, normalized));
  const map = parsePmsMap(await file.arrayBuffer());
  mapCache.set(normalized, map);
  return map;
}

export function isInsideBaseRoot(path: string): boolean {
  const relative = path.startsWith(BASE_ROOT + sep) || path === BASE_ROOT;
  return relative && !path.includes(`${sep}..${sep}`);
}
