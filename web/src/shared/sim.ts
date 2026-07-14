import { sectorAt, type PmsMap, type PmsPolygon, type Vec2 } from "./pms";
import {
  composeGostekSkeleton,
  gostekFireGeometry,
  gostekPositionForLegsAnimation,
  type GostekAnimationLibrary,
} from "./gostek";
import {
  fireIntervalSeconds,
  isMeleeWeapon,
  reloadSeconds,
  type WeaponDefinition,
} from "./weapons";
import type { TeamId } from "./gameModes";

export type InputState = {
  seq: number;
  /** Last client-predicted shot; monotonically increasing and echoed by the server. */
  fireId: number;
  /** Last completed Drop Weapon action; cumulative so datagram loss cannot erase it. */
  throwId: number;
  /** Native knife charge in 60 Hz ticks (0..30, corresponding to frames 1..16 at speed 2). */
  throwChargeTicks: number;
  throwWeapon: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  prone: boolean;
  jet: boolean;
  fire: boolean;
  weaponIndex: number;
  aimX: number;
  aimY: number;
};

export type SoldatAnimationName =
  | "stand"
  | "run"
  | "runBack"
  | "jump"
  | "jumpSide"
  | "fall"
  | "crouch"
  | "crouchRun"
  | "crouchRunBack"
  | "roll"
  | "rollBack"
  | "prone"
  | "proneMove"
  | "getUp"
  | "punch"
  | "throwWeapon";

export type SimPlayer = {
  id: string;
  name: string;
  color: string;
  /** Native player team: 0 none, 1 Alpha, 2 Bravo, 3 Charlie, 4 Delta. */
  team?: TeamId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  health: number;
  jetFuel: number;
  onGround: boolean;
  groundNormalX: number;
  groundNormalY: number;
  groundPolyType: number;
  jumpSustainTimer: number;
  jumpDirection: -1 | 0 | 1;
  wasJumping: boolean;
  wasRunningLeft: boolean;
  proneDirection: -1 | 1;
  wasFiring: boolean;
  fireCooldown: number;
  weaponIndex: number;
  primaryWeaponIndex?: number;
  secondaryWeaponIndex?: number;
  ammoByWeapon: Record<number, number>;
  reloadTimer: number;
  reloadDuration: number;
  reloadWeaponIndex: number | undefined;
  reloadAmmo: number;
  kills: number;
  deaths: number;
  /** Native respawn delay in 60 Hz ticks; decremented by the room lifecycle. */
  respawnCounter: number;
  legsAnimation: SoldatAnimationName;
  legsFrame: number;
  legsFrameTick: number;
  bodyAnimation: SoldatAnimationName;
  bodyFrame: number;
  bodyFrameTick: number;
  /** Native ThrowWeapon uses speed 2 for the knife and speed 1 for gun drops. */
  bodyAnimationSpeed?: number;
  /** Source-native force accumulated by Control for the next 60 Hz Euler tick. */
  forceX?: number;
  forceY?: number;
  /** Fractional wall-clock time not yet consumed by a whole Soldat tick. */
  simulationAccumulator?: number;
  /** Per-player stand-in for Soldat's global MainTickCounter. */
  simulationTick?: number;
  /** Facing used by Control; Soldat updates it from the aim after Control runs. */
  direction?: -1 | 1;
  /** Skeleton.Pos[15] retained by the preceding native sprite update. */
  retainedPoint15X?: number;
  retainedPoint15Y?: number;
  retainedPoint16X?: number;
  retainedPoint16Y?: number;
  /** Point/velocity visible to TSprite.Fire during the most recent Control tick. */
  firePoint15X?: number;
  firePoint15Y?: number;
  firePoint16X?: number;
  firePoint16Y?: number;
  fireVelocityX?: number;
  fireVelocityY?: number;
  input: InputState;
};

export type StepPlayerOptions = {
  /** Native server skips ControlSprite after 90 ticks without client input. */
  controlsEnabled?: boolean;
  /** Canonical POA frames used to retain native Skeleton.Pos[15] across ticks. */
  gostekAnimations?: GostekAnimationLibrary;
  /** The equipped native weapon is NOWEAPON/Punch or Combat Knife. */
  usesPunchAnimation?: boolean;
};

export type SimProjectile = {
  id: number;
  ownerId: string;
  /** Stable client shot identity used only for prediction reconciliation. */
  fireId: number;
  pelletIndex: number;
  x: number;
  y: number;
  previousX: number;
  previousY: number;
  vx: number;
  vy: number;
  ttl: number;
  gravityScale: number;
  radius: number;
  damage: number;
  /** Internal THROWNKNIFE HitMultiply * 0.01 for impact-speed damage. */
  damagePerSpeedTick?: number;
  knifeLaunchX?: number;
  knifeLaunchY?: number;
  knifeDamageDegradeCount?: number;
  explosionRadius: number;
  weaponIndex: number;
  weaponName: string;
  bulletStyle: number;
  color: string;
};

export type SimWeaponPickup = {
  id: number;
  weaponIndex: number;
  weaponName: string;
  ammo: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageTicks: number;
  ttlTicks: number;
};

export const THROWN_KNIFE_IDENTITY_BIT = 0x8000_0000;
/**
 * Deliberate stock-game feel tune: native 1.8 config uses 0 here. Partial
 * inheritance keeps a moving throw connected to its owner without giving the
 * knife the full momentum transfer of a grenade (1.0) or firearm (0.5).
 */
export const STOCK_THROWN_KNIFE_INHERITED_VELOCITY = 0.25;

export type ProjectileHit = {
  playerId: string;
  damaged: boolean;
  killed: boolean;
  x: number;
  y: number;
};

export const SIM_GRAVITY = 1150;
const SOLDAT_GRAVITY_ACCELERATION = 0.06 * 60 * 60;
const SOLDAT_BULLET_GRAVITY_ACCELERATION = 0.06 * 2.25 * 60 * 60;
/** Constants.pas DEFAULT_HEALTH, assigned to STARTHEALTH by the server. */
export const SOLDAT_DEFAULT_HEALTH = 150;

const GRAVITY = SIM_GRAVITY;
const SOLDAT_TICK_SECONDS = 1 / 60;
const SOLDAT_VELOCITY_SCALE = 60;
// SpriteParts stores these values as Pascal Single fields. Keep the public web
// velocity in pixels/second, but round native particle values at their actual
// binary32 assignment boundaries.
const SOLDAT_GRAVITY_TICK = Math.fround(0.06);
const SOLDAT_EULER_DAMPING = Math.fround(0.99);
const SOLDAT_BULLET_EULER_DAMPING = Math.fround(0.99);
const SOLDAT_BULLET_TIMEOUT_TICKS = 7 * 60;
const STOCK_THROWN_KNIFE_MAX_INHERITED_SPEED_TICK = 1.5;
const SOLDAT_MAX_TICK_VELOCITY = 11;
const SOLDAT_RUN_SPEED = 0.118;
const SOLDAT_RUN_SPEED_UP = SOLDAT_RUN_SPEED / 6;
const SOLDAT_FLY_SPEED = 0.03;
const SOLDAT_JUMP_SPEED = 0.66;
const SOLDAT_CROUCH_RUN_SPEED = SOLDAT_RUN_SPEED / 0.6;
const SOLDAT_ROLL_SPEED = SOLDAT_RUN_SPEED / 1.2;
const SOLDAT_JUMP_DIR_SPEED = 0.30;
const SOLDAT_JET_SPEED = 0.10;
const SURFACE_COEF_X = 0.97;
const SURFACE_COEF_Y = 0.97;
const CROUCH_MOVE_SURFACE_COEF_X = 0.85;
const CROUCH_MOVE_SURFACE_COEF_Y = 0.97;
const STAND_SURFACE_COEF_X = 0;
const STAND_SURFACE_COEF_Y = 0;
const PLAYER_RADIUS = 14;
const PLAYER_HIT_CENTER_Y = -12;
const SOLDAT_SPRITE_COLLISION_RADIUS = 3;
const SOLDAT_SLIDE_LIMIT = 0.2;
const SOLDAT_RESPAWN_TICKS = 360;
const GRENADE_SURFACE_COEF = 0.88;
const POLY_TYPE_NORMAL = 0;
const POLY_TYPE_ONLY_BULLETS = 1;
const POLY_TYPE_ONLY_PLAYER = 2;
const POLY_TYPE_DOESNT = 3;
const POLY_TYPE_ICE = 4;
const POLY_TYPE_DEADLY = 5;
const POLY_TYPE_BLOODY_DEADLY = 6;
const POLY_TYPE_BOUNCY = 18;
const POLY_TYPE_ONLY_FLAGGERS = 21;
const POLY_TYPE_NOT_FLAGGERS = 22;
const POLY_TYPE_BACKGROUND = 24;
const POLY_TYPE_BACKGROUND_TRANSITION = 25;

const SOLDAT_ANIMATION_DEFS: Record<
  SoldatAnimationName,
  { frames: number; speed: number; loop: boolean }
> = {
  stand: { frames: 17, speed: 3, loop: true },
  run: { frames: 38, speed: 1, loop: true },
  runBack: { frames: 33, speed: 1, loop: true },
  jump: { frames: 37, speed: 1, loop: false },
  jumpSide: { frames: 34, speed: 1, loop: false },
  fall: { frames: 7, speed: 1, loop: false },
  crouch: { frames: 15, speed: 1, loop: false },
  crouchRun: { frames: 28, speed: 2, loop: true },
  crouchRunBack: { frames: 28, speed: 2, loop: true },
  roll: { frames: 34, speed: 1, loop: false },
  rollBack: { frames: 32, speed: 1, loop: false },
  prone: { frames: 27, speed: 1, loop: false },
  proneMove: { frames: 28, speed: 2, loop: true },
  getUp: { frames: 25, speed: 1, loop: false },
  punch: { frames: 18, speed: 1, loop: false },
  throwWeapon: { frames: 26, speed: 1, loop: false },
};

export function jetFuelLimitForMap(map: Pick<PmsMap, "jetAmount">): number {
  return Math.max(0, Math.floor((119 * map.jetAmount) / 100));
}

export function createEmptyInput(): InputState {
  return {
    seq: 0,
    fireId: 0,
    throwId: 0,
    throwChargeTicks: 0,
    throwWeapon: false,
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    prone: false,
    jet: false,
    fire: false,
    weaponIndex: 2,
    aimX: 0,
    aimY: 0,
  };
}

export function createPlayer(
  id: string,
  name: string,
  color: string,
  map: PmsMap,
  weaponIndex = 2,
  team: TeamId = 0,
): SimPlayer {
  const spawn = randomizedSpawn(map, team);
  return {
    id,
    name,
    color,
    team,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    radius: PLAYER_RADIUS,
    health: SOLDAT_DEFAULT_HEALTH,
    jetFuel: jetFuelLimitForMap(map),
    onGround: false,
    groundNormalX: 0,
    groundNormalY: -1,
    groundPolyType: POLY_TYPE_NORMAL,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: false,
    wasRunningLeft: false,
    proneDirection: 1,
    wasFiring: false,
    fireCooldown: 0,
    weaponIndex,
    primaryWeaponIndex: weaponIndex,
    secondaryWeaponIndex: weaponIndex,
    ammoByWeapon: {},
    reloadTimer: 0,
    reloadDuration: 0,
    reloadWeaponIndex: undefined,
    reloadAmmo: 0,
    kills: 0,
    deaths: 0,
    respawnCounter: 0,
    legsAnimation: "stand",
    legsFrame: 1,
    legsFrameTick: 0,
    bodyAnimation: "stand",
    bodyFrame: 1,
    bodyFrameTick: 0,
    forceX: 0,
    forceY: 0,
    simulationAccumulator: 0,
    simulationTick: 0,
    direction: 1,
    input: createEmptyInput(),
  };
}

export function respawnPlayer(player: SimPlayer, map: PmsMap, team = player.team ?? 0): void {
  const spawn = randomizedSpawn(map, team);
  player.x = spawn.x;
  player.y = spawn.y;
  player.vx = 0;
  player.vy = 0;
  player.health = SOLDAT_DEFAULT_HEALTH;
  player.jetFuel = jetFuelLimitForMap(map);
  player.onGround = false;
  player.groundNormalX = 0;
  player.groundNormalY = -1;
  player.groundPolyType = POLY_TYPE_NORMAL;
  player.jumpSustainTimer = 0;
  player.jumpDirection = 0;
  player.wasJumping = false;
  player.wasRunningLeft = false;
  player.proneDirection = 1;
  player.wasFiring = false;
  player.fireCooldown = 0;
  player.reloadTimer = 0;
  player.reloadDuration = 0;
  player.reloadWeaponIndex = undefined;
  player.reloadAmmo = 0;
  player.respawnCounter = 0;
  player.legsAnimation = "stand";
  player.legsFrame = 1;
  player.legsFrameTick = 0;
  player.bodyAnimation = "stand";
  player.bodyFrame = 1;
  player.bodyFrameTick = 0;
  player.forceX = 0;
  player.forceY = 0;
  player.retainedPoint15X = undefined;
  player.retainedPoint15Y = undefined;
  player.retainedPoint16X = undefined;
  player.retainedPoint16Y = undefined;
  player.firePoint15X = undefined;
  player.firePoint15Y = undefined;
  player.firePoint16X = undefined;
  player.firePoint16Y = undefined;
  player.fireVelocityX = undefined;
  player.fireVelocityY = undefined;
}

/** Advances the native server-owned death countdown by one 60 Hz tick. */
export function advanceRespawnCounter(player: SimPlayer, map: PmsMap): boolean {
  if (player.health > 0) {
    return false;
  }
  if (player.respawnCounter < 1) {
    respawnPlayer(player, map);
    return true;
  }
  player.respawnCounter -= 1;
  return false;
}

/** Initializes the retained pre-animation Gostek weapon anchors after spawn. */
export function initializePlayerGostekSkeleton(
  player: SimPlayer,
  animations: GostekAnimationLibrary,
): void {
  refreshRetainedPoint15(player, animations);
}

export function stepPlayer(
  player: SimPlayer,
  map: PmsMap,
  dt: number,
  options: StepPlayerOptions = {},
): boolean {
  if (!Number.isFinite(dt) || dt <= 0) {
    return false;
  }

  ensureSoldatMovementState(player);
  player.simulationAccumulator = (player.simulationAccumulator ?? 0) + dt;
  const wholeTicks = Math.floor(
    (player.simulationAccumulator + SOLDAT_TICK_SECONDS * 1e-9) / SOLDAT_TICK_SECONDS,
  );
  if (wholeTicks < 1) {
    return false;
  }

  player.simulationAccumulator -= wholeTicks * SOLDAT_TICK_SECONDS;
  if (Math.abs(player.simulationAccumulator) < SOLDAT_TICK_SECONDS * 1e-9) {
    player.simulationAccumulator = 0;
  }

  let respawned = false;
  for (let tick = 0; tick < wholeTicks; tick += 1) {
    respawned =
      stepPlayerSoldatTick(
        player,
        map,
        options.controlsEnabled !== false,
        options.gostekAnimations,
        options.usesPunchAnimation === true,
      ) || respawned;
  }
  return respawned;
}

/**
 * Visual-only position between two native 60 Hz ticks. The authoritative
 * state remains untouched; this evaluates the next Euler displacement at a
 * fractional tick so high-refresh displays do not show repeated 60 Hz poses.
 */
export function extrapolatePlayerEulerPosition(
  player: Pick<SimPlayer, "x" | "y" | "vx" | "vy" | "forceX" | "forceY">,
  tickFraction: number,
): Vec2 {
  const fraction = clamp(tickFraction, 0, 1);
  return {
    x:
      player.x +
      (player.vx / SOLDAT_VELOCITY_SCALE + (player.forceX ?? 0)) * fraction,
    y:
      player.y +
      (player.vy / SOLDAT_VELOCITY_SCALE +
        (player.forceY ?? 0) +
        SOLDAT_GRAVITY_TICK) *
        fraction,
  };
}

function ensureSoldatMovementState(player: SimPlayer): void {
  player.x = soldatSingle(player.x);
  player.y = soldatSingle(player.y);
  player.forceX = soldatSingle(player.forceX ?? 0);
  player.forceY = soldatSingle(player.forceY ?? 0);
  player.simulationAccumulator ??= 0;
  player.simulationTick ??= 0;
  player.direction ??= 1;
}

function stepPlayerSoldatTick(
  player: SimPlayer,
  map: PmsMap,
  controlsEnabled: boolean,
  gostekAnimations: GostekAnimationLibrary | undefined,
  usesPunchAnimation: boolean,
): boolean {
  // ServerLoop increments MainTickCounter before sprite updates.
  player.simulationTick = (player.simulationTick ?? 0) + 1;
  // ControlSprite (and therefore Fire) executes before this tick rebuilds the
  // skeleton. Retain the point produced by the preceding sprite update.
  prepareSoldatFirePoint(player, gostekAnimations);
  // Parts.pas ParticleSystem.Euler: consume the force prepared by the previous
  // Control tick, move with the undamped velocity, then apply Euler damping.
  const oldPosition = { x: player.x, y: player.y };
  let vxTick = webVelocityToSoldat(player.vx);
  let vyTick = webVelocityToSoldat(player.vy);
  const forceX = soldatSingle(player.forceX ?? 0);
  const forceY = soldatSingle((player.forceY ?? 0) + SOLDAT_GRAVITY_TICK);
  vxTick = soldatSingle(vxTick + forceX);
  vyTick = soldatSingle(vyTick + forceY);
  player.x = soldatSingle(player.x + vxTick);
  player.y = soldatSingle(player.y + vyTick);
  vxTick = soldatSingle(vxTick * SOLDAT_EULER_DAMPING);
  vyTick = soldatSingle(vyTick * SOLDAT_EULER_DAMPING);
  player.vx = soldatVelocityToWeb(vxTick);
  player.vy = soldatVelocityToWeb(vyTick);
  // Fire runs before the current Control forces and map collision. Preserve
  // the particle velocity from that exact phase for InheritedVelocity.
  player.fireVelocityX = player.vx;
  player.fireVelocityY = player.vy;
  player.forceX = 0;
  player.forceY = 0;

  const controlDirection = player.direction ?? 1;
  if (controlsEnabled) {
    player.input.aimX = soldatSmallInt(
      player.input.aimX + webVelocityToSoldat(player.vx),
    );
    player.input.aimY = soldatSmallInt(
      player.input.aimY + webVelocityToSoldat(player.vy),
    );
    applySoldatControls(player, controlDirection, usesPunchAnimation);
  }
  player.direction = player.input.aimX >= player.x ? 1 : -1;
  refreshRetainedPoint15(player, gostekAnimations);
  advanceSoldatAnimations(player);

  resolveSoldatPlayerMapCollision(player, map, oldPosition);
  if (controlsEnabled) {
    rechargeSoldatJets(player, map);
  }

  player.vx = clamp(
    player.vx,
    -SOLDAT_MAX_TICK_VELOCITY * SOLDAT_VELOCITY_SCALE,
    SOLDAT_MAX_TICK_VELOCITY * SOLDAT_VELOCITY_SCALE,
  );
  player.vy = clamp(
    player.vy,
    -SOLDAT_MAX_TICK_VELOCITY * SOLDAT_VELOCITY_SCALE,
    SOLDAT_MAX_TICK_VELOCITY * SOLDAT_VELOCITY_SCALE,
  );

  player.fireCooldown = Math.max(0, player.fireCooldown - SOLDAT_TICK_SECONDS);
  const wasReloading = player.reloadTimer > 0;
  player.reloadTimer = Math.max(0, player.reloadTimer - SOLDAT_TICK_SECONDS);
  if (wasReloading && player.reloadTimer === 0) {
    finishReload(player);
  }

  const bound = map.sectorsNum * map.sectorsDivision - 50;
  if (Math.abs(player.x) > bound || Math.abs(player.y) > bound) {
    respawnPlayer(player, map);
    return true;
  }
  return false;
}

export type FireOriginSource = Pick<
  SimPlayer,
  | "x"
  | "y"
  | "direction"
  | "legsAnimation"
  | "legsFrame"
  | "bodyAnimation"
  | "bodyFrame"
  | "firePoint15X"
  | "firePoint15Y"
  | "firePoint16X"
  | "firePoint16Y"
> & { input: Pick<InputState, "aimX" | "aimY"> };

export type FireAimMode = "cursor" | "hands";

export type PlayerFireGeometry = {
  point15: Vec2;
  direction: Vec2;
  origin: Vec2;
};

export function fireOriginForPlayer(
  player: FireOriginSource,
  animations: GostekAnimationLibrary,
  map?: PmsMap,
  aimMode: FireAimMode = "cursor",
): Vec2 {
  return playerFireGeometry(player, animations, map, aimMode).origin;
}

/** Native prior-skeleton cursor direction and TSprite.Fire origin. */
export function playerFireGeometry(
  player: FireOriginSource,
  animations: GostekAnimationLibrary,
  map?: PmsMap,
  aimMode: FireAimMode = "cursor",
): PlayerFireGeometry {
  let point15: Vec2;
  let direction: Vec2;
  let origin: Vec2;

  if (Number.isFinite(player.firePoint15X) && Number.isFinite(player.firePoint15Y)) {
    point15 = soldatVector(player.firePoint15X ?? 0, player.firePoint15Y ?? 0);
    direction =
      aimMode === "hands" &&
      Number.isFinite(player.firePoint16X) &&
      Number.isFinite(player.firePoint16Y)
        ? soldatNormalize({
            x: point15.x - (player.firePoint16X ?? 0),
            y: point15.y - (player.firePoint16Y ?? 0),
          })
        : soldatNormalize({
            x: player.input.aimX - point15.x,
            y: player.input.aimY - point15.y,
          });
    origin = soldatVector(
      point15.x - direction.x * 4,
      point15.y - direction.y * 4 - 2,
    );
  } else {
    const poseInput = gostekPoseInput(player);
    const geometry = gostekFireGeometry(poseInput, animations);
    point15 = soldatVector(geometry.hand.x, geometry.hand.y);
    if (aimMode === "hands") {
      const pose = composeGostekSkeleton(poseInput, animations);
      const point16 = pose.points[15];
      direction = point16
        ? soldatNormalize({ x: point15.x - point16.x, y: point15.y - point16.y })
        : soldatNormalize(geometry.direction);
    } else {
      direction = soldatNormalize(geometry.direction);
    }
    origin = soldatVector(
      point15.x - direction.x * 4,
      point15.y - direction.y * 4 - 2,
    );
  }

  // Sprites.pas lowers an origin which starts inside a participating polygon.
  if (map && soldatFireOriginCollides(map, origin)) {
    origin = soldatVector(origin.x, origin.y + 2.5);
  }
  return { point15, direction, origin };
}

function prepareSoldatFirePoint(
  player: SimPlayer,
  animations: GostekAnimationLibrary | undefined,
): void {
  if (
    animations &&
    (!Number.isFinite(player.retainedPoint15X) ||
      !Number.isFinite(player.retainedPoint15Y) ||
      !Number.isFinite(player.retainedPoint16X) ||
      !Number.isFinite(player.retainedPoint16Y))
  ) {
    refreshRetainedPoint15(player, animations);
  }
  player.firePoint15X = player.retainedPoint15X;
  player.firePoint15Y = player.retainedPoint15Y;
  player.firePoint16X = player.retainedPoint16X;
  player.firePoint16Y = player.retainedPoint16Y;
}

function refreshRetainedPoint15(
  player: SimPlayer,
  animations: GostekAnimationLibrary | undefined,
): void {
  if (!animations) {
    return;
  }
  const pose = composeGostekSkeleton(gostekPoseInput(player), animations);
  const point15 = pose.points[14];
  const point16 = pose.points[15];
  if (!point15 || !point16) {
    throw new Error("Canonical Gostek pose is missing weapon points 15/16");
  }
  player.retainedPoint15X = soldatSingle(point15.x);
  player.retainedPoint15Y = soldatSingle(point15.y);
  player.retainedPoint16X = soldatSingle(point16.x);
  player.retainedPoint16Y = soldatSingle(point16.y);
}

function gostekPoseInput(player: FireOriginSource) {
  return {
    origin: { x: player.x, y: player.y },
    aim: { x: player.input.aimX, y: player.input.aimY },
    direction: player.direction ?? (player.input.aimX >= player.x ? 1 : -1),
    position: gostekPositionForLegsAnimation(player.legsAnimation),
    legs: { animation: player.legsAnimation, frame: player.legsFrame },
    body: { animation: player.bodyAnimation, frame: player.bodyFrame },
  } as const;
}

function soldatFireOriginCollides(map: PmsMap, origin: Vec2): boolean {
  for (const polygon of soldatSectorPolygons(map, origin, true)) {
    // PolyMap.pas CollisionTest EXCLUDED1 plus non-flag EXCLUDED2.
    if (
      polygon.type === 1 ||
      polygon.type === 2 ||
      polygon.type === 3 ||
      polygon.type === 11 ||
      polygon.type === 13 ||
      polygon.type === 15 ||
      polygon.type === 17 ||
      polygon.type === 21 ||
      polygon.type === 22 ||
      polygon.type === 23 ||
      polygon.type === 24 ||
      polygon.type === 25
    ) {
      continue;
    }
    if (soldatPointInPolygon(origin, polygon)) {
      return true;
    }
  }
  return false;
}

function applySoldatControls(
  player: SimPlayer,
  direction: -1 | 1,
  usesPunchAnimation: boolean,
): void {
  const networkInput = player.input;
  const resolved = resolveConflictingDirections(player, networkInput);
  player.input = resolved.input;
  try {
    // Control.pas starts Punch for both NOWEAPON and KNIFE while Fire is held.
    // BodyApplyAnimation deliberately does not restart the same animation.
    if (
      usesPunchAnimation &&
      player.input.fire &&
      !isRollingAnimation(player.bodyAnimation)
    ) {
      setAnimation(player, "body", "punch", 1);
    }
    applyProneTransitions(player, direction);
    const input = player.input;

    applySoldatJetControl(player, direction, resolved.pressedBothDirections);

    if (isRollingAnimation(player.bodyAnimation)) {
      applyRollingControl(player, direction);
    } else if (input.right && input.down) {
      applyDownRightControl(player, direction);
    } else if (input.left && input.down) {
      applyDownLeftControl(player, direction);
    } else if (
      player.legsAnimation === "prone" ||
      player.legsAnimation === "proneMove" ||
      player.legsAnimation === "getUp"
    ) {
      applyProneControl(player);
    } else if (input.right && input.jump) {
      applySideJumpControl(player, direction, 1);
    } else if (input.left && input.jump) {
      applySideJumpControl(player, direction, -1);
    } else if (input.jump) {
      applyVerticalJumpControl(player);
    } else if (input.down) {
      if (player.onGround) {
        applyLegsAnimation(player, "crouch", 1);
      }
    } else if (input.right) {
      applyLegsAnimation(player, direction === 1 ? "run" : "runBack", 1);
      if (player.onGround) {
        player.forceX = soldatSingle(SOLDAT_RUN_SPEED);
        player.forceY = soldatSingle(-SOLDAT_RUN_SPEED_UP);
      } else {
        player.forceX = soldatSingle(SOLDAT_FLY_SPEED);
      }
    } else if (input.left) {
      applyLegsAnimation(player, direction === -1 ? "run" : "runBack", 1);
      if (player.onGround) {
        player.forceX = soldatSingle(-SOLDAT_RUN_SPEED);
        player.forceY = soldatSingle(-SOLDAT_RUN_SPEED_UP);
      } else {
        player.forceX = soldatSingle(-SOLDAT_FLY_SPEED);
      }
    } else if (player.onGround) {
      applyLegsAnimation(player, "stand", 1);
    } else {
      applyLegsAnimation(player, "fall", 1);
    }

    synchronizeRollAnimations(player);
    finishRollIfComplete(player, direction);
    finishPunchIfComplete(player);
  } finally {
    // A network packet describes raw held keys. Native conflict handling
    // mutates only the current ControlSprite invocation, not the packet that is
    // reused if a datagram is lost.
    player.input = networkInput;
  }
}

function finishPunchIfComplete(player: SimPlayer): void {
  if (
    player.bodyAnimation === "punch" &&
    player.bodyFrame === SOLDAT_ANIMATION_DEFS.punch.frames
  ) {
    // The general final-frame branch at Control.pas:2108 returns Punch to the
    // position-appropriate idle body animation. The reduced simulator uses
    // Stand for that body state, as it already does for completed rolls.
    setAnimation(player, "body", "stand", 1);
  }
}

function resolveConflictingDirections(
  player: SimPlayer,
  input: InputState,
): { input: InputState; pressedBothDirections: boolean } {
  const pressedBothDirections = input.left && input.right;
  if (!pressedBothDirections) {
    player.wasRunningLeft = input.left;
    player.wasJumping = input.jump;
    return { input, pressedBothDirections: false };
  }

  const resolved = { ...input };
  if (player.wasJumping) {
    if (player.wasRunningLeft) {
      resolved.right = false;
    } else {
      resolved.left = false;
    }
  } else if (player.wasRunningLeft) {
    resolved.left = false;
  } else {
    resolved.right = false;
  }
  return { input: resolved, pressedBothDirections: true };
}

function applyProneTransitions(player: SimPlayer, direction: -1 | 1): void {
  const isProne =
    player.legsAnimation === "prone" ||
    player.legsAnimation === "proneMove";

  if (
    player.input.prone &&
    player.legsAnimation !== "getUp" &&
    !isProne
  ) {
    setAnimation(player, "legs", "prone", 1);
    setAnimation(player, "body", "prone", 1);
    player.proneDirection = direction;
    return;
  }

  if (
    isProne &&
    (player.input.prone || direction !== player.proneDirection) &&
    ((player.legsAnimation === "prone" && player.legsFrame > 23) ||
      player.legsAnimation === "proneMove")
  ) {
    setAnimation(player, "legs", "getUp", 9);
    setAnimation(player, "body", "getUp", 9);
    return;
  }

  if (player.legsAnimation !== "getUp") {
    return;
  }

  if (player.legsFrame > 20 && player.onGround && player.input.jump) {
    if (player.input.left || player.input.right) {
      setAnimation(player, "legs", "jumpSide", player.legsFrame - 20);
    } else {
      setAnimation(player, "legs", "jump", player.legsFrame - 15);
    }
    setAnimation(player, "body", "stand", 1);
    return;
  }

  if (player.legsFrame > 23) {
    if (player.input.left || player.input.right) {
      const forward = (direction === 1) !== player.input.left;
      setAnimation(player, "legs", forward ? "run" : "runBack", 1);
    } else {
      setAnimation(player, "legs", "stand", 1);
    }
    setAnimation(player, "body", "stand", 1);
  }
}

function applySoldatJetControl(
  player: SimPlayer,
  direction: -1 | 1,
  pressedBothDirections: boolean,
): void {
  const input = player.input;
  const startsBackflip =
    input.jet &&
    ((player.legsAnimation === "jumpSide" &&
      ((direction === -1 && input.right) ||
        (direction === 1 && input.left) ||
        pressedBothDirections)) ||
      (player.legsAnimation === "rollBack" && input.jump));

  if (startsBackflip) {
    setAnimation(player, "body", "rollBack", 1);
    applyLegsAnimation(player, "rollBack", 1);
    return;
  }

  if (!input.jet || player.jetFuel <= 0) {
    return;
  }

  const jetSpeed = SOLDAT_GRAVITY_TICK > 0.05 ? SOLDAT_JET_SPEED : SOLDAT_GRAVITY_TICK * 2;
  if (player.onGround) {
    player.forceY = soldatSingle(-2.5 * jetSpeed);
  } else if (player.legsAnimation === "prone" || player.legsAnimation === "proneMove") {
    player.forceX = soldatSingle((player.forceX ?? 0) + direction * jetSpeed * 0.5);
  } else {
    player.forceY = soldatSingle((player.forceY ?? 0) - jetSpeed);
  }

  if (
    player.legsAnimation !== "getUp" &&
    player.bodyAnimation !== "roll" &&
    player.bodyAnimation !== "rollBack"
  ) {
    applyLegsAnimation(player, "fall", 1);
  }
  player.jetFuel = Math.max(0, player.jetFuel - 1);
}

function applyRollingControl(player: SimPlayer, direction: -1 | 1): void {
  if (player.legsAnimation === "roll") {
    player.forceX = soldatSingle(
      direction * (player.onGround ? SOLDAT_ROLL_SPEED : 2 * SOLDAT_FLY_SPEED),
    );
    return;
  }
  if (player.legsAnimation !== "rollBack") {
    return;
  }

  player.forceX = soldatSingle(
    -direction * (player.onGround ? SOLDAT_ROLL_SPEED : 2 * SOLDAT_FLY_SPEED),
  );
  if (player.legsFrame > 1 && player.legsFrame < 8 && player.input.jump) {
    player.forceY = soldatSingle((player.forceY ?? 0) - SOLDAT_JUMP_DIR_SPEED * 1.5);
    player.forceX = soldatSingle(player.forceX * 0.5);
    player.vx = soldatVelocityToWeb(
      soldatSingle(webVelocityToSoldat(player.vx) * 0.8),
    );
  }
}

function applyDownRightControl(player: SimPlayer, direction: -1 | 1): void {
  if (!player.onGround) {
    return;
  }

  if (canStartRoll(player)) {
    const animation: SoldatAnimationName = direction === 1 ? "roll" : "rollBack";
    setAnimation(player, "body", animation, 1);
    setAnimation(player, "legs", animation, 1);
  } else {
    applyLegsAnimation(player, direction === 1 ? "crouchRun" : "crouchRunBack", 1);
  }

  if (player.legsAnimation === "crouchRun" || player.legsAnimation === "crouchRunBack") {
    player.forceX = soldatSingle(SOLDAT_CROUCH_RUN_SPEED);
  } else if (player.legsAnimation === "roll" || player.legsAnimation === "rollBack") {
    // This asymmetric initiation force is present only in Soldat's right branch.
    player.forceX = soldatSingle(2 * SOLDAT_CROUCH_RUN_SPEED);
  }
}

function applyDownLeftControl(player: SimPlayer, direction: -1 | 1): void {
  if (!player.onGround) {
    return;
  }

  if (canStartRoll(player)) {
    const animation: SoldatAnimationName = direction === 1 ? "rollBack" : "roll";
    setAnimation(player, "body", animation, 1);
    setAnimation(player, "legs", animation, 1);
  } else {
    applyLegsAnimation(player, direction === 1 ? "crouchRunBack" : "crouchRun", 1);
  }

  if (player.legsAnimation === "crouchRun" || player.legsAnimation === "crouchRunBack") {
    player.forceX = soldatSingle(-SOLDAT_CROUCH_RUN_SPEED);
  }
}

function canStartRoll(player: SimPlayer): boolean {
  return (
    player.legsAnimation === "run" ||
    player.legsAnimation === "runBack" ||
    player.legsAnimation === "fall" ||
    player.legsAnimation === "proneMove" ||
    (player.legsAnimation === "prone" && player.legsFrame >= 24)
  );
}

function applyProneControl(player: SimPlayer): void {
  if (player.legsAnimation === "getUp") {
    // GetUp is part of the prone branch condition, but Control.pas performs no
    // movement work for it here. Other source branches own that transition.
    return;
  }
  if (!player.onGround) {
    return;
  }
  if (
    (player.legsAnimation === "prone" && player.legsFrame > 25) ||
    player.legsAnimation === "proneMove"
  ) {
    if (player.input.left || player.input.right) {
      if (player.legsFrame < 4 || player.legsFrame > 14) {
        player.forceX = soldatSingle(
          player.input.left ? -SOLDAT_RUN_SPEED * 4 : SOLDAT_RUN_SPEED * 4,
        );
      }
      if (player.legsAnimation !== "proneMove") {
        setAnimation(player, "legs", "proneMove", 1);
      }
      setAnimation(player, "body", "proneMove", 1);
    } else {
      if (player.legsAnimation !== "prone") {
        setAnimation(player, "legs", "prone", 26);
      }
      player.legsFrame = 26;
    }
  }
}

function applySideJumpControl(
  player: SimPlayer,
  direction: -1 | 1,
  movementDirection: -1 | 1,
): void {
  if (player.onGround) {
    if (canStartSideJump(player.legsAnimation)) {
      applyLegsAnimation(player, "jumpSide", 1);
    }
    if (player.legsFrame === SOLDAT_ANIMATION_DEFS[player.legsAnimation].frames) {
      applyLegsAnimation(player, "run", 1);
    }
  } else if (player.legsAnimation === "roll" || player.legsAnimation === "rollBack") {
    const runningForward = direction === movementDirection;
    applyLegsAnimation(player, runningForward ? "run" : "runBack", 1);
  }

  if (player.legsAnimation === "jump" && player.legsFrame < 10) {
    applyLegsAnimation(player, "jumpSide", 1);
  }
  if (
    player.legsAnimation === "jumpSide" &&
    player.legsFrame > 3 &&
    player.legsFrame < 11
  ) {
    player.forceX = soldatSingle(movementDirection * SOLDAT_JUMP_DIR_SPEED);
    player.forceY = soldatSingle(-SOLDAT_JUMP_DIR_SPEED / 1.2);
  }
}

function canStartSideJump(animation: SoldatAnimationName): boolean {
  return (
    animation === "run" ||
    animation === "runBack" ||
    animation === "stand" ||
    animation === "crouch" ||
    animation === "crouchRun" ||
    animation === "crouchRunBack"
  );
}

function applyVerticalJumpControl(player: SimPlayer): void {
  if (player.onGround) {
    if (player.legsAnimation !== "jump") {
      applyLegsAnimation(player, "jump", 1);
    }
    if (player.legsFrame === SOLDAT_ANIMATION_DEFS[player.legsAnimation].frames) {
      applyLegsAnimation(player, "stand", 1);
    }
  }

  if (player.legsAnimation === "jump") {
    if (player.legsFrame > 8 && player.legsFrame < 15) {
      player.forceY = soldatSingle(-SOLDAT_JUMP_SPEED);
    }
    if (player.legsFrame === SOLDAT_ANIMATION_DEFS.jump.frames) {
      applyLegsAnimation(player, "fall", 1);
    }
  }
}

function applyLegsAnimation(
  player: SimPlayer,
  animation: SoldatAnimationName,
  frame: number,
): void {
  if (player.legsAnimation === "prone" || player.legsAnimation === "proneMove") {
    return;
  }
  setAnimation(player, "legs", animation, frame);
}

function isRollingAnimation(animation: SoldatAnimationName): boolean {
  return animation === "roll" || animation === "rollBack";
}

function synchronizeRollAnimations(player: SimPlayer): void {
  if (player.legsAnimation === "roll" && player.bodyAnimation !== "roll") {
    setAnimation(player, "body", "roll", 1);
  }
  if (player.bodyAnimation === "roll" && player.legsAnimation !== "roll") {
    applyLegsAnimation(player, "roll", 1);
  }
  if (player.legsAnimation === "rollBack" && player.bodyAnimation !== "rollBack") {
    setAnimation(player, "body", "rollBack", 1);
  }
  if (player.bodyAnimation === "rollBack" && player.legsAnimation !== "rollBack") {
    applyLegsAnimation(player, "rollBack", 1);
  }
  if (
    isRollingAnimation(player.bodyAnimation) &&
    player.legsFrame !== player.bodyFrame
  ) {
    const frame = Math.max(player.legsFrame, player.bodyFrame);
    player.legsFrame = frame;
    player.bodyFrame = frame;
  }
}

function finishRollIfComplete(player: SimPlayer, direction: -1 | 1): void {
  if (
    !isRollingAnimation(player.bodyAnimation) ||
    player.bodyFrame !== SOLDAT_ANIMATION_DEFS[player.bodyAnimation].frames
  ) {
    return;
  }

  const completedRoll = player.bodyAnimation;
  const movingSideways = player.input.left || player.input.right;
  if (player.onGround) {
    if (player.input.down) {
      if (movingSideways) {
        applyLegsAnimation(
          player,
          completedRoll === "roll" ? "crouchRun" : "crouchRunBack",
          1,
        );
      } else {
        applyLegsAnimation(player, "crouch", 15);
      }
    }
  } else if (completedRoll === "rollBack" && player.input.jump) {
    if (movingSideways) {
      const forward = (direction === 1) !== player.input.left;
      applyLegsAnimation(player, forward ? "run" : "runBack", 1);
    } else {
      applyLegsAnimation(player, "fall", 1);
    }
  } else if (player.input.down) {
    if (movingSideways) {
      applyLegsAnimation(
        player,
        completedRoll === "roll" ? "crouchRun" : "crouchRunBack",
        1,
      );
    } else {
      applyLegsAnimation(player, "crouch", 15);
    }
  }
  setAnimation(player, "body", "stand", 1);
}

function rechargeSoldatJets(player: SimPlayer, map: PmsMap): void {
  if (player.input.jet) {
    return;
  }
  const limit = jetFuelLimitForMap(map);
  if (player.jetFuel >= limit) {
    return;
  }
  if (player.onGround || (player.simulationTick ?? 0) % 2 === 0) {
    player.jetFuel = Math.min(limit, player.jetFuel + 1);
  }
}

function setAnimation(
  player: SimPlayer,
  part: "legs" | "body",
  animation: SoldatAnimationName,
  frame: number,
): void {
  const safeFrame = clamp(frame, 1, SOLDAT_ANIMATION_DEFS[animation].frames);
  if (part === "legs") {
    if (player.legsAnimation === animation) {
      return;
    }
    player.legsAnimation = animation;
    player.legsFrame = safeFrame;
    player.legsFrameTick = 0;
    return;
  }
  if (player.bodyAnimation === animation) {
    return;
  }
  if (player.bodyAnimation === "throwWeapon" && player.input.throwWeapon) {
    return;
  }
  player.bodyAnimation = animation;
  player.bodyFrame = safeFrame;
  player.bodyFrameTick = 0;
  player.bodyAnimationSpeed = undefined;
}

function advanceSoldatAnimations(player: SimPlayer): void {
  // Animations.pas advances once per game tick. Final-frame transitions belong
  // to Control and therefore happen on the following tick, before this advance.
  advanceAnimation(player, "legs", 1);
  advanceAnimation(player, "body", 1);
}

function advanceAnimation(player: SimPlayer, part: "legs" | "body", tickScale: number): void {
  const animation = part === "legs" ? player.legsAnimation : player.bodyAnimation;
  const def = SOLDAT_ANIMATION_DEFS[animation];
  let frame = part === "legs" ? player.legsFrame : player.bodyFrame;
  let frameTick = (part === "legs" ? player.legsFrameTick : player.bodyFrameTick) + tickScale;
  const speed = part === "body" && animation === "throwWeapon"
    ? player.bodyAnimationSpeed ?? def.speed
    : def.speed;
  while (frameTick >= speed) {
    frameTick -= speed;
    frame += 1;
    if (frame > def.frames) {
      frame = def.loop ? 1 : def.frames;
      if (!def.loop) {
        frameTick = 0;
        break;
      }
    }
  }
  if (part === "legs") {
    player.legsFrame = frame;
    player.legsFrameTick = frameTick;
  } else {
    player.bodyFrame = frame;
    player.bodyFrameTick = frameTick;
  }
}

export function switchWeapon(
  player: SimPlayer,
  weaponIndex: number,
  weapons: WeaponDefinition[],
): boolean {
  if (weaponIndex < 0 || weaponIndex >= weapons.length || weaponIndex === player.weaponIndex) {
    return false;
  }
  player.weaponIndex = weaponIndex;
  player.fireCooldown = Math.max(player.fireCooldown, 0.08);
  player.reloadTimer = 0;
  player.reloadDuration = 0;
  player.reloadWeaponIndex = undefined;
  player.reloadAmmo = 0;
  ensureAmmo(player, weapons[weaponIndex]);
  return true;
}

export function startReload(player: SimPlayer, weapon: WeaponDefinition): void {
  player.reloadDuration = reloadSeconds(weapon);
  player.reloadTimer = player.reloadDuration;
  player.reloadWeaponIndex = weapon.index;
  player.reloadAmmo = weapon.ammo;
}

export function reloadProgressForPlayer(player: SimPlayer): number {
  if (player.reloadTimer <= 0 || player.reloadDuration <= 0) {
    return 0;
  }
  return clamp(1 - player.reloadTimer / player.reloadDuration, 0, 1);
}

export function collidesWithPlayer(polygonType: number): boolean {
  return (
    polygonType !== POLY_TYPE_ONLY_BULLETS &&
    polygonType !== POLY_TYPE_DOESNT &&
    polygonType !== POLY_TYPE_BACKGROUND &&
    polygonType !== POLY_TYPE_BACKGROUND_TRANSITION
  );
}

function collidesWithProjectile(polygonType: number): boolean {
  return (
    polygonType !== POLY_TYPE_ONLY_PLAYER &&
    polygonType !== POLY_TYPE_DOESNT &&
    polygonType !== POLY_TYPE_ONLY_FLAGGERS &&
    polygonType !== POLY_TYPE_NOT_FLAGGERS &&
    polygonType !== POLY_TYPE_BACKGROUND &&
    polygonType !== POLY_TYPE_BACKGROUND_TRANSITION
  );
}

export function stepProjectile(
  projectile: SimProjectile,
  map: PmsMap,
  dt: number,
): boolean {
  projectile.ttl -= dt;
  projectile.previousX = projectile.x;
  projectile.previousY = projectile.y;
  if (projectile.bulletStyle === 13 && projectile.damagePerSpeedTick !== undefined) {
    // CheckSpriteCollision runs before BulletParts Euler. Knife damage uses
    // the velocity entering this tick, rather than its launch velocity.
    const vxTick = Math.fround(projectile.vx / SOLDAT_VELOCITY_SCALE);
    const vyTick = Math.fround(projectile.vy / SOLDAT_VELOCITY_SCALE);
    projectile.damage =
      Math.hypot(vxTick, vyTick) * projectile.damagePerSpeedTick;
  }
  // Native TBullet.Update kills a timed-out bullet before BulletParts runs its
  // Euler pass. A 420-tick thrown knife therefore receives 419 movement steps.
  if (
    projectile.bulletStyle === 13 &&
    projectile.ttl <= SOLDAT_TICK_SECONDS * 1e-9
  ) {
    return false;
  }
  if (
    projectile.bulletStyle === 13 &&
    projectile.damagePerSpeedTick !== undefined &&
    projectile.knifeLaunchX !== undefined &&
    projectile.knifeLaunchY !== undefined &&
    Math.round(projectile.ttl * SOLDAT_VELOCITY_SCALE) % 6 === 0
  ) {
    // THROWNKNIFE is weapon 53, so the Guns[KNIFE] distance-degrade exemption
    // does not apply. Native changes HitMultiply after collision checks, making
    // the reduced value effective on the following tick.
    const degradation = projectile.knifeDamageDegradeCount ?? 0;
    const distance = Math.hypot(
      projectile.x - projectile.knifeLaunchX,
      projectile.y - projectile.knifeLaunchY,
    );
    const threshold = degradation === 0 ? 500 : degradation === 1 ? 900 : Infinity;
    if (distance > threshold) {
      projectile.damagePerSpeedTick *= 0.5;
      projectile.knifeDamageDegradeCount = degradation + 1;
    }
  }
  if (
    projectile.bulletStyle === 13 &&
    Math.abs(dt - SOLDAT_TICK_SECONDS) < SOLDAT_TICK_SECONDS * 1e-9
  ) {
    // Parts.pas Euler order for BulletParts: add gravity, move with the
    // undamped velocity, then retain 99% velocity for the next 60 Hz tick.
    // The old port omitted that last operation, allowing a full-charge knife
    // to travel almost four times its native maximum horizontal distance.
    let vxTick = Math.fround(projectile.vx / SOLDAT_VELOCITY_SCALE);
    let vyTick = Math.fround(projectile.vy / SOLDAT_VELOCITY_SCALE);
    const gravityTick = Math.fround(
      (GRAVITY * projectile.gravityScale) /
        (SOLDAT_VELOCITY_SCALE * SOLDAT_VELOCITY_SCALE),
    );
    vyTick = Math.fround(vyTick + gravityTick);
    projectile.x = Math.fround(projectile.x + vxTick);
    projectile.y = Math.fround(projectile.y + vyTick);
    vxTick = Math.fround(vxTick * SOLDAT_BULLET_EULER_DAMPING);
    vyTick = Math.fround(vyTick * SOLDAT_BULLET_EULER_DAMPING);
    projectile.vx = vxTick * SOLDAT_VELOCITY_SCALE;
    projectile.vy = vyTick * SOLDAT_VELOCITY_SCALE;
  } else {
    projectile.vy += GRAVITY * projectile.gravityScale * dt;
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;
  }

  if (projectile.ttl <= 0) {
    return false;
  }

  if (projectile.bulletStyle === 13) {
    const start = { x: projectile.previousX, y: projectile.previousY };
    const end = { x: projectile.x, y: projectile.y };
    let firstHit = Number.POSITIVE_INFINITY;
    for (const polygon of map.polygons) {
      if (
        !collidesWithProjectile(polygon.type) ||
        !segmentNearBounds(start, end, polygon, 4)
      ) {
        continue;
      }
      const hit = segmentTriangleIntersectionFraction(start, end, polygon);
      if (hit !== undefined) firstHit = Math.min(firstHit, hit);
    }
    if (firstHit <= 1) {
      // Stop the damage segment at the first wall. Native performs map checks
      // before sprite checks, so a target behind this point cannot be hit.
      projectile.x = start.x + (end.x - start.x) * firstHit;
      projectile.y = start.y + (end.y - start.y) * firstHit;
      return false;
    }
    return true;
  }

  for (const polygon of map.polygons) {
    if (!collidesWithProjectile(polygon.type)) {
      continue;
    }
    if (!pointNearBounds(projectile.x, projectile.y, polygon, 4)) {
      continue;
    }
    if (pointInTriangle({ x: projectile.x, y: projectile.y }, polygon)) {
      if (bouncesFromMap(projectile)) {
        bounceProjectile(projectile, polygon);
        return true;
      }
      return false;
    }
  }

  return true;
}

/** Predicts when an unacknowledged local projectile first reaches terrain. */
export function projectileMapCollisionAgeTicks(
  projectile: SimProjectile,
  map: PmsMap,
  maximumTicks: number,
): number | undefined {
  const simulated = { ...projectile };
  const collisionFreeMap = { ...map, polygons: [] };
  for (let tick = 0; tick < maximumTicks; tick += 1) {
    const startX = simulated.x;
    const startY = simulated.y;
    const collisionFree = { ...simulated };
    const survivesWithoutTerrain = stepProjectile(
      collisionFree,
      collisionFreeMap,
      SOLDAT_TICK_SECONDS,
    );
    if (!stepProjectile(simulated, map, SOLDAT_TICK_SECONDS)) {
      if (!survivesWithoutTerrain) return undefined;
      const fullDistance = Math.hypot(
        collisionFree.x - startX,
        collisionFree.y - startY,
      );
      const hitDistance = Math.hypot(simulated.x - startX, simulated.y - startY);
      return tick + clamp(hitDistance / Math.max(1e-9, fullDistance), 0, 1);
    }
  }
  return undefined;
}

function bouncesFromMap(projectile: SimProjectile): boolean {
  return projectile.bulletStyle === 2 || projectile.bulletStyle === 5;
}

function bounceProjectile(projectile: SimProjectile, polygon: PmsPolygon): void {
  const correction = circleTriangleCorrection(
    { x: projectile.x, y: projectile.y },
    projectile.radius,
    polygon,
  );
  if (!correction) {
    projectile.vx *= GRENADE_SURFACE_COEF;
    projectile.vy *= -GRENADE_SURFACE_COEF;
    return;
  }

  projectile.x += correction.x;
  projectile.y += correction.y;
  const length = Math.hypot(correction.x, correction.y) || 1;
  const nx = correction.x / length;
  const ny = correction.y / length;
  const intoSurface = projectile.vx * nx + projectile.vy * ny;
  if (intoSurface < 0) {
    projectile.vx -= (1 + GRENADE_SURFACE_COEF) * intoSurface * nx;
    projectile.vy -= (1 + GRENADE_SURFACE_COEF) * intoSurface * ny;
  }
  projectile.vx *= GRENADE_SURFACE_COEF;
  projectile.vy *= GRENADE_SURFACE_COEF;
  projectile.previousX = projectile.x - projectile.vx / 60;
  projectile.previousY = projectile.y - projectile.vy / 60;
}

export function spawnProjectile(
  id: number,
  owner: SimPlayer,
  weapon: WeaponDefinition,
  animations: GostekAnimationLibrary,
  map: PmsMap,
  fireId = 0,
): SimProjectile[] {
  if (owner.fireCooldown > 0 || owner.reloadTimer > 0 || owner.health <= 0) {
    return [];
  }

  const ammoInClip = ensureAmmo(owner, weapon);
  if (ammoInClip <= 0) {
    startReload(owner, weapon);
    return [];
  }

  const fireGeometry = playerFireGeometry(
    owner,
    animations,
    map,
    weapon.bulletStyle === 11 ? "hands" : "cursor",
  );
  const aim = fireGeometry.direction;
  const pellets = weapon.bulletStyle === 3 ? 6 : 1;
  const projectiles: SimProjectile[] = [];
  const spread = weapon.bulletSpread + movementSpread(owner, weapon);
  const baseDamage = damageToHealth(weapon) / Math.sqrt(pellets);
  const sourceVelocityX = owner.fireVelocityX ?? owner.vx;
  const sourceVelocityY = owner.fireVelocityY ?? owner.vy;

  owner.fireCooldown = fireIntervalSeconds(weapon);
  owner.ammoByWeapon[weapon.index] = Math.max(0, ammoInClip - 1);
  if (owner.ammoByWeapon[weapon.index] === 0 && weapon.reloadTimeTicks > 3) {
    startReload(owner, weapon);
  }

  for (let i = 0; i < pellets; i += 1) {
    const random =
      fireId > 0 ? deterministicShotRandom(owner.id, fireId, i) : Math.random();
    const angle = Math.atan2(aim.y, aim.x) + (random - 0.5) * spread;
    const sx = Math.cos(angle);
    const sy = Math.sin(angle);
    const velocityTickX = soldatSingle(
      sx * weapon.speed + webVelocityToSoldat(sourceVelocityX) * weapon.inheritedVelocity,
    );
    const velocityTickY = soldatSingle(
      sy * weapon.speed + webVelocityToSoldat(sourceVelocityY) * weapon.inheritedVelocity,
    );
    // TSprite.Fire advances these two weapon bodies before CreateBullet; flame
    // receives one further velocity offset inside CreateBullet itself.
    const originVelocityScale =
      weapon.name === "Flamer" ? 3 : weapon.name === "Chainsaw" ? 2 : 0;
    const origin = soldatVector(
      fireGeometry.origin.x + velocityTickX * originVelocityScale,
      fireGeometry.origin.y + velocityTickY * originVelocityScale,
    );
    const style = projectileStyle(weapon);
    projectiles.push({
      id: id + i,
      ownerId: owner.id,
      fireId,
      pelletIndex: i,
      x: origin.x,
      y: origin.y,
      // ParticleSystem.CreatePart initializes OldPos to Start.
      previousX: origin.x,
      previousY: origin.y,
      vx: soldatVelocityToWeb(velocityTickX),
      vy: soldatVelocityToWeb(velocityTickY),
      ttl: style.ttl,
      gravityScale: style.gravityScale,
      radius: style.radius,
      damage: baseDamage * style.damageScale,
      explosionRadius: style.explosionRadius,
      weaponIndex: weapon.index,
      weaponName: weapon.name,
      bulletStyle: weapon.bulletStyle,
      color: style.color,
    });
  }

  if (isMeleeWeapon(weapon)) {
    for (const projectile of projectiles) {
      projectile.vx *= 0.25;
      projectile.vy *= 0.25;
    }
  }

  return projectiles;
}

/**
 * Control.pas:714-735 charged thrown knife. ThrowWeapon runs at speed 2;
 * frames 1..16 therefore take 30 ticks, while D clamps frames to 8..16.
 */
export function spawnThrownKnife(
  id: number,
  owner: SimPlayer,
  knife: WeaponDefinition,
  throwId: number,
  chargeTicks: number,
): SimProjectile {
  const point15 = soldatVector(
    owner.firePoint15X ?? owner.retainedPoint15X ?? owner.x,
    owner.firePoint15Y ?? owner.retainedPoint15Y ?? owner.y - 12,
  );
  const point16 = soldatVector(
    owner.firePoint16X ?? owner.retainedPoint16X ?? owner.x,
    owner.firePoint16Y ?? owner.retainedPoint16Y ?? owner.y - 10,
  );
  const direction = soldatNormalize({
    x: owner.input.aimX - point15.x,
    y: owner.input.aimY - point15.y,
  });
  const frame = clamp(1 + Math.floor(clamp(chargeTicks, 0, 30) / 2), 1, 16);
  const charge = clamp(frame, 8, 16) / 16;
  const speedTick = soldatSingle(knife.speed * 1.5 * charge);
  const inherited = thrownKnifeInheritedVelocityTick(owner, knife);
  const inheritedVX = inherited.x;
  const inheritedVY = inherited.y;
  const vx = soldatVelocityToWeb(soldatSingle(direction.x * speedTick + inheritedVX));
  const vy = soldatVelocityToWeb(soldatSingle(direction.y * speedTick + inheritedVY));
  const initialImpactSpeedTick = Math.hypot(
    webVelocityToSoldat(vx),
    webVelocityToSoldat(vy),
  );
  return {
    id,
    ownerId: owner.id,
    fireId: (THROWN_KNIFE_IDENTITY_BIT | throwId) >>> 0,
    pelletIndex: 0,
    x: point16.x,
    y: point16.y,
    previousX: point16.x,
    previousY: point16.y,
    vx,
    vy,
    ttl: 7,
    gravityScale: SOLDAT_BULLET_GRAVITY_ACCELERATION / SIM_GRAVITY,
    radius: 4,
    damage: initialImpactSpeedTick * knife.damage * 0.01,
    damagePerSpeedTick: knife.damage * 0.01,
    knifeLaunchX: point16.x,
    knifeLaunchY: point16.y,
    knifeDamageDegradeCount: 0,
    explosionRadius: 0,
    weaponIndex: knife.index,
    weaponName: knife.name,
    bulletStyle: 13,
    color: "#f8f8f8",
  };
}

function thrownKnifeInheritedVelocityTick(
  owner: SimPlayer,
  knife: WeaponDefinition,
): Vec2 {
  const sourceVelocityX = owner.fireVelocityX ?? owner.vx;
  const sourceVelocityY = owner.fireVelocityY ?? owner.vy;
  // Control.pas uses the hidden THROWNKNIFE's InheritedVelocity, copied from
  // Combat Knife. Preserve explicit nonzero mod values. Stock config is zero,
  // where this port intentionally applies the restrained feel tune above.
  const stockTune = knife.inheritedVelocity === 0;
  const factor = stockTune
    ? STOCK_THROWN_KNIFE_INHERITED_VELOCITY
    : knife.inheritedVelocity;
  let x = soldatSingle(webVelocityToSoldat(sourceVelocityX) * factor);
  let y = soldatSingle(webVelocityToSoldat(sourceVelocityY) * factor);
  if (stockTune) {
    const speed = Math.hypot(x, y);
    if (speed > STOCK_THROWN_KNIFE_MAX_INHERITED_SPEED_TICK) {
      const scale = STOCK_THROWN_KNIFE_MAX_INHERITED_SPEED_TICK / speed;
      x = soldatSingle(x * scale);
      y = soldatSingle(y * scale);
    }
  }
  return { x, y };
}

/**
 * Things.pas CreateThing weapon branch. Native guns are two-point Verlet
 * skeletons: both points inherit player velocity, then cursor-direction
 * offsets of 0.01 and 3 tick-pixels are applied. The web pickup stores their
 * center, so its translational velocity is the mean of those point deltas.
 */
export function thrownWeaponPickupVelocity(owner: SimPlayer): Vec2 {
  const point15 = soldatVector(
    owner.firePoint15X ?? owner.retainedPoint15X ?? owner.x,
    owner.firePoint15Y ?? owner.retainedPoint15Y ?? owner.y - 12,
  );
  const direction = soldatNormalize({
    x: owner.input.aimX - point15.x,
    y: owner.input.aimY - point15.y,
  });
  const playerVX = webVelocityToSoldat(owner.vx);
  const playerVY = webVelocityToSoldat(owner.vy);
  const firstOffset = owner.health > 0 ? 0.01 : 0.02;
  const secondOffset = owner.health > 0 ? 3 : 0.64;
  const firstVX = soldatSingle(playerVX + soldatSingle(direction.x * firstOffset));
  const firstVY = soldatSingle(playerVY + soldatSingle(direction.y * firstOffset));
  const secondVX = soldatSingle(playerVX + soldatSingle(direction.x * secondOffset));
  const secondVY = soldatSingle(playerVY + soldatSingle(direction.y * secondOffset));
  return {
    x: soldatVelocityToWeb(soldatSingle((firstVX + secondVX) / 2)),
    y: soldatVelocityToWeb(soldatSingle((firstVY + secondVY) / 2)),
  };
}

/** Lightweight authoritative equivalent of the native RifleSkeleton weapon thing. */
export function stepWeaponPickup(pickup: SimWeaponPickup, map: PmsMap): boolean {
  pickup.ageTicks += 1;
  pickup.ttlTicks -= 1;
  if (pickup.ttlTicks <= 0) return false;
  const previousX = pickup.x;
  const previousY = pickup.y;
  const physics = weaponThingPhysics(pickup.weaponName);
  pickup.vy += (SOLDAT_GRAVITY_ACCELERATION * physics.gravityFactor) / 60;
  pickup.x += pickup.vx / 60;
  pickup.y += pickup.vy / 60;
  pickup.vx *= physics.damping;
  pickup.vy *= physics.damping;
  for (const polygon of map.polygons) {
    if (!collidesWithPlayer(polygon.type) || !pointNearBounds(pickup.x, pickup.y, polygon, 10)) continue;
    if (pointInTriangle(pickup, polygon)) {
      pickup.x = previousX;
      pickup.y = previousY;
      pickup.vx *= 0.55;
      pickup.vy *= -0.28;
      if (Math.abs(pickup.vy) < 18) pickup.vy = 0;
      break;
    }
  }
  return true;
}

function weaponThingPhysics(name: string): { damping: number; gravityFactor: number } {
  // Things.pas CreateThing weapon branches. The port currently represents the
  // native two-point RifleSkeleton by its center, but preserves each thing's
  // source damping and gravity constants.
  switch (name) {
    case "USSOCOM": return { damping: 0.994, gravityFactor: 1.05 };
    case "Desert Eagles": return { damping: 0.996, gravityFactor: 1.09 };
    case "HK MP5": return { damping: 0.995, gravityFactor: 1.11 };
    case "Ak-74":
    case "Steyr AUG": return { damping: 0.994, gravityFactor: 1.16 };
    case "Spas-12": return { damping: 0.993, gravityFactor: 1.15 };
    case "Ruger 77": return { damping: 0.993, gravityFactor: 1.13 };
    case "M79": return { damping: 0.994, gravityFactor: 1.15 };
    case "Barret M82A1": return { damping: 0.993, gravityFactor: 1.18 };
    case "FN Minimi": return { damping: 0.993, gravityFactor: 1.2 };
    case "XM214 Minigun": return { damping: 0.991, gravityFactor: 1.4 };
    case "Combat Knife":
    case "Chainsaw":
    case "M72 LAW": return { damping: 0.994, gravityFactor: 1.15 };
    default: return { damping: 0.994, gravityFactor: 1.15 };
  }
}

/** Same networking seed on the predicting client and authoritative server. */
function deterministicShotRandom(ownerId: string, fireId: number, pelletIndex: number): number {
  let hash = 0x811c9dc5;
  const seed = `${ownerId}:${fireId}:${pelletIndex}`;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  return (hash >>> 0) / 0x1_0000_0000;
}

export function damagePlayersFromProjectile(
  projectile: SimProjectile,
  players: Iterable<SimPlayer>,
  _map: PmsMap,
  canDamage: (player: SimPlayer) => boolean = () => true,
): ProjectileHit | undefined {
  const thrownKnife = projectile.bulletStyle === 13;
  for (const player of players) {
    if (player.health <= 0) continue;
    const ownerHit = player.id === projectile.ownerId;
    const ownerVulnerable =
      thrownKnife &&
      Math.round(projectile.ttl * SOLDAT_VELOCITY_SCALE) <
        SOLDAT_BULLET_TIMEOUT_TICKS - 20;
    if (ownerHit && !ownerVulnerable) continue;
    const damageAllowed = canDamage(player) || (thrownKnife && ownerHit);
    // Native THROWNKNIFE still collides with a teammate when HealthHit will
    // suppress friendly damage; ordinary projectiles retain pass-through.
    if (!damageAllowed && !thrownKnife) continue;
    const distance = distancePointToSegment(
      playerHitCenter(player),
      { x: projectile.previousX, y: projectile.previousY },
      { x: projectile.x, y: projectile.y },
    );
    const hitRadius = projectile.explosionRadius || projectile.radius;
    if (distance > player.radius + hitRadius) {
      continue;
    }

    if (!damageAllowed) {
      return {
        playerId: player.id,
        damaged: false,
        killed: false,
        x: player.x,
        y: player.y + PLAYER_HIT_CENTER_Y,
      };
    }

    const falloff = projectile.explosionRadius
      ? 1 - Math.min(0.72, distance / Math.max(1, projectile.explosionRadius))
      : 1;
    player.health -= projectile.damage * falloff;
    if (player.health <= 0) {
      beginPlayerDeath(player);
      const hit: ProjectileHit = {
        playerId: player.id,
        damaged: true,
        killed: true,
        x: player.x,
        y: player.y + PLAYER_HIT_CENTER_Y,
      };
      return hit;
    }
    return {
      playerId: player.id,
      damaged: true,
      killed: false,
      x: player.x,
      y: player.y + PLAYER_HIT_CENTER_Y,
    };
  }
  return undefined;
}

function beginPlayerDeath(player: SimPlayer): void {
  player.health = 0;
  player.deaths += 1;
  player.respawnCounter = SOLDAT_RESPAWN_TICKS;
}

export function ammoInClip(player: SimPlayer, weapon: WeaponDefinition): number {
  return ensureAmmo(player, weapon);
}

function ensureAmmo(player: SimPlayer, weapon: WeaponDefinition): number {
  if (player.ammoByWeapon[weapon.index] === undefined) {
    player.ammoByWeapon[weapon.index] = weapon.ammo;
  }
  return player.ammoByWeapon[weapon.index];
}

function finishReload(player: SimPlayer): void {
  if (player.reloadWeaponIndex !== undefined && player.reloadAmmo > 0) {
    player.ammoByWeapon[player.reloadWeaponIndex] = player.reloadAmmo;
  }
  player.reloadDuration = 0;
  player.reloadWeaponIndex = undefined;
  player.reloadAmmo = 0;
}

function damageToHealth(weapon: WeaponDefinition): number {
  if (weapon.damage >= 100) {
    return weapon.damage / 34;
  }
  return weapon.damage * weapon.speed * 1.45;
}

function movementSpread(player: SimPlayer, weapon: WeaponDefinition): number {
  const speed = Math.hypot(player.vx, player.vy);
  return (speed / 360) * weapon.movementAcc;
}

function projectileStyle(weapon: WeaponDefinition): {
  ttl: number;
  gravityScale: number;
  radius: number;
  explosionRadius: number;
  damageScale: number;
  color: string;
} {
  switch (weapon.bulletStyle) {
    case 2:
      return {
        ttl: 2.4,
        gravityScale: 1,
        radius: 5,
        explosionRadius: 58,
        damageScale: 1.25,
        color: "#34302b",
      };
    case 3:
      return {
        ttl: 0.65,
        gravityScale: 0.12,
        radius: 2,
        explosionRadius: 0,
        damageScale: 0.72,
        color: "#f4da93",
      };
    case 4:
    case 12:
      return {
        ttl: weapon.bulletStyle === 12 ? 1.2 : 2.2,
        gravityScale: weapon.bulletStyle === 12 ? 0.08 : 1,
        radius: 6,
        explosionRadius: 78,
        damageScale: 1.45,
        color: "#ffb14a",
      };
    case 5:
    case 8:
      return {
        ttl: 0.5,
        gravityScale: -0.08,
        radius: 5,
        explosionRadius: 0,
        damageScale: 0.45,
        color: "#ff6b24",
      };
    case 6:
    case 11:
    case 13:
      return {
        ttl: 0.08,
        gravityScale: 0,
        radius: 18,
        explosionRadius: 0,
        damageScale: 1.1,
        color: "#f8f8f8",
      };
    case 7:
      return {
        ttl: 1.2,
        gravityScale: 0.2,
        radius: 3,
        explosionRadius: 0,
        damageScale: 1,
        color: "#dfc184",
      };
    default:
      return {
        ttl: 1.15,
        gravityScale: 0.02,
        radius: 2,
        explosionRadius: 0,
        damageScale: 1,
        color: "#f8e29b",
      };
  }
}

function chooseSpawn(map: PmsMap): Vec2 | undefined {
  const active = map.spawnpoints.filter((spawn) => spawn.active);
  // Things.pas RandomizeStart(Start, Team): neutral players request team 0;
  // only when that exact active pool is empty does native use all active
  // spawnpoints. Inactive spawnpoints never enter either pool.
  const neutral = active.filter((spawn) => spawn.team === 0);
  const pool = neutral.length > 0 ? neutral : active;
  if (pool.length > 0) {
    return pool[Math.floor(Math.random() * pool.length)];
  }
  // RandomizeStart initializes Start to (0, 0) before collecting spawns.
  return undefined;
}

function randomizedSpawn(map: PmsMap, team: TeamId = 0): Vec2 {
  const spawn = chooseSpawnForTeam(map, team);
  if (!spawn) {
    return { x: 0, y: 0 };
  }
  return {
    x: soldatSingle(spawn.x - 4 + Math.floor(Math.random() * 8)),
    y: soldatSingle(spawn.y - 4 + Math.floor(Math.random() * 4)),
  };
}

/** Mirrors Things.pas RandomizeStart: exact active team pool, then all active. */
export function chooseSpawnForTeam(map: PmsMap, team: TeamId = 0) {
  const active = map.spawnpoints.filter((spawn) => spawn.active);
  const exact = active.filter((spawn) => spawn.team === team);
  const pool = exact.length > 0 ? exact : active;
  return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : undefined;
}

type SoldatCollisionState = {
  oldPosition: Vec2;
  velocity: Vec2;
};

type SoldatCollisionHit = {
  polygonType: number;
  /** Outward-facing normal retained for the web snapshot API. */
  normal: Vec2;
};

type SoldatPolygonData = {
  normals: [Vec2, Vec2, Vec2];
  bounciness: number;
};

const soldatPolygonDataCache = new WeakMap<PmsPolygon, SoldatPolygonData>();

function resolveSoldatPlayerMapCollision(
  player: SimPlayer,
  map: PmsMap,
  oldPosition: Vec2,
): void {
  const state: SoldatCollisionState = {
    oldPosition: soldatVector(oldPosition.x, oldPosition.y),
    velocity: soldatVector(
      webVelocityToSoldat(player.vx),
      webVelocityToSoldat(player.vy),
    ),
  };

  // Sprites.pas:819-870. Calls are intentionally not combined: the first foot
  // collision suppresses the second one, while head, radius, and vertex probes
  // retain their native ordering and side effects.
  soldatCheckMapCollision(player, map, state, player.x - 3.5, player.y - 12, 1);
  soldatCheckMapCollision(player, map, state, player.x + 3.5, player.y - 12, 1);

  let bodyY = 0;
  let armS = 0;
  if (player.input.left !== player.input.right) {
    if (player.input.left !== ((player.direction ?? 1) === 1)) {
      armS = 0.25;
    } else {
      bodyY = 0.25;
    }
  }
  if (
    bodyY === 0 &&
    soldatRayPointCollision(map, { x: player.x + 2, y: player.y + 1.9 })
  ) {
    bodyY = 0.25;
  }
  if (
    armS === 0 &&
    soldatRayPointCollision(map, { x: player.x - 2, y: player.y + 1.9 })
  ) {
    armS = 0.25;
  }

  let groundHit = soldatCheckMapCollision(
    player,
    map,
    state,
    player.x + 2,
    player.y + 2 - bodyY,
    0,
  );
  if (!groundHit) {
    groundHit = soldatCheckMapCollision(
      player,
      map,
      state,
      player.x - 2,
      player.y + 2 - armS,
      0,
    );
  }

  const radiusHit = soldatCheckRadiusMapCollision(
    player,
    map,
    state,
    player.x,
    player.y - 1,
    groundHit !== undefined,
  );
  const vertexHit = soldatCheckMapVerticesCollision(
    player,
    map,
    player.x,
    player.y,
    SOLDAT_SPRITE_COLLISION_RADIUS,
    groundHit !== undefined || radiusHit !== undefined,
  );

  const contact = groundHit ?? vertexHit;
  player.onGround = contact !== undefined;
  player.groundNormalX = contact?.normal.x ?? 0;
  player.groundNormalY = contact?.normal.y ?? -1;
  player.groundPolyType = contact?.polygonType ?? POLY_TYPE_NORMAL;
  player.vx = soldatVelocityToWeb(state.velocity.x);
  player.vy = soldatVelocityToWeb(state.velocity.y);
}

function soldatCheckMapCollision(
  player: SimPlayer,
  map: PmsMap,
  state: SoldatCollisionState,
  x: number,
  y: number,
  area: 0 | 1,
): SoldatCollisionHit | undefined {
  const sample = soldatVector(x, y);
  const testPosition = soldatVector(
    sample.x + state.velocity.x,
    sample.y + state.velocity.y,
  );

  for (const polygon of soldatSectorPolygons(map, testPosition, true)) {
    if (!soldatNeutralPlayerCollides(polygon.type) || !soldatPointInPolygon(testPosition, polygon)) {
      continue;
    }

    applySoldatSpecialPolygonEffect(player, polygon.type);
    const data = soldatPolygonData(polygon);
    const closest = soldatClosestPerpendicularWithData(polygon, data, testPosition);
    const step = closest.normal;
    // Sprites.pas normalizes the cached map perpendicular a second time after
    // copying it to Step. Preserve that binary32 path rather than assuming the
    // cached vector remains exactly unit length.
    let perpendicular = scaleVector(soldatNormalize(step), closest.distance);
    const speed = vectorLength(state.velocity);
    if (vectorLength(perpendicular) > speed) {
      perpendicular = scaleVector(soldatNormalize(perpendicular), speed);
    }

    if (
      area === 0 ||
      (area === 1 &&
        (state.velocity.y < 0 ||
          state.velocity.x > SOLDAT_SLIDE_LIMIT ||
          state.velocity.x < -SOLDAT_SLIDE_LIMIT))
    ) {
      state.oldPosition = soldatVector(player.x, player.y);
      const correctedPosition = soldatSubtract(
        soldatVector(player.x, player.y),
        perpendicular,
      );
      player.x = correctedPosition.x;
      player.y = correctedPosition.y;

      if (polygon.type === POLY_TYPE_BOUNCY) {
        perpendicular = scaleVector(
          soldatNormalize(perpendicular),
          data.bounciness * speed,
        );
      }
      state.velocity = soldatSubtract(state.velocity, perpendicular);
    }

    if (area === 0) {
      soldatApplyFootSurfaceResponse(player, state, step, polygon.type);
    }

    return {
      polygonType: polygon.type,
      normal: soldatVector(-step.x, -step.y),
    };
  }
  return undefined;
}

function soldatApplyFootSurfaceResponse(
  player: SimPlayer,
  state: SoldatCollisionState,
  step: Vec2,
  polygonType: number,
): void {
  const stationaryAnimation =
    player.legsAnimation === "stand" ||
    player.legsAnimation === "crouch" ||
    player.legsAnimation === "prone" ||
    player.legsAnimation === "proneMove" ||
    player.legsAnimation === "getUp" ||
    player.legsAnimation === "fall";

  if (stationaryAnimation) {
    if (
      state.velocity.x < SOLDAT_SLIDE_LIMIT &&
      state.velocity.x > -SOLDAT_SLIDE_LIMIT &&
      step.y > SOLDAT_SLIDE_LIMIT
    ) {
      player.x = state.oldPosition.x;
      player.y = state.oldPosition.y;
      player.forceY = soldatSingle((player.forceY ?? 0) - SOLDAT_GRAVITY_TICK);
    }

    if (
      step.y > SOLDAT_SLIDE_LIMIT &&
      polygonType !== POLY_TYPE_ICE &&
      polygonType !== POLY_TYPE_BOUNCY
    ) {
      if (
        player.legsAnimation === "stand" ||
        player.legsAnimation === "fall" ||
        player.legsAnimation === "crouch"
      ) {
        state.velocity.x = soldatSingle(state.velocity.x * STAND_SURFACE_COEF_X);
        state.velocity.y = soldatSingle(state.velocity.y * STAND_SURFACE_COEF_Y);
        player.forceX = soldatSingle((player.forceX ?? 0) - state.velocity.x);
      } else if (player.legsAnimation === "prone") {
        if (player.legsFrame > 24) {
          if (!(player.input.down && (player.input.left || player.input.right))) {
            state.velocity.x = soldatSingle(state.velocity.x * STAND_SURFACE_COEF_X);
            state.velocity.y = soldatSingle(state.velocity.y * STAND_SURFACE_COEF_Y);
            player.forceX = soldatSingle((player.forceX ?? 0) - state.velocity.x);
          }
        } else {
          state.velocity.x = soldatSingle(state.velocity.x * SURFACE_COEF_X);
          state.velocity.y = soldatSingle(state.velocity.y * SURFACE_COEF_Y);
        }
      } else if (player.legsAnimation === "getUp") {
        state.velocity.x = soldatSingle(state.velocity.x * SURFACE_COEF_X);
        state.velocity.y = soldatSingle(state.velocity.y * SURFACE_COEF_Y);
      } else if (player.legsAnimation === "proneMove") {
        state.velocity.x = soldatSingle(state.velocity.x * STAND_SURFACE_COEF_X);
        state.velocity.y = soldatSingle(state.velocity.y * STAND_SURFACE_COEF_Y);
      }
    }
    return;
  }

  if (player.legsAnimation === "crouchRun" || player.legsAnimation === "crouchRunBack") {
    state.velocity.x = soldatSingle(state.velocity.x * CROUCH_MOVE_SURFACE_COEF_X);
    state.velocity.y = soldatSingle(state.velocity.y * CROUCH_MOVE_SURFACE_COEF_Y);
  } else {
    state.velocity.x = soldatSingle(state.velocity.x * SURFACE_COEF_X);
    state.velocity.y = soldatSingle(state.velocity.y * SURFACE_COEF_Y);
  }
}

function soldatCheckRadiusMapCollision(
  player: SimPlayer,
  map: PmsMap,
  state: SoldatCollisionState,
  x: number,
  y: number,
  hasCollided: boolean,
): SoldatCollisionHit | undefined {
  let samplePosition = soldatVector(x, y - 3);
  let detailAccuracy = Math.trunc(vectorLength(state.velocity));
  if (detailAccuracy === 0) {
    detailAccuracy = 1;
  }
  const sampleStep = scaleVector(state.velocity, 1 / detailAccuracy);

  for (let z = 0; z < detailAccuracy; z += 1) {
    samplePosition = soldatAdd(samplePosition, sampleStep);

    for (const polygon of soldatSectorPolygons(map, samplePosition, true)) {
      if (!soldatNeutralPlayerCollides(polygon.type)) {
        continue;
      }
      const data = soldatPolygonData(polygon);
      for (const normal of data.normals) {
        const edgeTestPosition = soldatVector(
          samplePosition.x - normal.x * SOLDAT_SPRITE_COLLISION_RADIUS,
          samplePosition.y - normal.y * SOLDAT_SPRITE_COLLISION_RADIUS,
        );
        if (!soldatPointInPolygonEdges(edgeTestPosition, polygon, data)) {
          continue;
        }

        if (!hasCollided) {
          applySoldatSpecialPolygonEffect(player, polygon.type);
        }
        const closest = soldatClosestPerpendicularWithData(polygon, data, samplePosition);
        const [edgeStart, edgeEnd] = soldatPolygonEdge(polygon, closest.edge);
        const distance = soldatPointLineDistance(edgeStart, edgeEnd, edgeTestPosition);
        const perpendicular = scaleVector(closest.normal, distance);

        player.x = state.oldPosition.x;
        player.y = state.oldPosition.y;
        state.velocity = soldatSubtract(
          soldatVector(player.forceX ?? 0, player.forceY ?? 0),
          perpendicular,
        );
        return {
          polygonType: polygon.type,
          normal: soldatVector(-closest.normal.x, -closest.normal.y),
        };
      }
    }
  }
  return undefined;
}

function soldatCheckMapVerticesCollision(
  player: SimPlayer,
  map: PmsMap,
  x: number,
  y: number,
  radius: number,
  hasCollided: boolean,
): SoldatCollisionHit | undefined {
  const position = soldatVector(x, y);
  for (const polygon of soldatSectorPolygons(map, position, true)) {
    if (!soldatNeutralPlayerCollides(polygon.type)) {
      continue;
    }
    for (const vertex of polygon.vertices) {
      const distance = vectorLength(
        soldatSubtract(soldatVector(vertex.x, vertex.y), position),
      );
      if (distance >= radius) {
        continue;
      }
      if (!hasCollided) {
        applySoldatSpecialPolygonEffect(player, polygon.type);
      }
      const direction = soldatNormalize(
        soldatVector(position.x - vertex.x, position.y - vertex.y),
      );
      const correctedPosition = soldatAdd(
        soldatVector(player.x, player.y),
        direction,
      );
      player.x = correctedPosition.x;
      player.y = correctedPosition.y;
      return { polygonType: polygon.type, normal: direction };
    }
  }
  return undefined;
}

/** Sprites.pas HandleSpecialPolyTypes for the two instant-death surfaces. */
function applySoldatSpecialPolygonEffect(player: SimPlayer, polygonType: number): void {
  if (
    player.health > 0 &&
    (polygonType === POLY_TYPE_DEADLY || polygonType === POLY_TYPE_BLOODY_DEADLY)
  ) {
    beginPlayerDeath(player);
  }
}

function soldatRayPointCollision(map: PmsMap, position: Vec2): boolean {
  const rayPosition = soldatVector(position.x, position.y);
  for (const polygon of soldatSectorPolygons(map, rayPosition, false)) {
    if (soldatNeutralRayCollides(polygon.type) && soldatPointInPolygon(rayPosition, polygon)) {
      return true;
    }
  }
  return false;
}

function soldatSectorPolygons(
  map: PmsMap,
  position: Vec2,
  strictMapBounds: boolean,
): PmsPolygon[] {
  if (map.sectorsDivision === 0 || map.sectors.length === 0) {
    return [];
  }
  const sectorX = soldatRound(position.x / map.sectorsDivision);
  const sectorY = soldatRound(position.y / map.sectorsDivision);
  if (
    strictMapBounds &&
    !(
      sectorX > -map.sectorsNum &&
      sectorX < map.sectorsNum &&
      sectorY > -map.sectorsNum &&
      sectorY < map.sectorsNum
    )
  ) {
    return [];
  }
  const sector = sectorAt(map, sectorX, sectorY);
  if (!sector) {
    return [];
  }
  const polygons: PmsPolygon[] = [];
  for (const polygonNumber of sector.polygons) {
    const polygon = map.polygons[polygonNumber - 1];
    if (polygon) {
      polygons.push(polygon);
    }
  }
  return polygons;
}

function soldatNeutralPlayerCollides(polygonType: number): boolean {
  // SimPlayer currently has no native team/flag/background state. This mirrors
  // a team-neutral, non-flagger player and preserves the port's pass-through
  // handling for both background polygon kinds.
  return !(
    polygonType === POLY_TYPE_ONLY_BULLETS ||
    polygonType === POLY_TYPE_DOESNT ||
    (polygonType >= 10 && polygonType <= 17) ||
    polygonType === 21 ||
    polygonType === 23 ||
    polygonType === POLY_TYPE_BACKGROUND ||
    polygonType === POLY_TYPE_BACKGROUND_TRANSITION
  );
}

function soldatNeutralRayCollides(polygonType: number): boolean {
  // RayCast defaults used by the native leg adjustment are Bullet=true and
  // Player=false, so only-bullets participates while only-player does not.
  return !(
    polygonType === 2 ||
    polygonType === POLY_TYPE_DOESNT ||
    (polygonType >= 10 && polygonType <= 17) ||
    (polygonType >= 21 && polygonType <= 25)
  );
}

function soldatPolygonData(polygon: PmsPolygon): SoldatPolygonData {
  const cached = soldatPolygonDataCache.get(polygon);
  if (cached) {
    return cached;
  }
  const data: SoldatPolygonData = {
    normals: [
      soldatNormalize(polygon.normals[0]),
      soldatNormalize(polygon.normals[1]),
      soldatNormalize(polygon.normals[2]),
    ],
    bounciness: vectorLength(
      soldatVector(polygon.normals[2].x, polygon.normals[2].y),
    ),
  };
  soldatPolygonDataCache.set(polygon, data);
  return data;
}

function soldatPointInPolygon(point: Vec2, polygon: PmsPolygon): boolean {
  const nativePoint = soldatVector(point.x, point.y);
  const [rawA, rawB, rawC] = polygon.vertices;
  const a = soldatVector(rawA.x, rawA.y);
  const b = soldatVector(rawB.x, rawB.y);
  const c = soldatVector(rawC.x, rawC.y);
  // PointInPoly's ap_x/ap_y locals are declared Single. The determinant
  // expressions are comparisons rather than stored particle state, so only
  // those source assignment boundaries are rounded here.
  const apX = soldatSingle(nativePoint.x - a.x);
  const apY = soldatSingle(nativePoint.y - a.y);
  const pAB = (b.x - a.x) * apY - (b.y - a.y) * apX > 0;
  const pAC = (c.x - a.x) * apY - (c.y - a.y) * apX > 0;
  if (pAC === pAB) {
    return false;
  }
  return (
    (c.x - b.x) * (nativePoint.y - b.y) -
      (c.y - b.y) * (nativePoint.x - b.x) >
      0
  ) === pAB;
}

function soldatPointInPolygonEdges(
  point: Vec2,
  polygon: PmsPolygon,
  data: SoldatPolygonData,
): boolean {
  const nativePoint = soldatVector(point.x, point.y);
  for (let edge = 0; edge < 3; edge += 1) {
    const vertex = polygon.vertices[edge];
    const normal = data.normals[edge];
    const offset = soldatVector(nativePoint.x - vertex.x, nativePoint.y - vertex.y);
    const dot = soldatSingle(normal.x * offset.x + normal.y * offset.y);
    if (dot < 0) {
      return false;
    }
  }
  return true;
}

/** Exact PolyMap.pas infinite-edge closest-perpendicular query. */
export function soldatClosestPerpendicular(
  polygon: PmsPolygon,
  position: Vec2,
): { normal: Vec2; distance: number; edge: 0 | 1 | 2 } {
  return soldatClosestPerpendicularWithData(
    polygon,
    soldatPolygonData(polygon),
    soldatVector(position.x, position.y),
  );
}

function soldatClosestPerpendicularWithData(
  polygon: PmsPolygon,
  data: SoldatPolygonData,
  position: Vec2,
): { normal: Vec2; distance: number; edge: 0 | 1 | 2 } {
  const distance1 = soldatPointLineDistance(
    polygon.vertices[0],
    polygon.vertices[1],
    position,
  );
  const distance2 = soldatPointLineDistance(
    polygon.vertices[1],
    polygon.vertices[2],
    position,
  );
  const distance3 = soldatPointLineDistance(
    polygon.vertices[2],
    polygon.vertices[0],
    position,
  );

  let edge: 0 | 1 | 2 = 0;
  let distance = distance1;
  if (distance2 < distance1) {
    edge = 1;
    distance = distance2;
  }
  if (distance3 < distance2 && distance3 < distance1) {
    edge = 2;
    distance = distance3;
  }
  return { normal: data.normals[edge], distance, edge };
}

function soldatPolygonEdge(
  polygon: PmsPolygon,
  edge: 0 | 1 | 2,
): [PmsPolygon["vertices"][number], PmsPolygon["vertices"][number]] {
  return [polygon.vertices[edge], polygon.vertices[(edge + 1) % 3]];
}

function soldatPointLineDistance(start: Vec2, end: Vec2, point: Vec2): number {
  const nativeStart = soldatVector(start.x, start.y);
  const nativeEnd = soldatVector(end.x, end.y);
  const nativePoint = soldatVector(point.x, point.y);
  const dx = nativeEnd.x - nativeStart.x;
  const dy = nativeEnd.y - nativeStart.y;
  // Calc.pas declares U, X, Y and the function result as Single.
  const u = soldatSingle(
    ((nativePoint.x - nativeStart.x) * dx +
      (nativePoint.y - nativeStart.y) * dy) /
      (dx * dx + dy * dy),
  );
  const projectedX = soldatSingle(nativeStart.x + u * dx);
  const projectedY = soldatSingle(nativeStart.y + u * dy);
  return soldatSingle(
    Math.sqrt(
      (projectedX - nativePoint.x) * (projectedX - nativePoint.x) +
        (projectedY - nativePoint.y) * (projectedY - nativePoint.y),
    ),
  );
}

function soldatNormalize(vector: Vec2): Vec2 {
  const nativeVector = soldatVector(vector.x, vector.y);
  const length = vectorLength(nativeVector);
  if (length < 0.001) {
    return { x: 0, y: 0 };
  }
  return soldatVector(nativeVector.x / length, nativeVector.y / length);
}

function vectorLength(vector: Vec2): number {
  const nativeVector = soldatVector(vector.x, vector.y);
  return soldatSingle(
    Math.sqrt(
      nativeVector.x * nativeVector.x + nativeVector.y * nativeVector.y,
    ),
  );
}

function scaleVector(vector: Vec2, scale: number): Vec2 {
  const nativeVector = soldatVector(vector.x, vector.y);
  const nativeScale = soldatSingle(scale);
  return soldatVector(
    nativeVector.x * nativeScale,
    nativeVector.y * nativeScale,
  );
}

function soldatVector(x: number, y: number): Vec2 {
  return { x: soldatSingle(x), y: soldatSingle(y) };
}

function soldatAdd(left: Vec2, right: Vec2): Vec2 {
  return soldatVector(left.x + right.x, left.y + right.y);
}

function soldatSubtract(left: Vec2, right: Vec2): Vec2 {
  return soldatVector(left.x - right.x, left.y - right.y);
}

function soldatSingle(value: number): number {
  return Math.fround(value);
}

function webVelocityToSoldat(value: number): number {
  return soldatSingle(value / SOLDAT_VELOCITY_SCALE);
}

function soldatVelocityToWeb(value: number): number {
  // Do not fround after scaling: the native value is the binary32 tick
  // velocity. Pixels/second is only the web API's unit conversion.
  return soldatSingle(value) * SOLDAT_VELOCITY_SCALE;
}

export function soldatRound(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) {
    return lower;
  }
  if (fraction > 0.5) {
    return lower + 1;
  }
  return lower % 2 === 0 ? lower : lower + 1;
}

/** Native Control.MouseAimX/Y are signed 16-bit integers. */
export function soldatSmallInt(value: number): number {
  return clamp(soldatRound(value), -32_768, 32_767);
}

function circleTriangleCorrection(
  center: Vec2,
  radius: number,
  polygon: PmsPolygon,
): Vec2 | undefined {
  const vertices = polygon.vertices;
  const inside = pointInTriangle(center, polygon);
  let closest: Vec2 = vertices[0];
  let closestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < 3; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % 3];
    const point = closestPointOnSegment(center, a, b);
    const distance = squaredDistance(center, point);
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = point;
    }
  }

  const distance = Math.sqrt(closestDistance);
  if (inside) {
    const dx = closest.x - center.x;
    const dy = closest.y - center.y;
    const length = Math.hypot(dx, dy) || 1;
    return {
      x: (dx / length) * (distance + radius + 0.02),
      y: (dy / length) * (distance + radius + 0.02),
    };
  }

  if (distance >= radius || distance === 0) {
    return undefined;
  }

  return {
    x: ((center.x - closest.x) / distance) * (radius - distance + 0.02),
    y: ((center.y - closest.y) / distance) * (radius - distance + 0.02),
  };
}

function pointNearBounds(x: number, y: number, polygon: PmsPolygon, padding: number): boolean {
  return (
    x >= polygon.bounds.minX - padding &&
    x <= polygon.bounds.maxX + padding &&
    y >= polygon.bounds.minY - padding &&
    y <= polygon.bounds.maxY + padding
  );
}

function segmentNearBounds(
  start: Vec2,
  end: Vec2,
  polygon: PmsPolygon,
  padding: number,
): boolean {
  return (
    Math.max(start.x, end.x) >= polygon.bounds.minX - padding &&
    Math.min(start.x, end.x) <= polygon.bounds.maxX + padding &&
    Math.max(start.y, end.y) >= polygon.bounds.minY - padding &&
    Math.min(start.y, end.y) <= polygon.bounds.maxY + padding
  );
}

function segmentTriangleIntersectionFraction(
  start: Vec2,
  end: Vec2,
  polygon: PmsPolygon,
): number | undefined {
  if (pointInTriangle(start, polygon)) return 0;
  let firstHit = Number.POSITIVE_INFINITY;
  for (let edge = 0; edge < 3; edge += 1) {
    const hit = segmentIntersectionFraction(
      start,
      end,
      polygon.vertices[edge],
      polygon.vertices[(edge + 1) % 3],
    );
    if (hit !== undefined) firstHit = Math.min(firstHit, hit);
  }
  if (Number.isFinite(firstHit)) return firstHit;
  return pointInTriangle(end, polygon) ? 1 : undefined;
}

function segmentIntersectionFraction(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number | undefined {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  if (Math.abs(denominator) < 1e-9) {
    if (Math.abs(qpx * ry - qpy * rx) >= 1e-9) return undefined;
    const lengthSquared = rx * rx + ry * ry;
    if (lengthSquared < 1e-12) return undefined;
    const first = (qpx * rx + qpy * ry) / lengthSquared;
    const second = first + (sx * rx + sy * ry) / lengthSquared;
    const overlapStart = Math.max(0, Math.min(first, second));
    const overlapEnd = Math.min(1, Math.max(first, second));
    return overlapStart <= overlapEnd + 1e-9 ? overlapStart : undefined;
  }
  const t = (qpx * sy - qpy * sx) / denominator;
  const u = (qpx * ry - qpy * rx) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
}

function playerHitCenter(player: SimPlayer): Vec2 {
  return { x: player.x, y: player.y + PLAYER_HIT_CENTER_Y };
}

function pointInTriangle(point: Vec2, polygon: PmsPolygon): boolean {
  const [a, b, c] = polygon.vertices;
  const d1 = sign(point, a, b);
  const d2 = sign(point, b, c);
  const d3 = sign(point, c, a);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function sign(p1: Vec2, p2: Vec2, p3: Vec2): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

function closestPointOnSegment(point: Vec2, a: Vec2, b: Vec2): Vec2 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSquared = abx * abx + aby * aby;
  if (lengthSquared === 0) {
    return { x: a.x, y: a.y };
  }
  const t = clamp(((point.x - a.x) * abx + (point.y - a.y) * aby) / lengthSquared, 0, 1);
  return { x: a.x + abx * t, y: a.y + aby * t };
}

function distancePointToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  return Math.sqrt(squaredDistance(point, closestPointOnSegment(point, a, b)));
}

function squaredDistance(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
