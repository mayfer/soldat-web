import type { SnapshotWeaponPickup } from "./protocol";
import type { PmsMap } from "./pms";
import { stepWeaponPickup, type SimWeaponPickup } from "./sim";

/** Stock weapon texture scale assigned by the original graphics loader. */
export const DROPPED_KNIFE_TEXTURE_SCALE = 1 / 4.5;
/** Things.pas offsets Pos[1] upward before drawing dropped weapons. */
export const DROPPED_KNIFE_DRAW_OFFSET_Y = -3;
/** Native GfxDrawSprite rotation pivot, in world-space pixels. */
export const DROPPED_KNIFE_PIVOT_X = 0;
export const DROPPED_KNIFE_PIVOT_Y = 2;
/** Things.pas gives weapon Things 20 seconds (1,200 native ticks). */
export const WEAPON_PICKUP_TIMEOUT_TICKS = 20 * 60;

/** Native final-five-second 3-ticks-off / 3-ticks-on weapon blink. */
export function weaponPickupBitmapVisible(ageTicks: number): boolean {
  const timeout = WEAPON_PICKUP_TIMEOUT_TICKS - Math.floor(Math.max(0, ageTicks));
  return timeout >= 300 || positiveModulo(timeout, 6) >= 3;
}

export type DroppedKnifeRenderGeometry = {
  drawX: number;
  drawY: number;
  pivotX: number;
  pivotY: number;
  rotation: number;
};

/**
 * Reproduces the OBJECT_COMBAT_KNIFE draw inputs from Things.pas.
 *
 * GfxDrawSprite receives `-Roto`, then Gfx.pas negates the supplied rotation
 * before building its transform. Canvas therefore receives positive
 * `Angle2Points(Pos[1], Pos[2])`.
 */
export function droppedKnifeRenderGeometry(
  pickup: SnapshotWeaponPickup,
): DroppedKnifeRenderGeometry | undefined {
  if (
    pickup.weaponName !== "Combat Knife" ||
    pickup.point2X === undefined ||
    pickup.point2Y === undefined ||
    !Number.isFinite(pickup.point2X) ||
    !Number.isFinite(pickup.point2Y)
  ) {
    return undefined;
  }
  return {
    drawX: pickup.x,
    drawY: pickup.y + DROPPED_KNIFE_DRAW_OFFSET_Y,
    pivotX: DROPPED_KNIFE_PIVOT_X,
    pivotY: DROPPED_KNIFE_PIVOT_Y,
    rotation: soldatAngle2Points(pickup.x, pickup.y, pickup.point2X, pickup.point2Y),
  };
}

/**
 * Advance a snapshot clone with the native two-point Thing step. Soldat sends
 * Pos and OldPos for both particles, then each client continues Verlet at
 * 60 Hz; bounded extrapolation covers snapshot jitter without server snapping.
 */
export function extrapolateDroppedKnifePickup(
  pickup: SnapshotWeaponPickup,
  map: PmsMap,
  elapsedTicks: number,
): SnapshotWeaponPickup {
  if (!hasDroppedKnifeVerletState(pickup)) return pickup;
  const ticks = Math.max(0, elapsedTicks);
  const wholeTicks = Math.floor(ticks);
  const fraction = ticks - wholeTicks;
  const simulated: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
  >> = {
    ...pickup,
    oldX: pickup.oldX,
    oldY: pickup.oldY,
    point2X: pickup.point2X,
    point2Y: pickup.point2Y,
    point2OldX: pickup.point2OldX,
    point2OldY: pickup.point2OldY,
    staticType: pickup.staticType === true,
    ownerTeam: pickup.ownerTeam,
    ttlTicks: 0x7fff_ffff,
  };
  for (let tick = 0; tick < wholeTicks; tick += 1) {
    if (!stepWeaponPickup(simulated, map)) break;
  }
  if (fraction <= 0 || simulated.staticType) {
    return droppedKnifeSnapshotFromSim(pickup, simulated);
  }
  const next = { ...simulated };
  if (!stepWeaponPickup(next, map)) {
    return droppedKnifeSnapshotFromSim(pickup, simulated);
  }
  return {
    ...droppedKnifeSnapshotFromSim(pickup, simulated),
    x: lerp(simulated.x, next.x, fraction),
    y: lerp(simulated.y, next.y, fraction),
    point2X: lerp(simulated.point2X!, next.point2X!, fraction),
    point2Y: lerp(simulated.point2Y!, next.point2Y!, fraction),
    vx: lerp(simulated.vx, next.vx, fraction),
    vy: lerp(simulated.vy, next.vy, fraction),
    ageTicks: simulated.ageTicks + fraction,
  };
}

function hasDroppedKnifeVerletState(
  pickup: SnapshotWeaponPickup,
): pickup is SnapshotWeaponPickup & Required<Pick<
  SnapshotWeaponPickup,
  "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
>> {
  return pickup.weaponName === "Combat Knife" &&
    pickup.oldX !== undefined && pickup.oldY !== undefined &&
    pickup.point2X !== undefined && pickup.point2Y !== undefined &&
    pickup.point2OldX !== undefined && pickup.point2OldY !== undefined;
}

function droppedKnifeSnapshotFromSim(
  original: SnapshotWeaponPickup,
  simulated: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
  >>,
): SnapshotWeaponPickup {
  return {
    ...original,
    x: simulated.x,
    y: simulated.y,
    oldX: simulated.oldX,
    oldY: simulated.oldY,
    point2X: simulated.point2X,
    point2Y: simulated.point2Y,
    point2OldX: simulated.point2OldX,
    point2OldY: simulated.point2OldY,
    vx: simulated.vx,
    vy: simulated.vy,
    ageTicks: simulated.ageTicks,
    staticType: simulated.staticType === true,
  };
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function soldatAngle2Points(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx !== 0) {
    return Math.atan(dy / dx) + (x1 > x2 ? Math.PI : 0);
  }
  if (dy > 0) return Math.PI / 2;
  if (dy < 0) return -Math.PI / 2;
  return 0;
}
