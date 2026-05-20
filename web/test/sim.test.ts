import { describe, expect, test } from "bun:test";
import type { PmsMap, PmsPolygon, PmsVertex, Rgba } from "../src/shared/pms";
import {
  createEmptyInput,
  fireOriginForPlayer,
  jetFuelLimitForMap,
  stepPlayer,
  type SimPlayer,
} from "../src/shared/sim";
import { heldWeaponMuzzleLocalOffset } from "../src/shared/weaponGeometry";

describe("player movement simulation", () => {
  test("keeps an idle player planted on ordinary slopes", () => {
    const player = testPlayer(0, 39);
    const map = slopeMap();

    for (let i = 0; i < 180; i += 1) {
      stepPlayer(player, map, 1 / 60);
    }

    expect(player.onGround).toBe(true);
    expect(Math.abs(player.x)).toBeLessThan(1);
    expect(Math.abs(player.vx)).toBeLessThan(0.001);
    expect(Math.abs(player.vy)).toBeLessThan(0.001);
  });

  test("still allows deliberate movement on slopes", () => {
    const player = testPlayer(0, 39);
    const map = slopeMap();
    player.input.right = true;

    for (let i = 0; i < 30; i += 1) {
      stepPlayer(player, map, 1 / 60);
    }

    expect(player.x).toBeGreaterThan(20);
  });

  test("uses Soldat's map jet quickfix for maximum fuel", () => {
    expect(jetFuelLimitForMap(slopeMap())).toBe(238);
  });

  test("regenerates jets in air at half the grounded rate when jet is released", () => {
    const map = slopeMap();
    const grounded = testPlayer(0, 39);
    grounded.jetFuel = 100;
    grounded.onGround = true;

    const airborne = testPlayer(0, -180);
    airborne.jetFuel = 100;
    airborne.onGround = false;

    stepPlayer(grounded, map, 1 / 60);
    stepPlayer(airborne, map, 1 / 60);

    expect(grounded.jetFuel).toBeCloseTo(101, 5);
    expect(airborne.jetFuel).toBeCloseTo(100.5, 5);
  });

  test("does not regenerate empty jets while the jet key is held", () => {
    const player = testPlayer(0, -180);
    player.jetFuel = 0;
    player.onGround = true;
    player.input.jet = true;

    stepPlayer(player, slopeMap(), 1 / 60);

    expect(player.jetFuel).toBe(0);
  });

  test("spawns bullets at the shared held weapon muzzle", () => {
    const player = testPlayer(100, 50);
    player.input.aimX = 300;
    player.input.aimY = 38;

    const muzzle = heldWeaponMuzzleLocalOffset("Ak-74", { x: 1, y: 0 });
    const origin = fireOriginForPlayer(player, "Ak-74");

    expect(origin.x).toBeCloseTo(player.x + muzzle.x, 5);
    expect(origin.y).toBeCloseTo(player.y + muzzle.y, 5);
  });

  test("mirrors the shared held weapon muzzle when firing left", () => {
    const player = testPlayer(100, 50);
    player.input.aimX = -100;
    player.input.aimY = 38;

    const muzzle = heldWeaponMuzzleLocalOffset("Ak-74", { x: 1, y: 0 });
    const origin = fireOriginForPlayer(player, "Ak-74");

    expect(origin.x).toBeCloseTo(player.x - muzzle.x, 5);
    expect(origin.y).toBeCloseTo(player.y + muzzle.y, 5);
  });
});

function testPlayer(x: number, y: number): SimPlayer {
  return {
    id: "test",
    name: "Test",
    color: "#fff",
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 14,
    health: 100,
    jetFuel: 200,
    onGround: true,
    groundNormalX: 0,
    groundNormalY: -1,
    groundPolyType: 0,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: false,
    wasFiring: false,
    fireCooldown: 0,
    weaponIndex: 2,
    ammoByWeapon: {},
    reloadTimer: 0,
    reloadDuration: 0,
    reloadWeaponIndex: undefined,
    reloadAmmo: 0,
    kills: 0,
    deaths: 0,
    input: createEmptyInput(),
  };
}

function slopeMap(): PmsMap {
  const slope = polygon([
    vertex(-220, 0),
    vertex(220, 80),
    vertex(220, 240),
  ]);
  return {
    version: 1,
    name: "slope-test",
    texture: "default.png",
    backgroundTop: color(),
    backgroundBottom: color(),
    jetAmount: 200,
    grenades: 0,
    medikits: 0,
    weather: 0,
    steps: 0,
    randomId: 0,
    polygons: [slope],
    scenery: [],
    props: [],
    colliders: [],
    spawnpoints: [{ active: true, x: 0, y: 39, team: 0 }],
    waypoints: [],
    bounds: { minX: -240, minY: -40, maxX: 260, maxY: 280 },
    bytesRead: 0,
    trailingBytes: 0,
    byteLength: 0,
  };
}

function polygon(vertices: [PmsVertex, PmsVertex, PmsVertex], type = 0): PmsPolygon {
  const xs = vertices.map((point) => point.x);
  const ys = vertices.map((point) => point.y);
  return {
    vertices,
    normals: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ],
    type,
    bounds: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
  };
}

function vertex(x: number, y: number): PmsVertex {
  return {
    x,
    y,
    z: 0,
    rhw: 1,
    color: color(),
    tu: 0,
    tv: 0,
  };
}

function color(): Rgba {
  return { r: 255, g: 255, b: 255, a: 255 };
}
