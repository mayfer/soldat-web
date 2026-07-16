import { describe, expect, test } from "bun:test";
import {
  FRAG_GRENADE_EARLY_THROW_MULTIPLIER,
  FRAG_GRENADE_FULL_STRENGTH_FRAME,
  FRAG_GRENADE_MAX_RELEASE_FRAME,
  FRAG_GRENADE_MIN_RELEASE_FRAME,
  FRAG_GRENADE_SPEED,
  isNativeFragGrenadeReleaseFrame,
  nativeFragGrenadeThrow,
} from "../src/shared/grenadeThrow";

describe("native frag grenade throw", () => {
  test("allows release only on integer Throw frames 15 through 36", () => {
    expect(isNativeFragGrenadeReleaseFrame(14)).toBe(false);
    expect(isNativeFragGrenadeReleaseFrame(FRAG_GRENADE_MIN_RELEASE_FRAME)).toBe(true);
    expect(isNativeFragGrenadeReleaseFrame(FRAG_GRENADE_MAX_RELEASE_FRAME)).toBe(true);
    expect(isNativeFragGrenadeReleaseFrame(37)).toBe(false);
    expect(isNativeFragGrenadeReleaseFrame(15.5)).toBe(false);

    expect(throwAt(14)).toBeUndefined();
    expect(throwAt(37)).toBeUndefined();
  });

  test("adds and renormalizes the stock downward arc for horizontal aim", () => {
    const result = throwAt(24)!;
    // Horizontal right aim becomes normalize((1, -1/8)).
    const expectedAimX = 8 / Math.sqrt(65);
    const expectedAimY = -1 / Math.sqrt(65);
    const expectedStrength = Math.fround(24 / FRAG_GRENADE_SPEED);

    expect(result.curvedAim.x).toBeCloseTo(expectedAimX, 7);
    expect(result.curvedAim.y).toBeCloseTo(expectedAimY, 7);
    expect(Math.hypot(result.curvedAim.x, result.curvedAim.y)).toBeCloseTo(1, 7);
    expect(result.throwStrength).toBe(expectedStrength);
    expect(result.velocityPerTick.x).toBeCloseTo(expectedAimX * expectedStrength, 6);
    expect(result.velocityPerTick.y).toBeCloseTo(expectedAimY * expectedStrength, 6);
  });

  test("uses frame divided by speed and the 0.65 multiplier below frame 24", () => {
    const early = throwAt(FRAG_GRENADE_MIN_RELEASE_FRAME)!;
    const frame23 = throwAt(FRAG_GRENADE_FULL_STRENGTH_FRAME - 1)!;
    const frame24 = throwAt(FRAG_GRENADE_FULL_STRENGTH_FRAME)!;

    expect(early.throwStrength).toBeCloseTo(
      (FRAG_GRENADE_MIN_RELEASE_FRAME / FRAG_GRENADE_SPEED) *
        FRAG_GRENADE_EARLY_THROW_MULTIPLIER,
      7,
    );
    expect(frame23.throwStrength).toBeCloseTo(
      (23 / FRAG_GRENADE_SPEED) * FRAG_GRENADE_EARLY_THROW_MULTIPLIER,
      7,
    );
    expect(frame24.throwStrength).toBe(Math.fround(24 / FRAG_GRENADE_SPEED));
    expect(frame24.throwStrength).toBeGreaterThan(frame23.throwStrength);
  });

  test("inherits the full player velocity before applying the hand offset", () => {
    const result = nativeFragGrenadeThrow({
      releaseFrame: 30,
      handPosition: { x: 100, y: 50 },
      cursorPosition: { x: 100, y: -50 },
      playerVelocityPerTick: { x: 0.5, y: -0.25 },
    })!;

    // Vertical aim has no arc. Frame 30 gives strength 6, then inherited
    // velocity 1 adds (0.5, -0.25). Origin is hand + velocity*3 with Y-2.
    expect(result.curvedAim).toEqual({ x: 0, y: -1 });
    expect(result.velocityPerTick).toEqual({ x: 0.5, y: -6.25 });
    expect(result.origin).toEqual({ x: 101.5, y: 29.25 });
  });

  test("derives cursor direction from hand position and leaves inputs untouched", () => {
    const handPosition = { x: 10, y: 20 };
    const cursorPosition = { x: 13, y: 24 };
    const playerVelocityPerTick = { x: -0.25, y: 0.125 };
    const result = nativeFragGrenadeThrow({
      releaseFrame: 36,
      handPosition,
      cursorPosition,
      playerVelocityPerTick,
    })!;

    expect(result.curvedAim.x).toBeGreaterThan(0.6);
    expect(result.curvedAim.y).toBeLessThan(0.8);
    expect(Math.hypot(result.curvedAim.x, result.curvedAim.y)).toBeCloseTo(1, 7);
    expect(handPosition).toEqual({ x: 10, y: 20 });
    expect(cursorPosition).toEqual({ x: 13, y: 24 });
    expect(playerVelocityPerTick).toEqual({ x: -0.25, y: 0.125 });
  });

  test("matches native near-zero normalization and rejects invalid coordinates", () => {
    const still = nativeFragGrenadeThrow({
      releaseFrame: 24,
      handPosition: { x: 10, y: 10 },
      cursorPosition: { x: 10, y: 10 },
      playerVelocityPerTick: { x: 0, y: 0 },
    })!;
    expect(still.curvedAim).toEqual({ x: 0, y: 0 });
    expect(still.velocityPerTick).toEqual({ x: 0, y: 0 });
    expect(still.origin).toEqual({ x: 10, y: 8 });

    expect(() => nativeFragGrenadeThrow({
      releaseFrame: 24,
      handPosition: { x: Number.NaN, y: 0 },
      cursorPosition: { x: 1, y: 0 },
      playerVelocityPerTick: { x: 0, y: 0 },
    })).toThrow(RangeError);
  });
});

function throwAt(releaseFrame: number) {
  return nativeFragGrenadeThrow({
    releaseFrame,
    handPosition: { x: 0, y: 0 },
    cursorPosition: { x: 100, y: 0 },
    playerVelocityPerTick: { x: 0, y: 0 },
  });
}
