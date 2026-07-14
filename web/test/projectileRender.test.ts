import { describe, expect, test } from "bun:test";
import {
  projectileBitmapVisible,
  projectileRenderGeometry,
} from "../src/shared/projectileRender";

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
    ).toMatchObject({ headX: 20, headY: 30 });
  });

  test("hides firearm bitmaps through the first two native ticks", () => {
    expect(projectileBitmapVisible(1, 1)).toBe(false);
    expect(projectileBitmapVisible(1, 2)).toBe(false);
    expect(projectileBitmapVisible(1, 2.01)).toBe(true);
    expect(projectileBitmapVisible(2, 1)).toBe(true);
  });
});
