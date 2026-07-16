import { describe, expect, test } from "bun:test";
import {
  evaluateNativeExplosion,
  isInsideNativeExplosionRadius,
  NATIVE_EXPLOSION_NO_COLLISION,
  NATIVE_EXPLOSION_PROFILES,
  nativeExplosionCanAffect,
  nativeExplosionDamageAtDistance,
  nativeExplosionPushAtPoint,
} from "../src/shared/explosionDamage";

describe("native explosion damage", () => {
  test("uses the original weapon profiles and strict radii", () => {
    expect(NATIVE_EXPLOSION_PROFILES.m79).toEqual({
      radius: 64,
      hitMultiply: 1550,
      bodyModifierScale: 1,
      verticalPushScale: 2,
    });
    expect(NATIVE_EXPLOSION_PROFILES.law).toEqual(
      NATIVE_EXPLOSION_PROFILES.m79,
    );
    expect(NATIVE_EXPLOSION_PROFILES.frag).toEqual({
      radius: 85,
      hitMultiply: 1500,
      bodyModifierScale: 1,
      verticalPushScale: 2,
    });
    expect(NATIVE_EXPLOSION_PROFILES.cluster).toEqual({
      radius: 35,
      hitMultiply: 1500,
      bodyModifierScale: 0.5,
      verticalPushScale: 1,
    });

    expect(isInsideNativeExplosionRadius("m79", 63.999)).toBe(true);
    expect(isInsideNativeExplosionRadius("m79", 64)).toBe(false);
    expect(isInsideNativeExplosionRadius("frag", 84.999)).toBe(true);
    expect(isInsideNativeExplosionRadius("frag", 85)).toBe(false);
    expect(isInsideNativeExplosionRadius("cluster", 35)).toBe(false);
  });

  test("applies HitMultiply * body modifier / (distance + 1)", () => {
    expect(nativeExplosionDamageAtDistance("m79", 0)).toBe(1550);
    expect(nativeExplosionDamageAtDistance("law", 10, 1.15)).toBeCloseTo(
      (1550 * 1.15) / 11,
      12,
    );
    expect(nativeExplosionDamageAtDistance("frag", 20, 0.9)).toBeCloseTo(
      (1500 * 0.9) / 21,
      12,
    );
    expect(nativeExplosionDamageAtDistance("m79", 64)).toBe(0);
    expect(nativeExplosionDamageAtDistance("frag", 85)).toBe(0);
  });

  test("halves cluster damage before inverse-distance falloff", () => {
    expect(nativeExplosionDamageAtDistance("cluster", 0)).toBe(750);
    expect(nativeExplosionDamageAtDistance("cluster", 9, 1.2)).toBe(
      (1500 * 1.2 * 0.5) / 10,
    );
    expect(nativeExplosionDamageAtDistance("cluster", 35)).toBe(0);
  });

  test("pushes away from the explosion with native vertical scaling", () => {
    // Distance is 5, so native scale is 3.75 / (5 + 1) = 0.625.
    expect(nativeExplosionPushAtPoint("m79", { x: 0, y: 0 }, { x: 3, y: 4 }))
      .toEqual({ x: 1.875, y: 5 });
    expect(nativeExplosionPushAtPoint("frag", { x: 0, y: 0 }, { x: -3, y: -4 }))
      .toEqual({ x: -1.875, y: -5 });
    expect(nativeExplosionPushAtPoint("cluster", { x: 0, y: 0 }, { x: 3, y: 4 }))
      .toEqual({ x: 1.875, y: 2.5 });
    expect(nativeExplosionPushAtPoint("law", { x: 0, y: 0 }, { x: 64, y: 0 }))
      .toEqual({ x: 0, y: 0 });
  });

  test("keeps self damage eligible unless the native mask disables it", () => {
    expect(nativeExplosionCanAffect("self")).toBe(true);
    expect(
      nativeExplosionCanAffect("self", NATIVE_EXPLOSION_NO_COLLISION.self),
    ).toBe(false);
    expect(
      nativeExplosionCanAffect("team", NATIVE_EXPLOSION_NO_COLLISION.team),
    ).toBe(false);
    expect(
      nativeExplosionCanAffect("enemy", NATIVE_EXPLOSION_NO_COLLISION.enemy),
    ).toBe(false);
    expect(
      nativeExplosionCanAffect("self", NATIVE_EXPLOSION_NO_COLLISION.team),
    ).toBe(true);
  });

  test("evaluates splash without mutating either point", () => {
    const explosion = { x: 10, y: -2 };
    const target = { x: 13, y: 2 };
    expect(evaluateNativeExplosion("law", explosion, target, 0.9)).toEqual({
      distance: 5,
      withinRadius: true,
      damage: (1550 * 0.9) / 6,
      push: { x: 1.875, y: 5 },
    });
    expect(explosion).toEqual({ x: 10, y: -2 });
    expect(target).toEqual({ x: 13, y: 2 });
  });
});
