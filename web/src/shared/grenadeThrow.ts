import type { Vec2 } from "./pms";

/** Native Throw animation frames on which releasing the grenade is valid. */
export const FRAG_GRENADE_MIN_RELEASE_FRAME = 15;
export const FRAG_GRENADE_MAX_RELEASE_FRAME = 36;
/** Stock `Guns[FRAGGRENADE]` values from Weapons.pas/base weapons.ini. */
export const FRAG_GRENADE_SPEED = 5;
export const FRAG_GRENADE_INHERITED_VELOCITY = 1;
export const FRAG_GRENADE_EARLY_THROW_MULTIPLIER = 0.65;
export const FRAG_GRENADE_FULL_STRENGTH_FRAME = 24;
export const FRAG_GRENADE_HAND_VELOCITY_OFFSET = 3;
export const FRAG_GRENADE_HAND_Y_OFFSET = -2;

export type NativeFragGrenadeThrowInput = Readonly<{
  /** Current native Throw POA frame. Only integer frames 15..36 can release. */
  releaseFrame: number;
  /** Skeleton.Pos[15], in world coordinates. */
  handPosition: Readonly<Vec2>;
  /** Control.MouseAimX/Y, in world coordinates. */
  cursorPosition: Readonly<Vec2>;
  /** SpriteParts.Velocity, in native world pixels per 60 Hz tick. */
  playerVelocityPerTick: Readonly<Vec2>;
}>;

export type NativeFragGrenadeThrow = Readonly<{
  releaseFrame: number;
  /** Arc-adjusted unit cursor direction before charge and inheritance. */
  curvedAim: Vec2;
  /** Frame-derived scalar applied to curvedAim before velocity inheritance. */
  throwStrength: number;
  /** CreateBullet start position. */
  origin: Vec2;
  /** CreateBullet velocity, in native world pixels per 60 Hz tick. */
  velocityPerTick: Vec2;
}>;

/**
 * Pure transliteration of `TSprite.ThrowGrenade`'s release calculation in
 * Sprites.pas:4698-4799. Key binding, ammo, cease-fire, and map ray tests stay
 * with the caller because they gate this calculation rather than alter it.
 */
export function nativeFragGrenadeThrow(
  input: NativeFragGrenadeThrowInput,
): NativeFragGrenadeThrow | undefined {
  if (!isNativeFragGrenadeReleaseFrame(input.releaseFrame)) {
    return undefined;
  }
  assertFinitePoint(input.handPosition, "handPosition");
  assertFinitePoint(input.cursorPosition, "cursorPosition");
  assertFinitePoint(input.playerVelocityPerTick, "playerVelocityPerTick");

  const hand = vector(input.handPosition.x, input.handPosition.y);
  const cursor = vector(input.cursorPosition.x, input.cursorPosition.y);
  let curvedAim = normalize(vector(cursor.x - hand.x, cursor.y - hand.y));

  // The stock arc bends toward world-down most strongly for horizontal aim,
  // and approaches zero as the cursor direction becomes vertical.
  const grenadeArcSize = single(
    (Math.sign(curvedAim.x) / 8) * (1 - Math.abs(curvedAim.y)),
  );
  const grenadeArcX = single(
    Math.sin((curvedAim.y * Math.PI) / 2) * grenadeArcSize,
  );
  const grenadeArcY = single(
    Math.sin((curvedAim.x * Math.PI) / 2) * grenadeArcSize,
  );
  curvedAim = normalize(vector(
    curvedAim.x + grenadeArcX,
    curvedAim.y - grenadeArcY,
  ));

  let throwStrength = single(input.releaseFrame / FRAG_GRENADE_SPEED);
  let throwVelocity = scale(curvedAim, throwStrength);
  if (input.releaseFrame < FRAG_GRENADE_FULL_STRENGTH_FRAME) {
    throwStrength = single(
      throwStrength * FRAG_GRENADE_EARLY_THROW_MULTIPLIER,
    );
    throwVelocity = scale(
      throwVelocity,
      FRAG_GRENADE_EARLY_THROW_MULTIPLIER,
    );
  }

  const inheritedVelocity = scale(
    vector(input.playerVelocityPerTick.x, input.playerVelocityPerTick.y),
    FRAG_GRENADE_INHERITED_VELOCITY,
  );
  const velocityPerTick = vector(
    throwVelocity.x + inheritedVelocity.x,
    throwVelocity.y + inheritedVelocity.y,
  );
  const origin = vector(
    hand.x + velocityPerTick.x * FRAG_GRENADE_HAND_VELOCITY_OFFSET,
    hand.y + FRAG_GRENADE_HAND_Y_OFFSET +
      velocityPerTick.y * FRAG_GRENADE_HAND_VELOCITY_OFFSET,
  );

  return {
    releaseFrame: input.releaseFrame,
    curvedAim,
    throwStrength,
    origin,
    velocityPerTick,
  };
}

export function isNativeFragGrenadeReleaseFrame(frame: number): boolean {
  return Number.isInteger(frame) &&
    frame >= FRAG_GRENADE_MIN_RELEASE_FRAME &&
    frame <= FRAG_GRENADE_MAX_RELEASE_FRAME;
}

function normalize(value: Vec2): Vec2 {
  const length = single(Math.hypot(value.x, value.y));
  if (length < 0.001 && length > -0.001) {
    return { x: 0, y: 0 };
  }
  return vector(value.x / length, value.y / length);
}

function scale(value: Vec2, amount: number): Vec2 {
  return vector(value.x * amount, value.y * amount);
}

function vector(x: number, y: number): Vec2 {
  return { x: single(x), y: single(y) };
}

function single(value: number): number {
  return Math.fround(value);
}

function assertFinitePoint(point: Readonly<Vec2>, name: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`${name} must contain finite coordinates`);
  }
}
