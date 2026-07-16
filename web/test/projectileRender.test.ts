import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  projectileBitmapVisible,
  projectileRenderGeometry,
  THROWN_KNIFE_PIVOT_X,
  THROWN_KNIFE_PIVOT_Y,
  THROWN_KNIFE_TEXTURE_SCALE,
  THROWN_KNIFE_TIMEOUT_TICKS,
  thrownKnifeAuthoritativeRenderState,
  thrownKnifeCanvasRotation,
  thrownKnifeCreationRenderState,
} from "../src/shared/projectileRender";
import { SOLDAT_BULLET_GRAVITY_TICK } from "../src/shared/sim";

const KNIFE_GRAVITY = SOLDAT_BULLET_GRAVITY_TICK;
const KNIFE_DAMPING = Math.fround(0.99);

describe("native projectile presentation", () => {
  test("renders a plain bullet one velocity tick ahead of BulletPos", () => {
    expect(
      projectileRenderGeometry({
        x: 119,
        y: 38.5,
        previousX: 101,
        previousY: 38,
        bulletStyle: 1,
      }),
    ).toEqual({
      angle: Math.atan2(0.5, 18),
      headX: 137,
      headY: 39,
      speedPerTick: Math.hypot(18, 0.5),
      velocityX: 18,
      velocityY: 0.5,
    });
  });

  test("prefers render velocity, then authoritative velocity, then knife derivation", () => {
    const base = {
      x: 109,
      y: 42,
      previousX: 100,
      previousY: 40,
      bulletStyle: 13,
    };
    const derivedX = Math.fround(Math.fround(9) * KNIFE_DAMPING);
    const derivedY = Math.fround(Math.fround(2) * KNIFE_DAMPING);
    expect(projectileRenderGeometry(base)).toMatchObject({
      headX: 109 + derivedX,
      headY: 42 + derivedY,
      velocityX: derivedX,
      velocityY: derivedY,
    });
    expect(projectileRenderGeometry({ ...base, vx: 480, vy: -120 })).toMatchObject({
      headX: 117,
      headY: 40,
      velocityX: 8,
      velocityY: -2,
    });
    expect(
      projectileRenderGeometry({
        ...base,
        vx: 480,
        vy: -120,
        renderVelocityX: 7.25,
        renderVelocityY: 1.5,
      }),
    ).toMatchObject({
      headX: 116.25,
      headY: 43.5,
      velocityX: 7.25,
      velocityY: 1.5,
    });
  });

  test("does not add the velocity render lead to a grenade", () => {
    expect(
      projectileRenderGeometry({
        x: 20,
        y: 30,
        previousX: 18,
        previousY: 29,
        bulletStyle: 2,
      }),
    ).toMatchObject({ headX: 20, headY: 30, velocityX: 2, velocityY: 1 });
  });

  test("uses the native knife asset dimensions, scale, and center pivot", async () => {
    const png = new DataView(
      await Bun.file(
        resolve(
          import.meta.dir,
          "../../soldat-base-master/shared/weapons-gfx/knife.png",
        ),
      ).arrayBuffer(),
    );
    const textureWidth = png.getUint32(16);
    const textureHeight = png.getUint32(20);
    expect(textureWidth).toBe(37);
    expect(textureHeight).toBe(9);
    expect(THROWN_KNIFE_TEXTURE_SCALE).toBe(1 / 4.5);
    expect(textureWidth * THROWN_KNIFE_TEXTURE_SCALE).toBeCloseTo(8.2222222222, 10);
    expect(textureHeight * THROWN_KNIFE_TEXTURE_SCALE).toBe(2);
    expect(THROWN_KNIFE_PIVOT_X).toBe(4);
    expect(THROWN_KNIFE_PIVOT_Y).toBe(1);
    expect(THROWN_KNIFE_PIVOT_X).toBeCloseTo(
      (textureWidth * THROWN_KNIFE_TEXTURE_SCALE) / 2,
      0,
    );
    expect(THROWN_KNIFE_PIVOT_Y).toBe(
      (textureHeight * THROWN_KNIFE_TEXTURE_SCALE) / 2,
    );
  });

  test("uses native Gfx rotation signs and timeout phase", () => {
    expect(THROWN_KNIFE_TIMEOUT_TICKS).toBe(420);
    expect(thrownKnifeCanvasRotation(420, 9)).toBe(-420 / Math.PI);
    expect(thrownKnifeCanvasRotation(420, -9)).toBe(420 / Math.PI);
    expect(
      thrownKnifeCanvasRotation(419, 9) - thrownKnifeCanvasRotation(420, 9),
    ).toBeCloseTo(1 / Math.PI, 12);
    expect(
      thrownKnifeCanvasRotation(419, -9) - thrownKnifeCanvasRotation(420, -9),
    ).toBeCloseTo(-1 / Math.PI, 12);
  });

  test("reconstructs the exact local creation interval at t0 and t1", () => {
    const firstX = Math.fround(9);
    const firstY = KNIFE_GRAVITY;
    const retainedX = Math.fround(firstX * KNIFE_DAMPING);
    const retainedY = Math.fround(firstY * KNIFE_DAMPING);
    const projectile = {
      previousX: 0,
      previousY: 0,
      x: firstX,
      y: firstY,
    };

    expect(thrownKnifeCreationRenderState(projectile, 0)).toEqual({
      x: 0,
      y: 0,
      velocityX: firstX,
      velocityY: 0,
      timeoutTicks: 420,
    });
    expect(thrownKnifeCreationRenderState(projectile, 0.5)).toEqual({
      x: firstX * 0.5,
      y: firstY * 0.5,
      velocityX: firstX + (retainedX - firstX) * 0.5,
      velocityY: retainedY * 0.5,
      timeoutTicks: 419.5,
    });
    expect(thrownKnifeCreationRenderState(projectile, 1)).toEqual({
      x: firstX,
      y: firstY,
      velocityX: retainedX,
      velocityY: retainedY,
      timeoutTicks: 419,
    });
  });

  test("extrapolates from the current authoritative state without replaying creation", () => {
    const currentX = Math.fround(9);
    const currentY = KNIFE_GRAVITY;
    const currentVelocityX = Math.fround(9 * KNIFE_DAMPING);
    const currentVelocityY = Math.fround(KNIFE_GRAVITY * KNIFE_DAMPING);
    const nextMovementY = Math.fround(currentVelocityY + KNIFE_GRAVITY);
    const nextX = Math.fround(currentX + currentVelocityX);
    const nextY = Math.fround(currentY + nextMovementY);
    const nextVelocityX = Math.fround(currentVelocityX * KNIFE_DAMPING);
    const nextVelocityY = Math.fround(nextMovementY * KNIFE_DAMPING);
    const projectile = {
      x: currentX,
      y: currentY,
      vx: currentVelocityX * 60,
      vy: currentVelocityY * 60,
      timeoutTicks: 419,
    };

    expect(thrownKnifeAuthoritativeRenderState(projectile, 0)).toEqual({
      x: currentX,
      y: currentY,
      velocityX: currentVelocityX,
      velocityY: currentVelocityY,
      timeoutTicks: 419,
    });
    expect(thrownKnifeAuthoritativeRenderState(projectile, 0.5)).toEqual({
      x: currentX + (nextX - currentX) * 0.5,
      y: currentY + (nextY - currentY) * 0.5,
      velocityX: currentVelocityX + (nextVelocityX - currentVelocityX) * 0.5,
      velocityY: currentVelocityY + (nextVelocityY - currentVelocityY) * 0.5,
      timeoutTicks: 418.5,
    });
    expect(thrownKnifeAuthoritativeRenderState(projectile, 1)).toEqual({
      x: nextX,
      y: nextY,
      velocityX: nextVelocityX,
      velocityY: nextVelocityY,
      timeoutTicks: 418,
    });
  });

  test("hides firearm bitmaps through the first two native ticks", () => {
    expect(projectileBitmapVisible(1, 1)).toBe(false);
    expect(projectileBitmapVisible(1, 2)).toBe(false);
    expect(projectileBitmapVisible(1, 2.01)).toBe(true);
    expect(projectileBitmapVisible(2, 1)).toBe(true);
  });
});
