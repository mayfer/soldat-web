import type { SnapshotProjectile } from "./protocol";
import { SOLDAT_BULLET_GRAVITY_TICK } from "./sim";

export type ProjectileRenderGeometry = {
  angle: number;
  headX: number;
  headY: number;
  speedPerTick: number;
  velocityX: number;
  velocityY: number;
};

export type ThrownKnifeRenderState = {
  x: number;
  y: number;
  /** Native BulletParts velocity, in world pixels per 60 Hz tick. */
  velocityX: number;
  velocityY: number;
  /** Native TimeOutReal, including fractional render time. */
  timeoutTicks: number;
};

type ProjectileRenderInput = Pick<
  SnapshotProjectile,
  "x" | "y" | "previousX" | "previousY" | "bulletStyle"
> & {
  /** Authoritative web velocities are pixels/second. */
  vx?: number;
  vy?: number;
  /** Client interpolation may supply native pixels/tick directly. */
  renderVelocityX?: number;
  renderVelocityY?: number;
};

type AuthoritativeThrownKnifeState = Pick<
  SnapshotProjectile,
  "x" | "y" | "timeoutTicks"
> & {
  /** Authoritative web velocities are pixels/second. */
  vx: number;
  vy: number;
};

/** Native `shared/mod.ini` DefaultScale applied to the 37x9 knife texture. */
export const THROWN_KNIFE_TEXTURE_SCALE = 1 / 4.5;
/** Bullets.pas passes these post-scale world coordinates to GfxDrawSprite. */
export const THROWN_KNIFE_PIVOT_X = 4;
export const THROWN_KNIFE_PIVOT_Y = 1;
export const THROWN_KNIFE_TIMEOUT_TICKS = 420;

const THROWN_KNIFE_DAMPING = Math.fround(0.99);
const THROWN_KNIFE_GRAVITY_TICK = SOLDAT_BULLET_GRAVITY_TICK;
const SOLDAT_TICKS_PER_SECOND = 60;

// TBullet.Render draws these styles at BulletPos + BulletVel. Keeping this
// presentation lead separate from projectile state preserves native hit and
// map-collision physics at BulletPos.
const VELOCITY_LED_STYLES = new Set([1, 3, 7, 8, 12, 13, 14]);

/** Native TBullet.Render position and direction for the projectile bitmap. */
export function projectileRenderGeometry(
  projectile: ProjectileRenderInput,
): ProjectileRenderGeometry {
  const movementX = Math.fround(projectile.x - projectile.previousX);
  const movementY = Math.fround(projectile.y - projectile.previousY);
  const snapshotVelocityX = projectile.vx === undefined
    ? undefined
    : Math.fround(projectile.vx / SOLDAT_TICKS_PER_SECOND);
  const snapshotVelocityY = projectile.vy === undefined
    ? undefined
    : Math.fround(projectile.vy / SOLDAT_TICKS_PER_SECOND);

  // A knife snapshot carries BulletParts.Velocity after its 0.99 retention.
  // Older/missing snapshots can recover that stored value from Pos-OldPos.
  // Other projectile styles retain their historical Pos-OldPos fallback.
  const velocityX = projectile.renderVelocityX ?? snapshotVelocityX ??
    (projectile.bulletStyle === 13
      ? Math.fround(movementX * THROWN_KNIFE_DAMPING)
      : movementX);
  const velocityY = projectile.renderVelocityY ?? snapshotVelocityY ??
    (projectile.bulletStyle === 13
      ? Math.fround(movementY * THROWN_KNIFE_DAMPING)
      : movementY);
  const led = VELOCITY_LED_STYLES.has(projectile.bulletStyle);
  return {
    angle: Math.atan2(velocityY, velocityX),
    headX: projectile.x + (led ? velocityX : 0),
    headY: projectile.y + (led ? velocityY : 0),
    speedPerTick: Math.hypot(velocityX, velocityY),
    velocityX,
    velocityY,
  };
}

export function projectileVelocityLed(bulletStyle: number): boolean {
  return VELOCITY_LED_STYLES.has(bulletStyle);
}

/**
 * Render a locally-created knife whose state has already received its first
 * BulletParts Euler step. At elapsed tick zero native has not performed that
 * step yet, so interpolation begins at OldPos with the pre-gravity launch
 * velocity. Tick one is the supplied Pos and retained velocity.
 */
export function thrownKnifeCreationRenderState(
  projectile: Pick<SnapshotProjectile, "x" | "y" | "previousX" | "previousY">,
  elapsedTicks: number,
): ThrownKnifeRenderState {
  const ticks = Math.max(0, elapsedTicks);
  const wholeTicks = Math.floor(ticks);
  const fraction = ticks - wholeTicks;

  let oldX = Math.fround(projectile.previousX);
  let oldY = Math.fround(projectile.previousY);
  let currentX = Math.fround(projectile.x);
  let currentY = Math.fround(projectile.y);
  const firstMovementX = Math.fround(currentX - oldX);
  const firstMovementY = Math.fround(currentY - oldY);
  let previousVelocityX = firstMovementX;
  let previousVelocityY = Math.fround(firstMovementY - THROWN_KNIFE_GRAVITY_TICK);
  let currentVelocityX = Math.fround(firstMovementX * THROWN_KNIFE_DAMPING);
  let currentVelocityY = Math.fround(firstMovementY * THROWN_KNIFE_DAMPING);

  for (let tick = 0; tick < wholeTicks; tick += 1) {
    oldX = currentX;
    oldY = currentY;
    previousVelocityX = currentVelocityX;
    previousVelocityY = currentVelocityY;
    const movementX = currentVelocityX;
    const movementY = Math.fround(currentVelocityY + THROWN_KNIFE_GRAVITY_TICK);
    currentX = Math.fround(currentX + movementX);
    currentY = Math.fround(currentY + movementY);
    currentVelocityX = Math.fround(movementX * THROWN_KNIFE_DAMPING);
    currentVelocityY = Math.fround(movementY * THROWN_KNIFE_DAMPING);
  }

  return {
    x: oldX + (currentX - oldX) * fraction,
    y: oldY + (currentY - oldY) * fraction,
    velocityX:
      previousVelocityX + (currentVelocityX - previousVelocityX) * fraction,
    velocityY:
      previousVelocityY + (currentVelocityY - previousVelocityY) * fraction,
    timeoutTicks: Math.max(0, THROWN_KNIFE_TIMEOUT_TICKS - ticks),
  };
}

/**
 * Extrapolate the latest completed authoritative state. Unlike local creation,
 * this begins at current Pos and the explicit current BulletParts velocity;
 * it must not replay the already-completed creation interval.
 */
export function thrownKnifeAuthoritativeRenderState(
  projectile: AuthoritativeThrownKnifeState,
  elapsedTicks: number,
): ThrownKnifeRenderState {
  const ticks = Math.max(0, elapsedTicks);
  const wholeTicks = Math.floor(ticks);
  const fraction = ticks - wholeTicks;
  let currentX = Math.fround(projectile.x);
  let currentY = Math.fround(projectile.y);
  let currentVelocityX = Math.fround(projectile.vx / SOLDAT_TICKS_PER_SECOND);
  let currentVelocityY = Math.fround(projectile.vy / SOLDAT_TICKS_PER_SECOND);

  for (let tick = 0; tick < wholeTicks; tick += 1) {
    const movementX = currentVelocityX;
    const movementY = Math.fround(currentVelocityY + THROWN_KNIFE_GRAVITY_TICK);
    currentX = Math.fround(currentX + movementX);
    currentY = Math.fround(currentY + movementY);
    currentVelocityX = Math.fround(movementX * THROWN_KNIFE_DAMPING);
    currentVelocityY = Math.fround(movementY * THROWN_KNIFE_DAMPING);
  }

  const nextMovementX = currentVelocityX;
  const nextMovementY = Math.fround(currentVelocityY + THROWN_KNIFE_GRAVITY_TICK);
  const nextX = Math.fround(currentX + nextMovementX);
  const nextY = Math.fround(currentY + nextMovementY);
  const nextVelocityX = Math.fround(nextMovementX * THROWN_KNIFE_DAMPING);
  const nextVelocityY = Math.fround(nextMovementY * THROWN_KNIFE_DAMPING);
  return {
    x: currentX + (nextX - currentX) * fraction,
    y: currentY + (nextY - currentY) * fraction,
    velocityX: currentVelocityX + (nextVelocityX - currentVelocityX) * fraction,
    velocityY: currentVelocityY + (nextVelocityY - currentVelocityY) * fraction,
    timeoutTicks: Math.max(0, projectile.timeoutTicks - ticks),
  };
}

/** Backward-compatible position-only wrapper for local predicted knives. */
export function thrownKnifeRenderPosition(
  projectile: Pick<SnapshotProjectile, "x" | "y" | "previousX" | "previousY">,
  elapsedTicks: number,
): { x: number; y: number } {
  const state = thrownKnifeCreationRenderState(projectile, elapsedTicks);
  return { x: state.x, y: state.y };
}

/** Backward-compatible name for the full local-creation state helper. */
export const thrownKnifeRenderState = thrownKnifeCreationRenderState;

/**
 * Canvas rotation equivalent to Bullets.pas + Gfx.pas. The native draw
 * wrapper negates its rotation argument; knife2 supplies the opposite Roto.
 */
export function thrownKnifeCanvasRotation(
  timeoutTicks: number,
  velocityX: number,
): number {
  const roto = Math.max(0, timeoutTicks) / Math.PI;
  return velocityX >= 0 ? -roto : roto;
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
