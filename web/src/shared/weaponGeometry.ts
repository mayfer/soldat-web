import type { Vec2 } from "./pms";
import type { GostekSkeletonPose } from "./gostek";

const SOLDAT_DEFAULT_TEXTURE_SCALE = 4.5;

export type WeaponGeometry = {
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  point2: number;
};

export type HeldWeaponDrawRecord = {
  x: number;
  y: number;
  rotation: number;
  pivotX: number;
  pivotY: number;
  flipped: boolean;
};

export type WeaponFireDrawRecord = {
  x: number;
  y: number;
  rotation: number;
  pivotX: number;
  pivotY: number;
  scaleY: -1 | 1;
};

const WEAPON_GEOMETRY = new Map<string, WeaponGeometry>([
  ["Desert Eagles", weaponGeometryFromSource(72, 24, 0.1, 0.8)],
  ["HK MP5", weaponGeometryFromSource(59, 26, 0.15, 0.6)],
  ["Ak-74", weaponGeometryFromSource(84, 28, 0.15, 0.5)],
  ["Steyr AUG", weaponGeometryFromSource(75, 27, 0.2, 0.6)],
  ["Spas-12", weaponGeometryFromSource(76, 24, 0.1, 0.6)],
  ["Ruger 77", weaponGeometryFromSource(83, 19, 0.1, 0.7)],
  ["M79", weaponGeometryFromSource(67, 19, 0.1, 0.7)],
  ["Barret M82A1", weaponGeometryFromSource(95, 28, 0.15, 0.7)],
  ["FN Minimi", weaponGeometryFromSource(82, 28, 0.15, 0.6)],
  ["XM214 Minigun", weaponGeometryFromSource(119, 32, 0.05, 0.5)],
  ["USSOCOM", weaponGeometryFromSource(63, 21, 0.2, 0.55)],
  ["Combat Knife", weaponGeometryFromSource(37, 9, -0.1, 0.6, 20)],
  ["Chainsaw", weaponGeometryFromSource(108, 26, 0.1, 0.5)],
  ["M72 LAW", weaponGeometryFromSource(81, 23, 0.1, 0.6)],
  ["Flamer", weaponGeometryFromSource(88, 29, 0.2, 0.7)],
  ["Rambo Bow", weaponGeometryFromSource(36, 95, -0.4, 0.55)],
  ["Flamed Arrows", weaponGeometryFromSource(36, 95, -0.4, 0.55)],
]);

const DEFAULT_WEAPON_GEOMETRY = weaponGeometryFromSource(81, 23, 0.1, 0.5);

// Primary_*_Fire definitions from client/GostekGraphics.inc. These entries do
// not set Flip: left-facing soldiers mirror the local Y axis while retaining
// the same texture and pivot.
const WEAPON_FIRE_PIVOTS = new Map<string, Vec2>([
  ["Desert Eagles", { x: -0.5, y: 1 }],
  ["HK MP5", { x: -0.65, y: 0.85 }],
  ["Ak-74", { x: -0.37, y: 0.8 }],
  ["Steyr AUG", { x: -0.24, y: 0.75 }],
  ["Spas-12", { x: -0.2, y: 0.9 }],
  ["Ruger 77", { x: -0.35, y: 0.85 }],
  ["M79", { x: -0.4, y: 0.8 }],
  ["Barret M82A1", { x: -0.15, y: 0.8 }],
  ["FN Minimi", { x: -0.2, y: 0.9 }],
  ["XM214 Minigun", { x: -0.2, y: 0.45 }],
  ["USSOCOM", { x: -0.24, y: 0.85 }],
  ["Chainsaw", { x: 0, y: 0 }],
  ["M72 LAW", { x: -0.1, y: 0.55 }],
  ["Rambo Bow", { x: 0, y: 0 }],
  ["Flamed Arrows", { x: 0, y: 0 }],
  ["Flamer", { x: 0, y: 0 }],
]);

export function weaponGeometry(name: string | undefined): WeaponGeometry {
  return WEAPON_GEOMETRY.get(name ?? "") ?? DEFAULT_WEAPON_GEOMETRY;
}

/** Exact non-flex primary attachment from GostekGraphics.inc/pas. */
export function heldWeaponDrawRecord(
  name: string | undefined,
  pose: GostekSkeletonPose,
  direction: -1 | 1,
): HeldWeaponDrawRecord | undefined {
  // GostekGraphics.pas only enables a primary sprite when WeaponNumToIndex is
  // in the rendered weapon range. NOWEAPON/Punch has no primary attachment.
  const geometry = WEAPON_GEOMETRY.get(name ?? "");
  if (!geometry) return undefined;
  const point16 = requiredPoint(pose, 16);
  const point2 = requiredPoint(pose, geometry.point2);
  const flipped = direction !== 1;
  return {
    x: point16.x,
    y: point16.y + 1,
    rotation: Math.atan2(point2.y - point16.y, point2.x - point16.x),
    pivotX: geometry.anchorX,
    pivotY: flipped ? 1 - geometry.anchorY : geometry.anchorY,
    flipped,
  };
}

/** Exact Primary_*_Fire attachment from GostekGraphics.inc/pas. */
export function weaponFireDrawRecord(
  name: string | undefined,
  point15: Vec2,
  point16: Vec2,
  direction: -1 | 1,
): WeaponFireDrawRecord | undefined {
  const pivot = WEAPON_FIRE_PIVOTS.get(name ?? "");
  if (!pivot) {
    return undefined;
  }
  return {
    x: point16.x,
    y: point16.y + 1,
    rotation: Math.atan2(point15.y - point16.y, point15.x - point16.x),
    pivotX: pivot.x,
    pivotY: pivot.y,
    scaleY: direction === 1 ? 1 : -1,
  };
}

function weaponGeometryFromSource(
  pixelWidth: number,
  pixelHeight: number,
  anchorX: number,
  anchorY: number,
  point2 = 15,
): WeaponGeometry {
  return {
    width: pixelWidth / SOLDAT_DEFAULT_TEXTURE_SCALE,
    height: pixelHeight / SOLDAT_DEFAULT_TEXTURE_SCALE,
    anchorX,
    anchorY,
    point2,
  };
}

function requiredPoint(pose: GostekSkeletonPose, index: number): Vec2 {
  const point = pose.points[index - 1];
  if (!point) {
    throw new Error(`Missing Gostek point ${index} for held weapon`);
  }
  return point;
}
