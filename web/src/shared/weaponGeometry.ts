import type { Vec2 } from "./pms";

const SOLDAT_DEFAULT_TEXTURE_SCALE = 4.5;

export type WeaponGeometry = {
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  muzzleY: number;
};

export const HELD_WEAPON_ANCHOR: Vec2 = { x: -1.76, y: -11 };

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
  ["Combat Knife", weaponGeometryFromSource(37, 9, -0.1, 0.6)],
  ["Chainsaw", weaponGeometryFromSource(108, 26, 0.1, 0.5)],
  ["M72 LAW", weaponGeometryFromSource(81, 23, 0.1, 0.6)],
  ["Flamer", weaponGeometryFromSource(88, 29, 0.2, 0.7)],
  ["Rambo Bow", weaponGeometryFromSource(36, 95, -0.4, 0.55)],
  ["Flamed Arrows", weaponGeometryFromSource(36, 95, -0.4, 0.55)],
]);

const DEFAULT_WEAPON_GEOMETRY = weaponGeometryFromSource(81, 23, 0.1, 0.5);

export function weaponGeometry(name: string | undefined): WeaponGeometry {
  return WEAPON_GEOMETRY.get(name ?? "") ?? DEFAULT_WEAPON_GEOMETRY;
}

export function heldWeaponMuzzleLocalOffset(name: string | undefined, localAim: Vec2): Vec2 {
  const geometry = weaponGeometry(name);
  const angle = Math.atan2(localAim.y, Math.max(0.0001, Math.abs(localAim.x)));
  const muzzleFromAnchor = {
    x: geometry.width * (1 - geometry.anchorX),
    y: geometry.height * (geometry.muzzleY - geometry.anchorY),
  };
  return {
    x: HELD_WEAPON_ANCHOR.x + muzzleFromAnchor.x * Math.cos(angle) - muzzleFromAnchor.y * Math.sin(angle),
    y: HELD_WEAPON_ANCHOR.y + muzzleFromAnchor.x * Math.sin(angle) + muzzleFromAnchor.y * Math.cos(angle),
  };
}

function weaponGeometryFromSource(
  pixelWidth: number,
  pixelHeight: number,
  anchorX: number,
  anchorY: number,
  muzzleY = anchorY,
): WeaponGeometry {
  return {
    width: pixelWidth / SOLDAT_DEFAULT_TEXTURE_SCALE,
    height: pixelHeight / SOLDAT_DEFAULT_TEXTURE_SCALE,
    anchorX,
    anchorY,
    muzzleY,
  };
}
