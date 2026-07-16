import type { Vec2 } from "./pms";

/** Constants used by TBullet.ExplosionHit in shared/mechanics/Bullets.pas. */
export const NATIVE_EXPLOSION_IMPACT_MULTIPLIER = 3.75;

/** Explosion-specific bits from TGun.NoCollision in shared/Weapons.pas. */
export const NATIVE_EXPLOSION_NO_COLLISION = {
  enemy: 1 << 3,
  team: 1 << 4,
  self: 1 << 5,
} as const;

export type NativeExplosionKind = "m79" | "law" | "frag" | "cluster";
export type NativeExplosionRelationship = "enemy" | "team" | "self";

export type NativeExplosionProfile = Readonly<{
  radius: number;
  hitMultiply: number;
  bodyModifierScale: number;
  verticalPushScale: number;
}>;

/**
 * LAW splash deliberately uses the M79 weapon's HitMultiply in native Soldat.
 * Cluster splash uses the frag-grenade value with its hitbox modifier halved.
 */
export const NATIVE_EXPLOSION_PROFILES: Readonly<
  Record<NativeExplosionKind, NativeExplosionProfile>
> = {
  m79: {
    radius: 64,
    hitMultiply: 1550,
    bodyModifierScale: 1,
    verticalPushScale: 2,
  },
  law: {
    radius: 64,
    hitMultiply: 1550,
    bodyModifierScale: 1,
    verticalPushScale: 2,
  },
  frag: {
    radius: 85,
    hitMultiply: 1500,
    bodyModifierScale: 1,
    verticalPushScale: 2,
  },
  cluster: {
    radius: 35,
    hitMultiply: 1500,
    bodyModifierScale: 0.5,
    verticalPushScale: 1,
  },
};

export type NativeExplosionResult = Readonly<{
  distance: number;
  withinRadius: boolean;
  damage: number;
  /** Delta applied to the target's queued push, pointing away from the blast. */
  push: Vec2;
}>;

export function nativeExplosionProfile(
  kind: NativeExplosionKind,
): NativeExplosionProfile {
  return NATIVE_EXPLOSION_PROFILES[kind];
}

/** Native checks distance squared with a strict `< radius squared` test. */
export function isInsideNativeExplosionRadius(
  kind: NativeExplosionKind,
  distance: number,
): boolean {
  assertNonNegativeFinite(distance, "distance");
  return distance < nativeExplosionProfile(kind).radius;
}

/**
 * Native splash damage is HitMultiply * hitbox modifier / (distance + 1).
 * This helper returns zero at and beyond the explosion's strict radius.
 */
export function nativeExplosionDamageAtDistance(
  kind: NativeExplosionKind,
  distance: number,
  bodyModifier = 1,
): number {
  assertNonNegativeFinite(distance, "distance");
  assertNonNegativeFinite(bodyModifier, "bodyModifier");
  const profile = nativeExplosionProfile(kind);
  if (distance >= profile.radius) return 0;
  return (
    profile.hitMultiply * bodyModifier * profile.bodyModifierScale /
    (distance + 1)
  );
}

/**
 * Returns the exact NextPush delta produced by ExplosionHit for a living target.
 * Frag, M79, and LAW double the vertical component; cluster explosions do not.
 */
export function nativeExplosionPushAtPoint(
  kind: NativeExplosionKind,
  explosion: Vec2,
  target: Vec2,
): Vec2 {
  assertFinitePoint(explosion, "explosion");
  assertFinitePoint(target, "target");
  const dx = target.x - explosion.x;
  const dy = target.y - explosion.y;
  const distance = Math.hypot(dx, dy);
  const profile = nativeExplosionProfile(kind);
  if (distance >= profile.radius) return { x: 0, y: 0 };
  const scale = NATIVE_EXPLOSION_IMPACT_MULTIPLIER / (distance + 1);
  return {
    x: dx * scale,
    y: dy * scale * profile.verticalPushScale,
  };
}

/**
 * Native explosions can hit their owner unless the weapon explicitly sets the
 * explosion-self NoCollision bit. The same rule shape applies to teams/enemies.
 */
export function nativeExplosionCanAffect(
  relationship: NativeExplosionRelationship,
  noCollision = 0,
): boolean {
  return (noCollision & NATIVE_EXPLOSION_NO_COLLISION[relationship]) === 0;
}

/** Resolves radius, damage, and queued push without mutating simulation state. */
export function evaluateNativeExplosion(
  kind: NativeExplosionKind,
  explosion: Vec2,
  target: Vec2,
  bodyModifier = 1,
): NativeExplosionResult {
  assertFinitePoint(explosion, "explosion");
  assertFinitePoint(target, "target");
  const distance = Math.hypot(target.x - explosion.x, target.y - explosion.y);
  const withinRadius = isInsideNativeExplosionRadius(kind, distance);
  return {
    distance,
    withinRadius,
    damage: withinRadius
      ? nativeExplosionDamageAtDistance(kind, distance, bodyModifier)
      : 0,
    push: withinRadius
      ? nativeExplosionPushAtPoint(kind, explosion, target)
      : { x: 0, y: 0 },
  };
}

function assertFinitePoint(point: Vec2, name: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`${name} must contain finite coordinates`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`);
  }
}
