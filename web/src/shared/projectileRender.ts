import type { SnapshotProjectile } from "./protocol";

export type ProjectileRenderGeometry = {
  angle: number;
  headX: number;
  headY: number;
  speedPerTick: number;
};

// TBullet.Render draws these styles at BulletPos + BulletVel. Keeping this
// presentation lead separate from projectile state preserves native hit and
// map-collision physics at BulletPos.
const VELOCITY_LED_STYLES = new Set([1, 3, 7, 8, 12, 13, 14]);

/** Native TBullet.Render position and direction for the projectile bitmap. */
export function projectileRenderGeometry(
  projectile: Pick<
    SnapshotProjectile,
    "x" | "y" | "previousX" | "previousY" | "bulletStyle"
  >,
): ProjectileRenderGeometry {
  const velocityX = projectile.x - projectile.previousX;
  const velocityY = projectile.y - projectile.previousY;
  const led = VELOCITY_LED_STYLES.has(projectile.bulletStyle);
  return {
    angle: Math.atan2(velocityY, velocityX),
    headX: projectile.x + (led ? velocityX : 0),
    headY: projectile.y + (led ? velocityY : 0),
    speedPerTick: Math.hypot(velocityX, velocityY),
  };
}

export function projectileVelocityLed(bulletStyle: number): boolean {
  return VELOCITY_LED_STYLES.has(bulletStyle);
}

/**
 * TBullet.Render suppresses these bitmaps while TimeOutReal is within the
 * first two native ticks. `ageTicks` includes the creation tick.
 */
export function projectileBitmapVisible(bulletStyle: number, ageTicks: number): boolean {
  switch (bulletStyle) {
    case 1:
    case 3:
    case 4:
    case 7:
    case 8:
    case 12:
    case 14:
      return ageTicks > 2;
    default:
      return true;
  }
}
