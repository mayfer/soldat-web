import { describe, expect, test } from "bun:test";
import type { SnapshotWeaponPickup } from "../src/shared/protocol";
import type { PmsMap } from "../src/shared/pms";
import {
  DROPPED_KNIFE_DRAW_OFFSET_Y,
  DROPPED_KNIFE_PIVOT_X,
  DROPPED_KNIFE_PIVOT_Y,
  DROPPED_KNIFE_TEXTURE_SCALE,
  droppedKnifeRenderGeometry,
  extrapolateDroppedKnifePickup,
  weaponPickupBitmapVisible,
} from "../src/shared/weaponPickupRender";

describe("native dropped-knife rendering", () => {
  test("uses Things.pas Pos[1], two-point angle, pivot, and stock texture scale", () => {
    const pickup = knifePickup({
      x: 100,
      y: 50,
      point2X: 100,
      point2Y: 57.2,
    });

    expect(droppedKnifeRenderGeometry(pickup)).toEqual({
      drawX: 100,
      drawY: 47,
      pivotX: 0,
      pivotY: 2,
      rotation: Math.PI / 2,
    });
    expect(DROPPED_KNIFE_DRAW_OFFSET_Y).toBe(-3);
    expect(DROPPED_KNIFE_PIVOT_X).toBe(0);
    expect(DROPPED_KNIFE_PIVOT_Y).toBe(2);
    expect(DROPPED_KNIFE_TEXTURE_SCALE).toBe(1 / 4.5);
  });

  test("uses the Gfx-effective positive Angle2Points rotation", () => {
    const pickup = knifePickup({
      x: -4,
      y: 8,
      point2X: -10,
      point2Y: 2,
    });

    expect(droppedKnifeRenderGeometry(pickup)?.rotation).toBeCloseTo(5 * Math.PI / 4, 12);
  });

  test("falls back when the two-point skeleton state is unavailable", () => {
    expect(droppedKnifeRenderGeometry(knifePickup({ point2X: undefined }))).toBeUndefined();
    expect(droppedKnifeRenderGeometry({
      ...knifePickup(),
      weaponName: "Ak-74",
    })).toBeUndefined();
  });

  test("continues the full Pos/OldPos knife Thing state between snapshots", () => {
    const pickup = knifePickup({
      x: 10,
      y: 20,
      oldX: 9,
      oldY: 20,
      point2X: 17.2,
      point2Y: 20,
      point2OldX: 16.2,
      point2OldY: 20,
      staticType: false,
      ownerTeam: 2,
    });
    const advanced = extrapolateDroppedKnifePickup(pickup, airMap(), 1);

    expect(advanced.ageTicks).toBe(41);
    expect(advanced.oldX).toBe(10);
    expect(advanced.oldY).toBe(20);
    expect(advanced.point2OldX).toBe(Math.fround(17.2));
    expect(advanced.point2OldY).toBe(20);
    expect(advanced.x).toBeGreaterThan(10.9);
    expect(advanced.point2X).toBeGreaterThan(18.1);
    expect(Math.hypot(
      advanced.point2X! - advanced.x,
      advanced.point2Y! - advanced.y,
    )).toBeCloseTo(7.2, 5);

    const frozenHistory = extrapolateDroppedKnifePickup({
      ...pickup,
      oldX: pickup.x,
      point2OldX: pickup.point2X,
    }, airMap(), 1);
    expect(advanced.x).toBeGreaterThan(frozenHistory.x + 0.9);
  });

  test("matches the native final-300-tick weapon blink cadence", () => {
    expect(weaponPickupBitmapVisible(899)).toBe(true); // timeout 301
    expect(weaponPickupBitmapVisible(900)).toBe(true); // timeout 300
    expect(weaponPickupBitmapVisible(901)).toBe(true); // timeout 299, mod 5
    expect(weaponPickupBitmapVisible(903)).toBe(true); // timeout 297, mod 3
    expect(weaponPickupBitmapVisible(904)).toBe(false); // timeout 296, mod 2
    expect(weaponPickupBitmapVisible(906)).toBe(false); // timeout 294, mod 0
    expect(weaponPickupBitmapVisible(907)).toBe(true); // timeout 293, mod 5
  });
});

function knifePickup(
  overrides: Partial<SnapshotWeaponPickup> = {},
): SnapshotWeaponPickup {
  return {
    id: 7,
    weaponIndex: 14,
    weaponName: "Combat Knife",
    ammo: 1,
    x: 10,
    y: 20,
    vx: 0,
    vy: 0,
    ageTicks: 40,
    oldX: 10,
    oldY: 20,
    point2X: 17.2,
    point2Y: 20,
    point2OldX: 17.2,
    point2OldY: 20,
    staticType: false,
    ownerTeam: 0,
    ...overrides,
  };
}

function airMap(): PmsMap {
  const sectors = [];
  for (let x = -1; x <= 1; x += 1) {
    for (let y = -1; y <= 1; y += 1) {
      sectors.push({ x, y, polygons: [] });
    }
  }
  return {
    sectorsDivision: 1_000,
    sectorsNum: 1,
    sectors,
    polygons: [],
    colliders: [],
  } as unknown as PmsMap;
}
