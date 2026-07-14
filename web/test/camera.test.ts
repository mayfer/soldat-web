import { describe, expect, test } from "bun:test";
import {
  soldatCameraAimOffset,
  stepSoldatCamera,
  stepSoldatCameraElapsed,
} from "../src/shared/camera";

describe("OpenSoldat camera", () => {
  test("matches the native 640x480 default-aim correction", () => {
    expect(soldatCameraAimOffset({ x: 640, y: 480 }, 640, 480)).toEqual({
      x: 320 / 7,
      y: 240 / 7,
    });
  });

  test("retains the native widescreen/sniper correction term", () => {
    const offset = soldatCameraAimOffset({ x: 854, y: 240 }, 854, 480, 3.5);
    const expectedCorrection = 2 * 640 / 854 - 1 + ((854 - 640) / 854) * ((7 - 3.5) / 6.8);
    expect(offset.x).toBeCloseTo((427 / 3.5) * expectedCorrection, 10);
    expect(offset.y).toBe(0);
  });

  test("applies follow speed before adding the aim offset", () => {
    const camera = stepSoldatCamera(
      { x: 10, y: -10 },
      { x: 110, y: 90 },
      { x: 3, y: -4 },
    );
    expect(camera.x).toBeCloseTo(27, 12);
    expect(camera.y).toBeCloseTo(0, 12);
  });

  test("elapsed smoothing is identical to one native update at 60 Hz", () => {
    const camera = { x: 10, y: -10 };
    const player = { x: 110, y: 90 };
    const aim = { x: 3, y: -4 };

    const elapsed = stepSoldatCameraElapsed(camera, player, aim, 1 / 60);
    const native = stepSoldatCamera(camera, player, aim);
    expect(elapsed.x).toBeCloseTo(native.x, 12);
    expect(elapsed.y).toBeCloseTo(native.y, 12);
  });

  test("fractional camera updates compose without high-refresh stepping", () => {
    const camera = { x: 10, y: -10 };
    const player = { x: 110, y: 90 };
    const aim = { x: 3, y: -4 };
    const half = stepSoldatCameraElapsed(camera, player, aim, 1 / 120);
    const full = stepSoldatCameraElapsed(half, player, aim, 1 / 120);
    const native = stepSoldatCamera(camera, player, aim);

    expect(full.x).toBeCloseTo(native.x, 12);
    expect(full.y).toBeCloseTo(native.y, 12);
  });
});
