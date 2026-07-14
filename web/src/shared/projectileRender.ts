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
 * Interpolate/extrapolate a style-13 projectile from two authoritative fixed
 * ticks. BulletParts retains 99% velocity after each move, while gravity is
 * added before the following move. Rendering stays linear between tick poses.
 */
export function thrownKnifeRenderPosition(
  projectile: Pick<SnapshotProjectile, "x" | "y" | "previousX" | "previousY">,
  elapsedTicks: number,
): { x: number; y: number } {
  const ticks = Math.max(-1, elapsedTicks);
  if (ticks < 0) {
    const t = ticks + 1;
    return {
      x: projectile.previousX + (projectile.x - projectile.previousX) * t,
      y: projectile.previousY + (projectile.y - projectile.previousY) * t,
    };
  }

  const wholeTicks = Math.floor(ticks);
  const fraction = ticks - wholeTicks;
  let x = projectile.x;
  let y = projectile.y;
  let dx = (projectile.x - projectile.previousX) * 0.99;
  let dy = (projectile.y - projectile.previousY) * 0.99 + 0.06 * 2.25;
  for (let tick = 0; tick < wholeTicks; tick += 1) {
    x += dx;
    y += dy;
    dx *= 0.99;
    dy = dy * 0.99 + 0.06 * 2.25;
  }
  return { x: x + dx * fraction, y: y + dy * fraction };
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
