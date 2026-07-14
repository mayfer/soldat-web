import type { SnapshotProjectile } from "./protocol";

export const PROJECTILE_CORRECTION_HALF_LIFE_SECONDS = 0.06;

export type ProjectileVisualCorrection = {
  x: number;
  y: number;
  previousX: number;
  previousY: number;
};

export function projectilePredictionKey(
  projectile: Pick<SnapshotProjectile, "ownerId" | "fireId" | "pelletIndex">,
): string {
  return `${projectile.ownerId}:${projectile.fireId}:${projectile.pelletIndex}`;
}

/** Consume cumulative fire IDs in order even when intermediate inputs drop. */
export function nextAuthoritativeFireId(
  requestedFireId: number,
  lastFiredClientId: number,
): number | undefined {
  return requestedFireId > lastFiredClientId ? lastFiredClientId + 1 : undefined;
}

/**
 * Keeps predicted weapon cadence on a monotonic clock. Authoritative movement
 * snapshots may rebuild SimPlayer, but must never rewind the time at which the
 * client is allowed to mint its next cumulative fire identity.
 */
export function schedulePredictedFire(
  nowMs: number,
  notBeforeMs: number,
  fireIntervalSeconds: number,
): number | undefined {
  if (nowMs < notBeforeMs) return undefined;
  return nowMs + Math.max(1 / 60, fireIntervalSeconds) * 1_000;
}

export function projectileVisualCorrection(
  predicted: Pick<SnapshotProjectile, "x" | "y" | "previousX" | "previousY">,
  authoritative: Pick<SnapshotProjectile, "x" | "y" | "previousX" | "previousY">,
): ProjectileVisualCorrection {
  return {
    x: predicted.x - authoritative.x,
    y: predicted.y - authoritative.y,
    previousX: predicted.previousX - authoritative.previousX,
    previousY: predicted.previousY - authoritative.previousY,
  };
}

export function decayProjectileVisualCorrection(
  correction: ProjectileVisualCorrection,
  elapsedSeconds: number,
): ProjectileVisualCorrection {
  const decay = 2 ** (
    -Math.max(0, elapsedSeconds) / PROJECTILE_CORRECTION_HALF_LIFE_SECONDS
  );
  return {
    x: correction.x * decay,
    y: correction.y * decay,
    previousX: correction.previousX * decay,
    previousY: correction.previousY * decay,
  };
}

export function applyProjectileVisualCorrection(
  authoritative: SnapshotProjectile,
  correction: ProjectileVisualCorrection,
): SnapshotProjectile {
  return {
    ...authoritative,
    x: authoritative.x + correction.x,
    y: authoritative.y + correction.y,
    previousX: authoritative.previousX + correction.previousX,
    previousY: authoritative.previousY + correction.previousY,
  };
}
