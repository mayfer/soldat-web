import type { Vec2 } from "./pms";

export const SOLDAT_CAMERA_SPEED = 0.14;
export const SOLDAT_DEFAULT_AIM_DISTANCE = 7;

/** Exact camera mouse term from client/UpdateFrame.pas:315-337. */
export function soldatCameraAimOffset(
  mouse: Vec2,
  gameWidth: number,
  gameHeight: number,
  aimDistance = SOLDAT_DEFAULT_AIM_DISTANCE,
  zoom = 0,
): Vec2 {
  const zoomScale = Math.exp(zoom);
  const widescreenCorrection =
    2 * 640 / gameWidth -
    1 +
    (gameWidth - 640) /
      gameWidth *
      (SOLDAT_DEFAULT_AIM_DISTANCE - aimDistance) /
      6.8;
  return {
    x:
      zoomScale *
      ((mouse.x - gameWidth / 2) / aimDistance * widescreenCorrection),
    y: zoomScale * ((mouse.y - gameHeight / 2) / aimDistance),
  };
}

/** One native 60 Hz camera update. */
export function stepSoldatCamera(camera: Vec2, player: Vec2, aimOffset: Vec2): Vec2 {
  return {
    x: camera.x + (player.x - camera.x) * SOLDAT_CAMERA_SPEED + aimOffset.x,
    y: camera.y + (player.y - camera.y) * SOLDAT_CAMERA_SPEED + aimOffset.y,
  };
}

/**
 * High-refresh equivalent of the native 60 Hz camera recurrence. It is
 * identical to one source update at dt=1/60 and follows the same fixed point
 * for fractional ticks, avoiding whole-world 60 Hz stepping on 120/144 Hz
 * displays.
 */
export function stepSoldatCameraElapsed(
  camera: Vec2,
  player: Vec2,
  aimOffset: Vec2,
  dt: number,
): Vec2 {
  if (!Number.isFinite(dt) || dt <= 0) {
    return { ...camera };
  }
  const tickFraction = Math.min(2, dt * 60);
  const retain = Math.pow(1 - SOLDAT_CAMERA_SPEED, tickFraction);
  const fixedPointX = player.x + aimOffset.x / SOLDAT_CAMERA_SPEED;
  const fixedPointY = player.y + aimOffset.y / SOLDAT_CAMERA_SPEED;
  return {
    x: fixedPointX + (camera.x - fixedPointX) * retain,
    y: fixedPointY + (camera.y - fixedPointY) * retain,
  };
}
