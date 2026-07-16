import type { PmsSpawnpoint, Vec2 } from "./pms";

/** PMS spawn-point team codes used by medical and grenade kits. */
export const NATIVE_MAP_KIT_SPAWN_TEAM = {
  medical: 8,
  grenade: 7,
} as const;

/** Reserved snapshot weapon identities; stock weapons occupy only 0..19. */
export const MAP_KIT_SNAPSHOT_IDENTITY = {
  medical: { weaponIndex: 254, weaponName: "Medical Kit" },
  grenade: { weaponIndex: 255, weaponName: "Grenade Kit" },
} as const;

export function snapshotMapKitKind(
  weaponIndex: number,
  weaponName?: string,
): NativeMapKitKind | undefined {
  if (
    weaponIndex === MAP_KIT_SNAPSHOT_IDENTITY.medical.weaponIndex ||
    weaponName === MAP_KIT_SNAPSHOT_IDENTITY.medical.weaponName
  ) return "medical";
  if (
    weaponIndex === MAP_KIT_SNAPSHOT_IDENTITY.grenade.weaponIndex ||
    weaponName === MAP_KIT_SNAPSHOT_IDENTITY.grenade.weaponName
  ) return "grenade";
  return undefined;
}

export const NATIVE_INITIAL_KIT_SCATTER_RADIUS = 25;
export const NATIVE_MAX_SPAWNPOINTS = 255;

export type NativeMapKitKind = keyof typeof NATIVE_MAP_KIT_SPAWN_TEAM;
export type NativeKitRandom = () => number;
export type NativeKitSpawnSource = "requested" | "previous" | "fallback";

export type NativeKitSpawnOptions = Readonly<{
  /** Zero-based index in the parsed PMS spawnpoint array. */
  previousSpawnIndex?: number;
  /** Must return values in [0, 1), matching Pascal Random's source range. */
  random?: NativeKitRandom;
}>;

export type NativeKitSpawnSelection = Readonly<{
  /** Zero-based index in the parsed PMS spawnpoint array. */
  spawnIndex: number;
  spawnpoint: PmsSpawnpoint;
  requestedTeam: number;
  source: NativeKitSpawnSource;
  /** Position after SpawnBoxes' native `-4 + Random(...)` jitter. */
  position: Vec2;
}>;

/**
 * Pure SpawnBoxes equivalent for persistent map medikit/grenade crates.
 *
 * Active exact-team spawns are preferred and LastSpawn is omitted whenever
 * another exact spawn exists. If LastSpawn is the only exact spawn, native
 * reuses it. If no exact spawn exists, SpawnBoxes selects from all active
 * points and reports failure to its caller; `source: "fallback"` preserves
 * that signal while still returning the position that SpawnBoxes calculated.
 */
export function selectNativeKitSpawn(
  spawnpoints: readonly PmsSpawnpoint[],
  kind: NativeMapKitKind,
  options: NativeKitSpawnOptions = {},
): NativeKitSpawnSelection | undefined {
  const requestedTeam = NATIVE_MAP_KIT_SPAWN_TEAM[kind];
  const previousSpawnIndex = options.previousSpawnIndex;
  const random = options.random ?? Math.random;
  const requested: number[] = [];
  let previous: number | undefined;

  const spawnpointCount = Math.min(spawnpoints.length, NATIVE_MAX_SPAWNPOINTS);
  for (let index = 0; index < spawnpointCount; index += 1) {
    const spawnpoint = spawnpoints[index];
    if (!spawnpoint?.active || spawnpoint.team !== requestedTeam) continue;
    if (index === previousSpawnIndex) {
      previous = index;
    } else {
      requested.push(index);
    }
  }

  let candidates = requested;
  let source: NativeKitSpawnSource = "requested";
  if (candidates.length === 0 && previous !== undefined) {
    candidates = [previous];
    source = "previous";
  } else if (candidates.length === 0) {
    candidates = activeSpawnIndices(spawnpoints);
    source = "fallback";
  }

  if (candidates.length === 0) return undefined;
  const spawnIndex = candidates[nativeRandomInt(random, candidates.length)]!;
  const spawnpoint = spawnpoints[spawnIndex]!;
  return {
    spawnIndex,
    spawnpoint,
    requestedTeam,
    source,
    position: {
      x: Math.fround(spawnpoint.x - 4 + nativeRandomInt(random, 8)),
      y: Math.fround(spawnpoint.y - 4 + nativeRandomInt(random, 4)),
    },
  };
}

/**
 * Applies SpawnThings' second, initial-spawn-only jitter. Pascal Random(5000)
 * makes each axis range from -25.00 through +24.99 in 0.01-unit increments.
 */
export function applyNativeInitialKitScatter(
  position: Vec2,
  random: NativeKitRandom = Math.random,
): Vec2 {
  assertFinitePoint(position);
  const randomSteps = Math.round(2 * 100 * NATIVE_INITIAL_KIT_SCATTER_RADIUS);
  return {
    x: Math.fround(
      position.x - NATIVE_INITIAL_KIT_SCATTER_RADIUS +
        nativeRandomInt(random, randomSteps) / 100,
    ),
    y: Math.fround(
      position.y - NATIVE_INITIAL_KIT_SCATTER_RADIUS +
        nativeRandomInt(random, randomSteps) / 100,
    ),
  };
}

function activeSpawnIndices(spawnpoints: readonly PmsSpawnpoint[]): number[] {
  const active: number[] = [];
  const spawnpointCount = Math.min(spawnpoints.length, NATIVE_MAX_SPAWNPOINTS);
  for (let index = 0; index < spawnpointCount; index += 1) {
    if (spawnpoints[index]?.active) active.push(index);
  }
  return active;
}

function nativeRandomInt(random: NativeKitRandom, upperExclusive: number): number {
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError("random must return a finite value in [0, 1)");
  }
  return Math.floor(sample * upperExclusive);
}

function assertFinitePoint(point: Vec2): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError("position must contain finite coordinates");
  }
}
