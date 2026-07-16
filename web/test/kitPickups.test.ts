import { describe, expect, test } from "bun:test";
import type { PmsSpawnpoint } from "../src/shared/pms";
import {
  applyNativeInitialKitScatter,
  NATIVE_MAP_KIT_SPAWN_TEAM,
  NATIVE_MAX_SPAWNPOINTS,
  selectNativeKitSpawn,
  type NativeKitRandom,
} from "../src/shared/kitPickups";

function spawn(
  x: number,
  y: number,
  team: number,
  active = true,
): PmsSpawnpoint {
  return { active, x, y, team };
}

function sequenceRandom(...samples: number[]): NativeKitRandom {
  let index = 0;
  return () => {
    const sample = samples[index];
    if (sample === undefined) throw new Error("deterministic random sequence exhausted");
    index += 1;
    return sample;
  };
}

describe("native map kit spawn selection", () => {
  test("uses PMS team 8 for medical kits and team 7 for grenade kits", () => {
    expect(NATIVE_MAP_KIT_SPAWN_TEAM).toEqual({ medical: 8, grenade: 7 });
    const spawnpoints = [spawn(70, 80, 7), spawn(80, 90, 8)];
    expect(
      selectNativeKitSpawn(spawnpoints, "medical", {
        random: sequenceRandom(0, 0.5, 0.5),
      }),
    ).toMatchObject({ spawnIndex: 1, requestedTeam: 8, source: "requested" });
    expect(
      selectNativeKitSpawn(spawnpoints, "grenade", {
        random: sequenceRandom(0, 0.5, 0.5),
      }),
    ).toMatchObject({ spawnIndex: 0, requestedTeam: 7, source: "requested" });
  });

  test("avoids LastSpawn while another active exact-team spawn exists", () => {
    const spawnpoints = [
      spawn(5, 5, 8, false),
      spawn(10, 20, 8),
      spawn(30, 40, 8),
      spawn(50, 60, 7),
    ];
    const selection = selectNativeKitSpawn(spawnpoints, "medical", {
      previousSpawnIndex: 1,
      random: sequenceRandom(0.99, 0.999, 0.999),
    });
    expect(selection).toMatchObject({
      spawnIndex: 2,
      requestedTeam: 8,
      source: "requested",
      position: { x: 33, y: 39 },
    });
  });

  test("reuses LastSpawn when it is the only active exact-team point", () => {
    const selection = selectNativeKitSpawn(
      [spawn(10, 20, 8), spawn(30, 40, 7)],
      "medical",
      {
        previousSpawnIndex: 0,
        random: sequenceRandom(0.75, 0, 0.5),
      },
    );
    expect(selection).toMatchObject({
      spawnIndex: 0,
      source: "previous",
      position: { x: 6, y: 18 },
    });
  });

  test("falls back to all active points and never includes inactive points", () => {
    const selection = selectNativeKitSpawn(
      [
        spawn(100, 100, 8, false),
        spawn(20, 30, 0),
        spawn(40, 50, 7),
        spawn(200, 200, 0, false),
      ],
      "medical",
      { random: sequenceRandom(0.75, 0, 0) },
    );
    expect(selection).toMatchObject({
      spawnIndex: 2,
      requestedTeam: 8,
      source: "fallback",
      position: { x: 36, y: 46 },
    });
  });

  test("returns undefined without consuming randomness when no point is active", () => {
    let calls = 0;
    const random = () => {
      calls += 1;
      return 0;
    };
    expect(
      selectNativeKitSpawn(
        [spawn(10, 10, 8, false), spawn(20, 20, 7, false)],
        "medical",
        { random },
      ),
    ).toBeUndefined();
    expect(calls).toBe(0);
  });

  test("honors the source limit of 255 PMS spawn points", () => {
    const spawnpoints = Array.from(
      { length: NATIVE_MAX_SPAWNPOINTS },
      (_, index) => spawn(index, index, 0, false),
    );
    spawnpoints.push(spawn(999, 999, 8));
    expect(
      selectNativeKitSpawn(spawnpoints, "medical", {
        random: () => {
          throw new Error("an out-of-range spawn must not consume randomness");
        },
      }),
    ).toBeUndefined();
  });

  test("uses deterministic native jitter ranges and call order", () => {
    const selection = selectNativeKitSpawn(
      [spawn(10, 20, 8), spawn(100, 200, 8)],
      "medical",
      { random: sequenceRandom(0.5, 0.25, 0.75) },
    );
    expect(selection).toMatchObject({
      spawnIndex: 1,
      position: { x: 98, y: 199 },
    });

    const scattered = applyNativeInitialKitScatter(
      selection!.position,
      sequenceRandom(0, 0.999999),
    );
    expect(scattered.x).toBe(73);
    expect(scattered.y).toBeCloseTo(223.99, 4);
  });

  test("rejects invalid injected random values", () => {
    expect(() =>
      selectNativeKitSpawn([spawn(0, 0, 8)], "medical", {
        random: () => 1,
      }),
    ).toThrow(/\[0, 1\)/);
  });
});
