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
  usesPunchAttack,
  type WeaponDefinition,
} from "./weapons";
import type { TeamId } from "./gameModes";
import {
  evaluateNativeExplosion,
  type NativeExplosionKind,
} from "./explosionDamage";
import { nativeFragGrenadeThrow } from "./grenadeThrow";

export type InputState = {
  seq: number;
  /** Last client-predicted shot; monotonically increasing and echoed by the server. */
  fireId: number;
  /** Last completed Drop Weapon action; cumulative so datagram loss cannot erase it. */
  throwId: number;
  /** Native knife charge in 60 Hz ticks (0..30, corresponding to frames 1..16 at speed 2). */
  throwChargeTicks: number;
  /**
   * Native ClientBulletSnapshot state captured at knife release. Velocity is
   * in BulletParts pixels/tick. These four fields are present together and
   * retained with throwId until the server acknowledges that input sample.
   */
  throwLaunchX?: number;
  throwLaunchY?: number;
  throwVelocityX?: number;
  throwVelocityY?: number;
  throwWeapon: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  prone: boolean;
  jet: boolean;
  fire: boolean;
  /** Native Control.ThrowNade; the stock client binds this to E. */
  grenade: boolean;
  /** Native Control.Reload; the stock client binds this to R. */
  reload: boolean;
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
  | "throw"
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
  /** User-selected primary retained across deaths and temporary special modes. */
  preferredPrimaryWeaponIndex?: number;
  ammoByWeapon: Record<number, number>;
  reloadTimer: number;
  reloadDuration: number;
  reloadWeaponIndex: number | undefined;
  reloadAmmo: number;
  /** SPAS uses its source per-shell reload loop instead of ReloadTime. */
  reloadShellByShell?: boolean;
  /** Native GrenadeCanThrow latch; holding E can release only once. */
  grenadeCanThrow?: boolean;
  /** A successful release may finish visually without spawning a second grenade. */
  grenadeThrowCompleted?: boolean;
  /** Throw animation release captured during this native simulation tick. */
  grenadeThrowTick?: number;
  grenadeThrowFrame?: number;
  /** Client-side Control.pas history for mutually-exclusive action keys. */
  wasThrowingGrenade?: boolean;
  wasThrowingWeapon?: boolean;
  wasReloadingWeapon?: boolean;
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
  /** Frames sampled for the native skeleton before DoAnimation advances them. */
  poseLegsFrame: number;
  poseBodyFrame: number;
  /** Difference between that sampled skeleton origin and the collision-resolved particle. */
  poseOffsetX: number;
  poseOffsetY: number;
  /** Native ThrowWeapon uses speed 2 for the knife and speed 1 for gun drops. */
  bodyAnimationSpeed?: number;
  /** Source-native force accumulated by Control for the next 60 Hz Euler tick. */
  forceX?: number;
  forceY?: number;
  /** Fractional wall-clock time not yet consumed by a whole Soldat tick. */
  simulationAccumulator?: number;
  /** Per-player stand-in for Soldat's global MainTickCounter. */
  simulationTick?: number;
  /** Prevents multiple collision probes healing more than once on one source tick. */
  lastRegenerationTick?: number;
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
  /** Control.pas created a Punch/Knife bullet during this native tick. */
  meleeStrikeTick?: number;
  /** Source Skeleton.Pos[16] strike origin captured before the skeleton rebuild. */
  meleeStrikeX?: number;
  meleeStrikeY?: number;
  meleeStrikeDirection?: -1 | 1;
  input: InputState;
};

export type StepPlayerOptions = {
  /** Native server skips ControlSprite after 90 ticks without client input. */
  controlsEnabled?: boolean;
  /** Canonical POA frames used to retain native Skeleton.Pos[15] across ticks. */
  gostekAnimations?: GostekAnimationLibrary;
  /** The equipped native weapon is NOWEAPON/Punch or Combat Knife. */
  usesPunchAnimation?: boolean;
  /** The caller already ran Control.pas' conflicting-action arbitration. */
  actionInputsResolved?: boolean;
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
  /** Velocity entering the current collision pass, before BulletParts damping. */
  collisionVX?: number;
  collisionVY?: number;
  /** Native integer TimeOut; ttl is retained as a seconds-facing view. */
  timeoutTicks?: number;
  ttl: number;
  gravityScale: number;
  radius: number;
  damage: number;
  /** Native TGun.HitMultiply, evaluated against the current bullet speed. */
  hitMultiply?: number;
  collisionHitMultiply?: number;
  initialX?: number;
  initialY?: number;
  damageDegradeCount?: number;
  modifierHead?: number;
  modifierChest?: number;
  modifierLegs?: number;
  /** Internal THROWNKNIFE HitMultiply * 0.01 for impact-speed damage. */
  damagePerSpeedTick?: number;
  knifeLaunchX?: number;
  knifeLaunchY?: number;
  knifeDamageDegradeCount?: number;
  explosionRadius: number;
  /** ExplosionHit profile selected from the native bullet style. */
  explosionKind?: NativeExplosionKind;
  /**
   * BulletParts.Pos at the instant native Hit() runs. This intentionally can
   * differ from the collision point retained in x/y (Bullets.pas:1250-1325,
   * 1681-1687, 1738-1747, 1792-1804, 2096-2110, and 610-635).
   */
  explosionX?: number;
  explosionY?: number;
  weaponIndex: number;
  weaponName: string;
  bulletStyle: number;
  color: string;
  /** Native melee collision begins at current Skeleton.Pos[15] + hands aim * 4. */
  meleeSweepStartX?: number;
  meleeSweepStartY?: number;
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
  /** Native RifleSkeleton18 point 1 history (Combat Knife things only). */
  oldX?: number;
  oldY?: number;
  /** Native RifleSkeleton18 point 2 state (Combat Knife things only). */
  point2X?: number;
  point2Y?: number;
  point2OldX?: number;
  point2OldY?: number;
  staticType?: boolean;
  /** Native texture variant selected from the owner's facing at creation. */
  flipped?: boolean;
  /** CreateThing retains its owner for team-polygon collision. */
  ownerTeam?: TeamId;
};

export const THROWN_KNIFE_IDENTITY_BIT = 0x8000_0000;

export type ProjectileHit = {
  playerId: string;
  damaged: boolean;
  killed: boolean;
  x: number;
  y: number;
  bodyPart?: number;
};

export type ExplosionHit = ProjectileHit & {
  distance: number;
  damage: number;
  pushX: number;
  pushY: number;
};

export type ThrownKnifeLaunchState = {
  x: number;
  y: number;
  /** Native BulletParts velocity in pixels per 60 Hz tick. */
  velocityX: number;
  velocityY: number;
};

export type ThrownKnifeTermination =
  | "none"
  | "map"
  | "collider"
  | "player"
  | "timeout"
  | "bounds"
  | "sectorExit";

export type ThrownKnifeTickOutcome = {
  alive: boolean;
  termination: ThrownKnifeTermination;
  hit?: ProjectileHit;
  pickupPosition?: Vec2;
  /** Pre-Euler native tick velocity used by damage, push, and effects. */
  impactVelocityTick: Vec2;
};

export type ThrownKnifeTickOptions = {
  ownerTeam?: TeamId;
  canDamage?: (player: SimPlayer) => boolean;
  weaponPush?: number;
};

export const SIM_GRAVITY = 1150;
const SOLDAT_GRAVITY_TICK = Math.fround(0.06);
/** Anims.pas assigns the Single GRAV first, then GRAV * 2.25 to Single. */
export const SOLDAT_BULLET_GRAVITY_TICK = Math.fround(
  SOLDAT_GRAVITY_TICK * 2.25,
);
const SOLDAT_GRAVITY_ACCELERATION = SOLDAT_GRAVITY_TICK * 60 * 60;
const SOLDAT_BULLET_GRAVITY_ACCELERATION =
  SOLDAT_BULLET_GRAVITY_TICK * 60 * 60;
/** Constants.pas DEFAULT_HEALTH, assigned to STARTHEALTH by the server. */
export const SOLDAT_DEFAULT_HEALTH = 150;

const GRAVITY = SIM_GRAVITY;
const SOLDAT_TICK_SECONDS = 1 / 60;
const SOLDAT_VELOCITY_SCALE = 60;
// SpriteParts stores these values as Pascal Single fields. Keep the public web
// velocity in pixels/second, but round native particle values at their actual
// binary32 assignment boundaries.
const SOLDAT_EULER_DAMPING = Math.fround(0.99);
const SOLDAT_BULLET_EULER_DAMPING = Math.fround(0.99);
const SOLDAT_BULLET_TIMEOUT_TICKS = 7 * 60;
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
const SOLDAT_SPAS_SHELL_RELOAD_TICKS = 26;
const GRENADE_SURFACE_COEF = 0.88;
const POLY_TYPE_NORMAL = 0;
const POLY_TYPE_ONLY_BULLETS = 1;
const POLY_TYPE_ONLY_PLAYER = 2;
const POLY_TYPE_DOESNT = 3;
const POLY_TYPE_ICE = 4;
const POLY_TYPE_DEADLY = 5;
const POLY_TYPE_BLOODY_DEADLY = 6;
const POLY_TYPE_REGENERATES = 8;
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
  throw: { frames: 40, speed: 1, loop: false },
  throwWeapon: { frames: 26, speed: 1, loop: false },
};

export type SoldatAnimationPhase = {
  animation: SoldatAnimationName;
  frame: number;
};

/**
 * Selects the whole POA frame visible between two sampled native poses.
 * Soldat does not blend skeleton points between animation frames. A looping
 * track may cross its last frame between snapshots, while an animation change
 * is an instantaneous phase boundary and therefore selects the nearer sample.
 */
export function interpolateSoldatAnimationPhase(
  before: SoldatAnimationPhase,
  after: SoldatAnimationPhase,
  amount: number,
): SoldatAnimationPhase {
  const fraction = clamp(amount, 0, 1);
  const beforeDef = SOLDAT_ANIMATION_DEFS[before.animation];
  const beforeFrame = clamp(Math.trunc(before.frame), 1, beforeDef.frames);

  if (before.animation !== after.animation) {
    const selected = fraction < 0.5 ? before : after;
    const selectedDef = SOLDAT_ANIMATION_DEFS[selected.animation];
    return {
      animation: selected.animation,
      frame: clamp(Math.trunc(selected.frame), 1, selectedDef.frames),
    };
  }

  const afterFrame = clamp(Math.trunc(after.frame), 1, beforeDef.frames);
  if (beforeDef.loop) {
    const forwardFrames =
      afterFrame >= beforeFrame
        ? afterFrame - beforeFrame
        : beforeDef.frames - beforeFrame + afterFrame;
    const advancedFrames = Math.floor(forwardFrames * fraction);
    return {
      animation: before.animation,
      frame: ((beforeFrame - 1 + advancedFrames) % beforeDef.frames) + 1,
    };
  }

  const frameDelta = afterFrame - beforeFrame;
  const advancedFrames =
    frameDelta >= 0
      ? Math.floor(frameDelta * fraction)
      : Math.ceil(frameDelta * fraction);
  return {
    animation: before.animation,
    frame: beforeFrame + advancedFrames,
  };
}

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
    grenade: false,
    reload: false,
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
    grenadeCanThrow: true,
    grenadeThrowCompleted: false,
    wasThrowingGrenade: false,
    wasThrowingWeapon: false,
    wasReloadingWeapon: false,
    kills: 0,
    deaths: 0,
    respawnCounter: 0,
    legsAnimation: "stand",
    legsFrame: 1,
    legsFrameTick: 0,
    bodyAnimation: "stand",
    bodyFrame: 1,
    bodyFrameTick: 0,
    poseLegsFrame: 1,
    poseBodyFrame: 1,
    poseOffsetX: 0,
    poseOffsetY: 0,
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
  player.reloadShellByShell = false;
  player.grenadeCanThrow = true;
  player.grenadeThrowCompleted = false;
  player.grenadeThrowTick = undefined;
  player.grenadeThrowFrame = undefined;
  player.wasThrowingGrenade = false;
  player.wasThrowingWeapon = false;
  player.wasReloadingWeapon = false;
  player.respawnCounter = 0;
  player.legsAnimation = "stand";
  player.legsFrame = 1;
  player.legsFrameTick = 0;
  player.bodyAnimation = "stand";
  player.bodyFrame = 1;
  player.bodyFrameTick = 0;
  player.poseLegsFrame = 1;
  player.poseBodyFrame = 1;
  player.poseOffsetX = 0;
  player.poseOffsetY = 0;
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
        options.actionInputsResolved === true,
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
  player.poseLegsFrame ??= player.legsFrame;
  player.poseBodyFrame ??= player.bodyFrame;
  player.poseOffsetX ??= 0;
  player.poseOffsetY ??= 0;
}

function stepPlayerSoldatTick(
  player: SimPlayer,
  map: PmsMap,
  controlsEnabled: boolean,
  gostekAnimations: GostekAnimationLibrary | undefined,
  usesPunchAnimation: boolean,
  actionInputsResolved: boolean,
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
    applySoldatControls(
      player,
      controlDirection,
      usesPunchAnimation,
      actionInputsResolved,
    );
  }
  if (!controlsEnabled) {
    finishGrenadeThrowIfComplete(player);
  }
  player.direction = player.input.aimX >= player.x ? 1 : -1;
  // Sprites.pas rebuilds the skeleton from the Control-selected frame and the
  // current particle origin before DoAnimation and map collision. Keep that
  // exact visible phase separate from the post-tick simulation counters.
  player.poseLegsFrame = player.legsFrame;
  player.poseBodyFrame = player.bodyFrame;
  const poseOriginX = player.x;
  const poseOriginY = player.y;
  refreshRetainedPoint15(player, gostekAnimations);
  advanceSoldatAnimations(player);

  resolveSoldatPlayerMapCollision(player, map, oldPosition);
  player.poseOffsetX = soldatSingle(poseOriginX - player.x);
  player.poseOffsetY = soldatSingle(poseOriginY - player.y);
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
  const nextReloadTimer = player.reloadTimer - SOLDAT_TICK_SECONDS;
  player.reloadTimer = nextReloadTimer <= SOLDAT_TICK_SECONDS * 1e-9
    ? 0
    : nextReloadTimer;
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
  actionInputsResolved: boolean,
): void {
  const networkInput = player.input;
  const actionInput = actionInputsResolved
    ? networkInput
    : resolveConflictingActionInput(player, networkInput);
  const resolved = resolveConflictingDirections(player, actionInput);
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
    // Control.pas:749-766 creates exactly one melee bullet on Punch frame 11.
    // It then increments CurrFrame immediately so the same animation cannot
    // produce another hit on the following Control invocation.
    if (usesPunchAnimation && player.bodyAnimation === "punch" && player.bodyFrame === 11) {
      const point16X = player.firePoint16X ?? player.retainedPoint16X ?? player.x;
      const point16Y = player.firePoint16Y ?? player.retainedPoint16Y ?? player.y;
      player.meleeStrikeTick = player.simulationTick;
      player.meleeStrikeX = soldatSingle(point16X + 2 * direction);
      player.meleeStrikeY = soldatSingle(point16Y + 3);
      player.meleeStrikeDirection = direction;
      player.bodyFrame = 12;
      player.bodyFrameTick = 0;
    }
    applyGrenadeThrowControl(player);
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
    } else if (input.jet && hasPendingJumpThrust(player)) {
      // A jump-to-jet handoff completes the launch even if Jump was released.
      if (player.legsAnimation === "jump") {
        applyVerticalJumpControl(player);
      } else {
        applySideJumpControl(player, direction, input.left ? -1 : input.right ? 1 : player.vx < 0 ? -1 : direction);
      }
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
    finishGrenadeThrowIfComplete(player);
  } finally {
    // A network packet describes raw held keys. Native conflict handling
    // mutates only the current ControlSprite invocation, not the packet that is
    // reused if a datagram is lost.
    player.input = networkInput;
  }
}

/** Sprites.pas TSprite.ThrowGrenade animation/latch and release-frame gate. */
function applyGrenadeThrowControl(player: SimPlayer): void {
  const input = player.input;
  if (!input.grenade && player.bodyAnimation !== "throw") {
    player.grenadeCanThrow = true;
  }
  const canThrow = player.grenadeCanThrow ?? true;
  if (
    canThrow &&
    input.grenade &&
    !isRollingAnimation(player.bodyAnimation)
  ) {
    if (player.bodyAnimation !== "throw") {
      player.grenadeThrowCompleted = false;
    }
    setAnimation(player, "body", "throw", 1);
  }
  if (
    player.bodyAnimation !== "throw" ||
    player.grenadeThrowCompleted === true
  ) return;
  if (input.grenade && player.bodyFrame !== 36) return;

  if (canThrow && player.bodyFrame > 14 && player.bodyFrame < 37) {
    player.grenadeThrowTick = player.simulationTick;
    player.grenadeThrowFrame = player.bodyFrame;
  }
  // A held key auto-releases at frame 36 and stays latched until E is lifted.
  // An early key-up keeps Throw running: native retries the release gate on
  // every valid frame, which makes a quick tap throw at the minimum frame 15.
  if (input.grenade && player.bodyFrame === 36) {
    player.grenadeCanThrow = false;
  }
}

/** Marks a native Throw release as consumed while its remaining pose plays. */
export function completeGrenadeThrow(player: SimPlayer): void {
  player.grenadeThrowCompleted = true;
  if (player.input.grenade) {
    player.grenadeCanThrow = false;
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

function finishGrenadeThrowIfComplete(player: SimPlayer): void {
  if (
    player.bodyAnimation !== "throw" ||
    player.bodyFrame !== SOLDAT_ANIMATION_DEFS.throw.frames
  ) return;
  player.bodyAnimation = "stand";
  player.bodyFrame = 1;
  player.bodyFrameTick = 0;
  player.bodyAnimationSpeed = undefined;
  player.grenadeThrowCompleted = false;
}

/**
 * Control.pas' local-input priority for ThrowNade, ThrowWeapon, and Reload.
 * ChangeWeapon is omitted because this port selects owned slots directly.
 */
export function resolveConflictingActionInput<T extends InputState>(
  history: Pick<
    SimPlayer,
    "wasThrowingGrenade" | "wasThrowingWeapon" | "wasReloadingWeapon"
  >,
  input: T,
): T {
  const conflictCount = (): number =>
    Number(input.grenade) + Number(input.throwWeapon) + Number(input.reload);
  if (conflictCount() <= 1) {
    history.wasThrowingGrenade = input.grenade;
    history.wasThrowingWeapon = input.throwWeapon;
    history.wasReloadingWeapon = input.reload;
    return input;
  }

  const resolved = { ...input };
  if (history.wasThrowingGrenade) {
    resolved.grenade = false;
  } else if (history.wasThrowingWeapon) {
    resolved.throwWeapon = false;
  } else if (history.wasReloadingWeapon) {
    resolved.reload = false;
  }

  const stillConflicting = (): boolean =>
    Number(resolved.grenade) +
      Number(resolved.throwWeapon) +
      Number(resolved.reload) >
    1;
  while (stillConflicting()) {
    if (resolved.reload) {
      resolved.reload = false;
    } else if (resolved.throwWeapon) {
      resolved.throwWeapon = false;
    } else {
      resolved.grenade = false;
    }
  }
  return resolved;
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

function hasPendingJumpThrust(player: SimPlayer): boolean {
  return (player.legsAnimation === "jump" && player.legsFrame < 12) ||
    (player.legsAnimation === "jumpSide" && player.legsFrame < 11);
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
    !hasPendingJumpThrust(player) &&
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
    player.forceY = soldatSingle((player.forceY ?? 0) - SOLDAT_JUMP_DIR_SPEED / 1.2);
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
    // Keep Soldat's six identical JUMPSPEED impulses and all underlying Euler
    // physics, but begin them three animation frames earlier. The stock 9..14
    // window adds 133 ms of crouch latency before any upward response.
    if (player.legsFrame > 5 && player.legsFrame < 12) {
      player.forceY = soldatSingle((player.forceY ?? 0) - SOLDAT_JUMP_SPEED);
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
  if (player.bodyAnimation === "throw") {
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
  player.reloadShellByShell = false;
  ensureAmmo(player, weapons[weaponIndex]);
  return true;
}

/** Control.pas gates ThrowWeapon against roll states and early Change frames. */
export function canBeginWeaponThrow(
  player: { health: number; bodyAnimation: string; bodyFrame: number },
  weaponName: string,
): boolean {
  const animation = player.bodyAnimation;
  return player.health > 0 &&
    animation !== "roll" &&
    animation !== "rollBack" &&
    (animation !== "change" || player.bodyFrame > 25) &&
    weaponName !== "Punch" &&
    weaponName !== "Rambo Bow" &&
    weaponName !== "Flamed Arrows";
}

export function startReload(player: SimPlayer, weapon: WeaponDefinition): void {
  player.reloadShellByShell = weapon.name === "Spas-12";
  player.reloadDuration = player.reloadShellByShell
    ? Math.max(0, player.fireCooldown) + SOLDAT_SPAS_SHELL_RELOAD_TICKS / 60
    : reloadSeconds(weapon);
  player.reloadTimer = player.reloadDuration;
  player.reloadWeaponIndex = weapon.index;
  player.reloadAmmo = weapon.ammo;
}

/**
 * Control.pas' manual-reload branch. Ordinary weapons discard the remaining
 * clip as soon as reload is committed; SPAS retains its shells because the
 * native shotgun reload can be interrupted between shell insertions.
 */
export function beginManualReload(
  player: SimPlayer,
  weapon: WeaponDefinition,
): boolean {
  const ammo = ensureAmmo(player, weapon);
  const animationBlocksReload =
    weapon.name !== "Chainsaw" &&
    (player.bodyAnimation === "roll" ||
      player.bodyAnimation === "rollBack" ||
      player.bodyAnimation === "throwWeapon");
  if (
    player.health <= 0 ||
    player.reloadTimer > 0 ||
    weapon.reloadTimeTicks <= 3 ||
    ammo >= weapon.ammo ||
    animationBlocksReload
  ) {
    return false;
  }
  if (weapon.name !== "Spas-12") {
    player.ammoByWeapon[weapon.index] = 0;
  }
  startReload(player, weapon);
  return true;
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
  knifeOptions: Pick<ThrownKnifeTickOptions, "ownerTeam"> = {},
): boolean {
  const nativeTick =
    Math.abs(dt - SOLDAT_TICK_SECONDS) < SOLDAT_TICK_SECONDS * 1e-9;
  if (
    projectile.bulletStyle === 13 &&
    nativeTick
  ) {
    return stepThrownKnifeTick(projectile, map, [], {}, knifeOptions).alive;
  }
  const tickStart = soldatVector(projectile.x, projectile.y);
  const oldPosition = soldatVector(projectile.previousX, projectile.previousY);
  const timeoutTicksBefore = Math.max(0, Math.round(projectile.ttl * 60));
  projectile.explosionX = undefined;
  projectile.explosionY = undefined;
  projectile.ttl -= dt;
  projectile.previousX = projectile.x;
  projectile.previousY = projectile.y;
  projectile.collisionVX = projectile.vx;
  projectile.collisionVY = projectile.vy;
  projectile.collisionHitMultiply = projectile.hitMultiply;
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
    nativeTick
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
  } else if (nativeTick) {
    const velocityTick = soldatVector(
      webVelocityToSoldat(projectile.collisionVX),
      webVelocityToSoldat(projectile.collisionVY),
    );
    const barrier = projectile.explosionKind
      ? traceNativeExplosiveBarrier(
        projectile,
        map,
        tickStart,
        oldPosition,
        velocityTick,
        timeoutTicksBefore,
        knifeOptions.ownerTeam ?? 0,
      )
      : undefined;
    if (barrier) {
      // CheckMapCollision/CheckColliderCollision run before BulletParts Euler.
      // Retain the trace contact for the later sprite ordering pass, while the
      // explicit origin preserves the different Pos used by native Hit().
      projectile.x = barrier.contact.x;
      projectile.y = barrier.contact.y;
      setProjectileExplosionPosition(projectile, barrier.explosion);
      return false;
    }

    // All native bullets share BulletParts' gravity and 0.99 Euler damping.
    // Collision uses the retained pre-Euler velocity above; movement stores
    // the damped value for the following tick's damage calculation.
    let vxTick = soldatSingle(webVelocityToSoldat(projectile.vx));
    let vyTick = soldatSingle(webVelocityToSoldat(projectile.vy));
    vyTick = soldatSingle(
      vyTick + soldatSingle(SOLDAT_BULLET_GRAVITY_TICK * projectile.gravityScale),
    );
    projectile.x = soldatSingle(projectile.x + vxTick);
    projectile.y = soldatSingle(projectile.y + vyTick);
    vxTick = soldatSingle(vxTick * SOLDAT_BULLET_EULER_DAMPING);
    vyTick = soldatSingle(vyTick * SOLDAT_BULLET_EULER_DAMPING);
    projectile.vx = soldatVelocityToWeb(vxTick);
    projectile.vy = soldatVelocityToWeb(vyTick);
  } else {
    projectile.vy += GRAVITY * projectile.gravityScale * dt;
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;
  }

  degradeProjectileDamageByDistance(projectile);

  if (projectile.ttl <= 0) {
    if (projectile.explosionKind) {
      // Bullets.pas:610-635 decrements TimeOut and calls Hit before the server's
      // BulletParts.DoEulerTimeStep. The advanced x/y still represents the
      // sprite collision ray for this final tick; only the blast stays at Pos.
      setProjectileExplosionPosition(projectile, tickStart);
    }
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
      if (projectile.explosionKind) {
        setLegacyMapExplosionPosition(projectile);
      }
      return false;
    }
  }

  return true;
}

type NativeExplosiveBarrier = {
  contact: Vec2;
  explosion: Vec2;
  orderDistance: number;
};

/**
 * The native bullet collision pass traces one full pre-Euler velocity from the
 * current BulletParts.Pos. Map contacts are sampled in <=2.5px increments,
 * while colliders use Calc.pas LineCircleCollision (Bullets.pas:1093-1107 and
 * 2020-2043). A collider at the same or shorter distance supersedes the map.
 */
function traceNativeExplosiveBarrier(
  projectile: SimProjectile,
  map: PmsMap,
  position: Vec2,
  oldPosition: Vec2,
  velocityTick: Vec2,
  timeoutTicksBefore: number,
  ownerTeam: TeamId,
): NativeExplosiveBarrier | undefined {
  let mapBarrier: NativeExplosiveBarrier | undefined;

  // FRAGNADE bounces from polygons. M79/FLAMEARROW/LAW use Pos - Velocity
  // while invoking Hit; CLUSTER invokes Hit at the unmodified tick start.
  if (projectile.bulletStyle !== 2) {
    const detectionSteps = Math.max(
      1,
      Math.trunc(Math.max(Math.abs(velocityTick.x), Math.abs(velocityTick.y)) / 2.5),
    );
    const step = soldatVector(
      velocityTick.x / detectionSteps,
      velocityTick.y / detectionSteps,
    );
    mapSearch:
    for (let index = 0; index < detectionSteps; index += 1) {
      const sample = soldatVector(
        position.x + index * step.x,
        position.y + index * step.y,
      );
      for (const polygon of map.polygons) {
        if (
          !collidesWithProjectile(polygon.type) ||
          !soldatBulletTeamCollides(polygon.type, ownerTeam) ||
          !soldatPointInPolygonEdges(sample, polygon, soldatPolygonData(polygon))
        ) {
          continue;
        }
        const explosion = [4, 8, 12].includes(projectile.bulletStyle)
          ? soldatSubtract(sample, velocityTick)
          : position;
        mapBarrier = {
          contact: sample,
          explosion,
          orderDistance: soldatDistance(sample, oldPosition),
        };
        break mapSearch;
      }
    }
  }

  // FRAGNADE ignores collider contact for its first two source ticks. Every
  // other explosive style calls Hit at the unchanged BulletParts.Pos.
  const colliderCanTerminate =
    projectile.bulletStyle !== 2 || timeoutTicksBefore < 3 * 60 - 2;
  if (!colliderCanTerminate) return mapBarrier;
  const end = soldatAdd(position, velocityTick);
  for (const collider of map.colliders) {
    if (!collider.active) continue;
    const contact = soldatLineCircleCollision(
      position,
      end,
      soldatVector(collider.x, collider.y),
      soldatSingle(collider.radius / 1.7),
    );
    if (!contact) continue;
    const orderDistance = soldatDistance(contact, oldPosition);
    // CheckColliderCollision accepts equality, so a collider wins the tie.
    if (mapBarrier && orderDistance > mapBarrier.orderDistance) return mapBarrier;
    return { contact, explosion: position, orderDistance };
  }
  return mapBarrier;
}

function setProjectileExplosionPosition(projectile: SimProjectile, position: Vec2): void {
  projectile.explosionX = soldatSingle(position.x);
  projectile.explosionY = soldatSingle(position.y);
}

function setLegacyMapExplosionPosition(projectile: SimProjectile): void {
  if ([4, 8, 12].includes(projectile.bulletStyle)) {
    // Bullets.pas:1250-1325: the map branch calls Hit at sampled Pos - the
    // complete pre-Euler Velocity, not at the polygon contact retained later.
    setProjectileExplosionPosition(projectile, {
      x: projectile.x - webVelocityToSoldat(projectile.collisionVX ?? projectile.vx),
      y: projectile.y - webVelocityToSoldat(projectile.collisionVY ?? projectile.vy),
    });
    return;
  }
  setProjectileExplosionPosition(projectile, {
    x: projectile.previousX,
    y: projectile.previousY,
  });
}

/** BulletParts.Pos used by ExplosionHit and its sound/spark side effects. */
export function projectileExplosionPosition(projectile: SimProjectile): Vec2 {
  return {
    x: projectile.explosionX ?? projectile.x,
    y: projectile.explosionY ?? projectile.y,
  };
}

function degradeProjectileDamageByDistance(projectile: SimProjectile): void {
  if (
    projectile.hitMultiply === undefined ||
    projectile.initialX === undefined ||
    projectile.initialY === undefined ||
    ["Barret M82A1", "Barrett M82A1", "M79", "Combat Knife", "M72 LAW"].includes(
      projectile.weaponName,
    )
  ) return;
  const remainingTicks = Math.max(0, Math.round(projectile.ttl * 60));
  if (remainingTicks % 6 !== 0) return;
  const count = projectile.damageDegradeCount ?? 0;
  const threshold = count === 0 ? 500 : count === 1 ? 900 : Infinity;
  if (
    Math.hypot(
      projectile.x - projectile.initialX,
      projectile.y - projectile.initialY,
    ) > threshold
  ) {
    projectile.hitMultiply = soldatSingle(projectile.hitMultiply * 0.5);
    projectile.damageDegradeCount = count + 1;
  }
}

type ThrownKnifeBarrier = {
  kind: "map" | "collider";
  contact: Vec2;
  orderDistance: number;
  pickupPosition: Vec2;
};

/**
 * One complete native THROWNKNIFE tick. Bullets.pas traces map, colliders and
 * the seven Gostek body circles using the stored pre-Euler velocity; timeout,
 * distance degradation, gravity, motion and damping happen only afterward.
 */
export function stepThrownKnifeTick(
  projectile: SimProjectile,
  map: PmsMap,
  players: Iterable<SimPlayer>,
  animations: GostekAnimationLibrary,
  options: ThrownKnifeTickOptions = {},
): ThrownKnifeTickOutcome {
  const position = soldatVector(projectile.x, projectile.y);
  const oldPosition = soldatVector(projectile.previousX, projectile.previousY);
  const velocityTick = soldatVector(
    webVelocityToSoldat(projectile.vx),
    webVelocityToSoldat(projectile.vy),
  );
  const timeoutFromSeconds = Math.max(
    0,
    Math.round(projectile.ttl * SOLDAT_VELOCITY_SCALE),
  );
  const timeoutBefore = projectile.timeoutTicks === undefined ||
    (projectile.timeoutTicks <= 0 && timeoutFromSeconds > 0)
    ? timeoutFromSeconds
    : projectile.timeoutTicks;
  projectile.timeoutTicks = timeoutBefore;
  if (projectile.damagePerSpeedTick !== undefined) {
    projectile.damage = soldatSingle(
      soldatVectorLength(velocityTick) * projectile.damagePerSpeedTick,
    );
  }

  const terminal = thrownKnifeBoundsTermination(position, map);
  if (terminal) {
    return {
      alive: false,
      termination: terminal,
      impactVelocityTick: velocityTick,
    };
  }

  const mapTrace = traceThrownKnifeMapBarrier(
    position,
    oldPosition,
    velocityTick,
    map,
    options.ownerTeam ?? 0,
  );
  if (mapTrace.terminal) {
    return {
      alive: false,
      termination: mapTrace.terminal,
      impactVelocityTick: velocityTick,
    };
  }
  let barrier = mapTrace.barrier;
  const colliderBarrier = traceThrownKnifeColliderBarrier(
    position,
    oldPosition,
    velocityTick,
    map,
  );
  if (colliderBarrier && (!barrier || colliderBarrier.orderDistance <= barrier.orderDistance)) {
    barrier = colliderBarrier;
  }

  const playerContact = traceThrownKnifePlayerContact(
    projectile,
    position,
    oldPosition,
    velocityTick,
    timeoutBefore,
    players,
    animations,
    barrier?.orderDistance,
  );
  if (playerContact) {
    const player = playerContact.player;
    const push = options.weaponPush ?? 0.12;
    player.forceX = soldatSingle(
      (player.forceX ?? 0) + soldatSingle(velocityTick.x * push),
    );
    player.forceY = soldatSingle(
      (player.forceY ?? 0) + soldatSingle(velocityTick.y * push),
    );
    const ownerHit = player.id === projectile.ownerId;
    const damageAllowed = (options.canDamage?.(player) ?? true) || ownerHit;
    let killed = false;
    if (damageAllowed) {
      player.health = soldatSingle(player.health - projectile.damage);
      if (player.health <= 0) {
        beginPlayerDeath(player);
        killed = true;
      }
    }
    const hit: ProjectileHit = {
      playerId: player.id,
      damaged: damageAllowed,
      killed,
      x: playerContact.point.x,
      y: playerContact.point.y,
      bodyPart: playerContact.bodyPart,
    };
    return {
      alive: false,
      termination: "player",
      hit,
      // Bullets.pas creates the Thing at BulletParts.Pos, not the circle hit.
      pickupPosition: position,
      impactVelocityTick: velocityTick,
    };
  }

  if (barrier) {
    return {
      alive: false,
      termination: barrier.kind,
      pickupPosition: barrier.pickupPosition,
      impactVelocityTick: velocityTick,
    };
  }

  const timeoutTicks = timeoutBefore - 1;
  projectile.timeoutTicks = timeoutTicks;
  projectile.ttl = Math.max(0, timeoutTicks) / SOLDAT_VELOCITY_SCALE;
  if (timeoutTicks <= 0) {
    return {
      alive: false,
      termination: "timeout",
      impactVelocityTick: velocityTick,
    };
  }

  if (
    projectile.damagePerSpeedTick !== undefined &&
    projectile.knifeLaunchX !== undefined &&
    projectile.knifeLaunchY !== undefined &&
    timeoutTicks % 6 === 0
  ) {
    const degradation = projectile.knifeDamageDegradeCount ?? 0;
    const distance = soldatDistance(
      position,
      soldatVector(projectile.knifeLaunchX, projectile.knifeLaunchY),
    );
    const threshold = degradation === 0 ? 500 : degradation === 1 ? 900 : Infinity;
    if (distance > threshold) {
      projectile.damagePerSpeedTick *= 0.5;
      projectile.knifeDamageDegradeCount = degradation + 1;
    }
  }

  const gravityTick = projectile.bulletStyle === 13
    ? SOLDAT_BULLET_GRAVITY_TICK
    : soldatSingle(
      (GRAVITY * projectile.gravityScale) /
        (SOLDAT_VELOCITY_SCALE * SOLDAT_VELOCITY_SCALE),
    );
  const eulerVY = soldatSingle(velocityTick.y + gravityTick);
  projectile.previousX = position.x;
  projectile.previousY = position.y;
  projectile.x = soldatSingle(position.x + velocityTick.x);
  projectile.y = soldatSingle(position.y + eulerVY);
  projectile.vx = soldatVelocityToWeb(
    soldatSingle(velocityTick.x * SOLDAT_BULLET_EULER_DAMPING),
  );
  projectile.vy = soldatVelocityToWeb(
    soldatSingle(eulerVY * SOLDAT_BULLET_EULER_DAMPING),
  );
  return {
    alive: true,
    termination: "none",
    impactVelocityTick: velocityTick,
  };
}

function thrownKnifeBoundsTermination(
  position: Vec2,
  map: PmsMap,
): "bounds" | undefined {
  // Synthetic unit-test maps omit a sector grid. Real PMS maps always have it.
  if (map.sectorsDivision <= 0 || map.sectorsNum <= 0) return undefined;
  const bound = map.sectorsNum * map.sectorsDivision - 10;
  return Math.abs(position.x) > bound || Math.abs(position.y) > bound
    ? "bounds"
    : undefined;
}

function traceThrownKnifeMapBarrier(
  position: Vec2,
  oldPosition: Vec2,
  velocityTick: Vec2,
  map: PmsMap,
  ownerTeam: TeamId,
): { barrier?: ThrownKnifeBarrier; terminal?: "sectorExit" } {
  if (map.sectorsDivision <= 0 || map.sectors.length === 0) return {};
  const largestVelocity = Math.max(Math.abs(velocityTick.x), Math.abs(velocityTick.y));
  const detail = Math.max(1, Math.trunc(largestVelocity / 2.5));
  // Vec2Scale receives `1 / DetAcc` through a Single parameter before it
  // multiplies either velocity component.
  const detailReciprocal = soldatSingle(1 / detail);
  const step = scaleVector(velocityTick, detailReciprocal);
  for (let sampleIndex = 0; sampleIndex < detail; sampleIndex += 1) {
    const sample = soldatVector(
      position.x + sampleIndex * step.x,
      position.y + sampleIndex * step.y,
    );
    const sectorX = soldatRound(sample.x / map.sectorsDivision);
    const sectorY = soldatRound(sample.y / map.sectorsDivision);
    if (
      sectorX < -map.sectorsNum || sectorX > map.sectorsNum ||
      sectorY < -map.sectorsNum || sectorY > map.sectorsNum
    ) {
      return { terminal: "sectorExit" };
    }
    const sector = sectorAt(map, sectorX, sectorY);
    if (!sector) continue;
    for (const polygonNumber of sector.polygons) {
      const polygon = map.polygons[polygonNumber - 1];
      if (!polygon || !soldatBulletTeamCollides(polygon.type, ownerTeam)) continue;
      if (!collidesWithProjectile(polygon.type)) continue;
      const data = soldatPolygonData(polygon);
      if (!soldatPointInPolygonEdges(sample, polygon, data)) continue;
      return {
        barrier: {
          kind: "map",
          contact: sample,
          orderDistance: soldatDistance(sample, oldPosition),
          pickupPosition: soldatVector(
            sample.x - velocityTick.x,
            sample.y - velocityTick.y,
          ),
        },
      };
    }
  }
  return {};
}

function soldatBulletTeamCollides(polygonType: number, team: TeamId): boolean {
  if (polygonType === 10 || polygonType === 11) {
    return team === 1 && polygonType === 10;
  }
  // Preserve the stock source's historical BLUE/YELLOW comparison typo.
  if (polygonType === 12 || polygonType === 13) {
    return false;
  }
  if (polygonType === 14 || polygonType === 15) {
    return team === 3 && polygonType === 14;
  }
  if (polygonType === 16 || polygonType === 17) {
    return team === 4 && polygonType === 16;
  }
  if (polygonType === 23) return false;
  return true;
}

function traceThrownKnifeColliderBarrier(
  position: Vec2,
  oldPosition: Vec2,
  velocityTick: Vec2,
  map: PmsMap,
): ThrownKnifeBarrier | undefined {
  const end = soldatVector(position.x + velocityTick.x, position.y + velocityTick.y);
  let closest: ThrownKnifeBarrier | undefined;
  for (const collider of map.colliders) {
    if (!collider.active) continue;
    const contact = soldatLineCircleCollision(
      position,
      end,
      soldatVector(collider.x, collider.y),
      soldatSingle(collider.radius / 1.7),
    );
    if (!contact) continue;
    const orderDistance = soldatDistance(contact, oldPosition);
    if (closest && closest.orderDistance <= orderDistance) continue;
    closest = {
      kind: "collider",
      contact,
      orderDistance,
      pickupPosition: soldatVector(
        contact.x - velocityTick.x,
        contact.y - velocityTick.y,
      ),
    };
  }
  return closest;
}

type ThrownKnifePlayerContact = {
  player: SimPlayer;
  bodyPart: number;
  point: Vec2;
};

function traceThrownKnifePlayerContact(
  projectile: SimProjectile,
  position: Vec2,
  oldPosition: Vec2,
  velocityTick: Vec2,
  timeoutBefore: number,
  players: Iterable<SimPlayer>,
  animations: GostekAnimationLibrary,
  maximumOrderDistance: number | undefined,
): ThrownKnifePlayerContact | undefined {
  const end = soldatVector(position.x + velocityTick.x, position.y + velocityTick.y);
  const candidates = [...players]
    .filter((player) => player.health > 0)
    .filter((player) => player.id !== projectile.ownerId || timeoutBefore < 400)
    .sort((left, right) => {
      const leftDistance = soldatSquaredDistance(left, position);
      const rightDistance = soldatSquaredDistance(right, position);
      return leftDistance - rightDistance;
    });
  const bodyParts = [12, 11, 10, 6, 5, 4, 3] as const;
  for (const player of candidates) {
    const pose = composeGostekSkeleton({
      origin: {
        x: player.x + player.poseOffsetX,
        y: player.y + player.poseOffsetY,
      },
      aim: { x: player.input.aimX, y: player.input.aimY },
      direction: player.direction ?? (player.input.aimX >= player.x ? 1 : -1),
      position: gostekPositionForLegsAnimation(player.legsAnimation),
      legs: { animation: player.legsAnimation, frame: player.poseLegsFrame },
      body: { animation: player.bodyAnimation, frame: player.poseBodyFrame },
    }, animations);
    let closestDistance = Number.POSITIVE_INFINITY;
    let closestBodyPart: number | undefined;
    let closestPoint: Vec2 | undefined;
    for (const bodyPart of bodyParts) {
      const bodyPoint = pose.points[bodyPart - 1];
      const center = soldatVector(bodyPoint.x - 2, bodyPoint.y);
      const contact = soldatLineCircleCollision(position, end, center, 7);
      if (!contact) continue;
      const distanceSquared = soldatSquaredDistance(contact, position);
      if (distanceSquared < closestDistance) {
        closestDistance = distanceSquared;
        closestBodyPart = bodyPart;
        closestPoint = contact;
      }
    }
    if (closestBodyPart === undefined || !closestPoint) continue;
    const orderDistance = soldatDistance(closestPoint, oldPosition);
    if (maximumOrderDistance !== undefined && orderDistance > maximumOrderDistance) {
      break;
    }
    return { player, bodyPart: closestBodyPart, point: closestPoint };
  }
  return undefined;
}

/** Calc.pas LineCircleCollision, including its endpoint-before-intersection rules. */
export function soldatLineCircleCollision(
  start: Vec2,
  end: Vec2,
  center: Vec2,
  radius: number,
): Vec2 | undefined {
  const radiusSquared = soldatSingle(radius * radius);
  const startDistance = soldatSquaredDistance(start, center);
  if (startDistance <= radiusSquared) return soldatVector(start.x, start.y);
  const endDistance = soldatSquaredDistance(end, center);
  if (endDistance <= radiusSquared) return soldatVector(end.x, end.y);
  let line1 = soldatVector(start.x, start.y);
  let line2 = soldatVector(end.x, end.y);
  let circle = soldatVector(center.x, center.y);
  let diffX = soldatSingle(line2.x - line1.x);
  let diffY = soldatSingle(line2.y - line1.y);
  if (Math.abs(diffX) < 0.00001 && Math.abs(diffY) < 0.00001) return undefined;

  const flipped = Math.abs(diffY) > Math.abs(diffX);
  if (flipped) {
    line1 = soldatVector(line1.y, line1.x);
    line2 = soldatVector(line2.y, line2.x);
    circle = soldatVector(circle.y, circle.x);
    const temporary = diffX;
    diffX = diffY;
    diffY = temporary;
  }

  const slope = soldatSingle(diffY / diffX);
  const intercept = soldatSingle(line1.y - slope * line1.x);
  const coefficientA = soldatSingle(slope * slope + 1);
  const coefficientB = soldatSingle(
    2 * (slope * intercept - slope * circle.y - circle.x),
  );
  const coefficientC = soldatSingle(
    circle.y * circle.y - radiusSquared + circle.x * circle.x -
      2 * intercept * circle.y + intercept * intercept,
  );
  const discriminant = soldatSingle(
    coefficientB * coefficientB - 4 * coefficientA * coefficientC,
  );
  if (discriminant < 0) return undefined;

  const minimumX = Math.min(line1.x, line2.x);
  const maximumX = Math.max(line1.x, line2.x);
  const minimumY = Math.min(line1.y, line2.y);
  const maximumY = Math.max(line1.y, line2.y);
  const squareRoot = soldatSingle(Math.sqrt(discriminant));
  const denominator = soldatSingle(2 * coefficientA);
  const intersections: Vec2[] = [];
  for (const sign of [-1, 1] as const) {
    const x = soldatSingle(
      (-coefficientB + sign * squareRoot) / denominator,
    );
    const y = soldatSingle(slope * x + intercept);
    if (x < minimumX || x > maximumX || y < minimumY || y > maximumY) continue;
    intersections.push(flipped ? soldatVector(y, x) : soldatVector(x, y));
  }
  if (intersections.length === 0) return undefined;
  if (
    intersections.length === 2 &&
    soldatSquaredDistance(intersections[0], start) >
      soldatSquaredDistance(intersections[1], start)
  ) {
    return intersections[1];
  }
  return intersections[0];
}

function soldatSquaredDistance(left: Vec2, right: Vec2): number {
  const dx = left.x - right.x;
  const dy = left.y - right.y;
  return soldatSingle(dx * dx + dy * dy);
}

function soldatVectorLength(vector: Vec2): number {
  return soldatSingle(Math.sqrt(vector.x * vector.x + vector.y * vector.y));
}

function soldatDistance(left: Vec2, right: Vec2): number {
  return soldatVectorLength(soldatVector(left.x - right.x, left.y - right.y));
}

/** Predicts when an unacknowledged local projectile first reaches terrain. */
export function projectileMapCollisionAgeTicks(
  projectile: SimProjectile,
  map: PmsMap,
  maximumTicks: number,
  ownerTeam: TeamId = 0,
): number | undefined {
  const simulated = { ...projectile };
  if (simulated.bulletStyle === 13) {
    for (let tick = 0; tick < maximumTicks; tick += 1) {
      const start = soldatVector(simulated.x, simulated.y);
      const velocity = soldatVector(
        webVelocityToSoldat(simulated.vx),
        webVelocityToSoldat(simulated.vy),
      );
      const outcome = stepThrownKnifeTick(simulated, map, [], {}, { ownerTeam });
      if (outcome.alive) continue;
      if (
        (outcome.termination === "map" || outcome.termination === "collider") &&
        outcome.pickupPosition
      ) {
        const contact = soldatVector(
          outcome.pickupPosition.x + velocity.x,
          outcome.pickupPosition.y + velocity.y,
        );
        return tick + clamp(
          Math.hypot(contact.x - start.x, contact.y - start.y) /
            Math.max(1e-9, Math.hypot(velocity.x, velocity.y)),
          0,
          1,
        );
      }
      return undefined;
    }
    return undefined;
  }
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
  // NOWEAPON and Combat Knife never enter TSprite.Fire. Control.pas creates
  // their one-tick melee bullet from Punch frame 11 instead.
  if (usesPunchAttack(weapon)) {
    return [];
  }
  if (owner.fireCooldown > 0 || owner.health <= 0) {
    return [];
  }

  const ammoInClip = ensureAmmo(owner, weapon);
  const interruptsSpasReload =
    weapon.name === "Spas-12" &&
    owner.reloadShellByShell === true &&
    owner.reloadTimer > 0 &&
    ammoInClip > 0;
  if (owner.reloadTimer > 0 && !interruptsSpasReload) {
    return [];
  }
  if (interruptsSpasReload) {
    clearReloadState(owner);
  }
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
    const speedTick = Math.hypot(velocityTickX, velocityTickY);
    const directImpactModifier =
      weapon.bulletStyle === 4 ||
      weapon.bulletStyle === 8 ||
      weapon.bulletStyle === 12
        ? 1
        : weapon.modifierChest;
    projectiles.push({
      id: id + i,
      ownerId: owner.id,
      fireId,
      pelletIndex: i,
      x: origin.x,
      y: origin.y,
      initialX: origin.x,
      initialY: origin.y,
      damageDegradeCount: 0,
      // ParticleSystem.CreatePart initializes OldPos to Start.
      previousX: origin.x,
      previousY: origin.y,
      vx: soldatVelocityToWeb(velocityTickX),
      vy: soldatVelocityToWeb(velocityTickY),
      ttl: style.ttl,
      gravityScale: style.gravityScale,
      radius: style.radius,
      // CheckSpriteCollision multiplies the *current* bullet velocity by
      // TGun.HitMultiply. Each SPAS pellet retains the full multiplier.
      damage: speedTick * weapon.damage * directImpactModifier,
      hitMultiply: weapon.damage,
      modifierHead: weapon.modifierHead,
      modifierChest: weapon.modifierChest,
      modifierLegs: weapon.modifierLegs,
      explosionRadius: style.explosionRadius,
      ...(style.explosionKind ? { explosionKind: style.explosionKind } : {}),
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
 * Creates the tertiary frag-grenade bullet released by ThrowGrenade. Ammo and
 * the one-throw-per-keypress latch remain authoritative room state.
 */
export function spawnFragGrenade(
  id: number,
  owner: SimPlayer,
  weapon: WeaponDefinition,
  map: PmsMap,
): SimProjectile | undefined {
  if (
    owner.health <= 0 ||
    weapon.name !== "Grenade" ||
    weapon.bulletStyle !== 2 ||
    owner.grenadeThrowTick !== owner.simulationTick ||
    owner.grenadeThrowFrame === undefined
  ) {
    return undefined;
  }

  const hand = soldatVector(
    owner.firePoint15X ?? owner.retainedPoint15X ?? owner.x,
    owner.firePoint15Y ?? owner.retainedPoint15Y ?? owner.y - 12,
  );
  const release = nativeFragGrenadeThrow({
    releaseFrame: owner.grenadeThrowFrame,
    handPosition: hand,
    cursorPosition: soldatVector(owner.input.aimX, owner.input.aimY),
    playerVelocityPerTick: soldatVector(
      webVelocityToSoldat(owner.fireVelocityX ?? owner.vx),
      webVelocityToSoldat(owner.fireVelocityY ?? owner.vy),
    ),
  });
  if (!release || soldatGrenadeReleaseBlocked(owner, map, release.origin)) {
    return undefined;
  }

  const style = projectileStyle(weapon);
  const speedTick = Math.hypot(
    release.velocityPerTick.x,
    release.velocityPerTick.y,
  );
  return {
    id,
    ownerId: owner.id,
    // Tertiary grenades have no client firearm prediction identity.
    fireId: 0,
    pelletIndex: 0,
    x: release.origin.x,
    y: release.origin.y,
    previousX: release.origin.x,
    previousY: release.origin.y,
    initialX: release.origin.x,
    initialY: release.origin.y,
    vx: soldatVelocityToWeb(release.velocityPerTick.x),
    vy: soldatVelocityToWeb(release.velocityPerTick.y),
    ttl: style.ttl,
    gravityScale: style.gravityScale,
    radius: style.radius,
    damage: speedTick * weapon.damage,
    hitMultiply: weapon.damage,
    modifierHead: weapon.modifierHead,
    modifierChest: weapon.modifierChest,
    modifierLegs: weapon.modifierLegs,
    explosionRadius: style.explosionRadius,
    ...(style.explosionKind ? { explosionKind: style.explosionKind } : {}),
    weaponIndex: weapon.index,
    weaponName: weapon.name,
    bulletStyle: weapon.bulletStyle,
    color: style.color,
  };
}

function soldatGrenadeReleaseBlocked(
  owner: SimPlayer,
  map: PmsMap,
  origin: Vec2,
): boolean {
  if (soldatFireOriginCollides(map, origin)) return true;
  const body = soldatVector(owner.x, owner.y - 12);
  if (Math.hypot(origin.x - body.x, origin.y - body.y) > 50) return true;
  for (const polygon of map.polygons) {
    if (
      !collidesWithProjectile(polygon.type) ||
      !soldatBulletTeamCollides(polygon.type, owner.team ?? 0)
    ) continue;
    const fraction = segmentTriangleIntersectionFraction(body, origin, polygon);
    if (fraction !== undefined && fraction > 0 && fraction < 1) return true;
  }
  return false;
}

/**
 * Control.pas:749-766 and Bullets.pas' MELEE_TIMEOUT path. This intentionally
 * bypasses ammo, reload, FireInterval, spread, and inherited player velocity.
 */
export function spawnMeleeProjectile(
  id: number,
  owner: SimPlayer,
  weapon: WeaponDefinition,
  fireId = 0,
): SimProjectile[] {
  if (
    owner.health <= 0 ||
    !usesPunchAttack(weapon) ||
    owner.meleeStrikeTick !== owner.simulationTick ||
    owner.meleeStrikeX === undefined ||
    owner.meleeStrikeY === undefined ||
    owner.meleeStrikeDirection === undefined
  ) {
    return [];
  }

  const point15 = soldatVector(
    owner.retainedPoint15X ?? owner.firePoint15X ?? owner.x,
    owner.retainedPoint15Y ?? owner.firePoint15Y ?? owner.y,
  );
  const point16 = soldatVector(
    owner.retainedPoint16X ?? owner.firePoint16X ?? owner.x,
    owner.retainedPoint16Y ?? owner.firePoint16Y ?? owner.y,
  );
  const handsAim = soldatNormalize({
    x: point15.x - point16.x,
    y: point15.y - point16.y,
  });
  const velocityTickX = soldatSingle(owner.meleeStrikeDirection * 0.1);
  const velocityTickY = 0;
  const origin = soldatVector(owner.meleeStrikeX, owner.meleeStrikeY);

  return [{
    id,
    ownerId: owner.id,
    fireId,
    pelletIndex: 0,
    x: origin.x,
    y: origin.y,
    previousX: origin.x,
    previousY: origin.y,
    vx: soldatVelocityToWeb(velocityTickX),
    vy: soldatVelocityToWeb(velocityTickY),
    timeoutTicks: 1,
    ttl: SOLDAT_TICK_SECONDS,
    gravityScale: 0,
    // Sprites.pas PART_RADIUS used by the seven native body-circle sweeps.
    radius: 7,
    damage: soldatSingle(
      Math.hypot(velocityTickX, velocityTickY) * weapon.damage * weapon.modifierChest,
    ),
    explosionRadius: 0,
    weaponIndex: weapon.index,
    weaponName: weapon.name,
    bulletStyle: weapon.bulletStyle,
    color: "#f8f8f8",
    meleeSweepStartX: soldatSingle(point15.x + handsAim.x * 4),
    meleeSweepStartY: soldatSingle(point15.y + handsAim.y * 4),
  }];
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
  releaseState?: ThrownKnifeLaunchState,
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
  const velocityTickX = releaseState
    ? soldatSingle(releaseState.velocityX)
    : soldatSingle(direction.x * speedTick + inheritedVX);
  const velocityTickY = releaseState
    ? soldatSingle(releaseState.velocityY)
    : soldatSingle(direction.y * speedTick + inheritedVY);
  const launchX = releaseState ? soldatSingle(releaseState.x) : point16.x;
  const launchY = releaseState ? soldatSingle(releaseState.y) : point16.y;
  const vx = soldatVelocityToWeb(velocityTickX);
  const vy = soldatVelocityToWeb(velocityTickY);
  const initialImpactSpeedTick = soldatVectorLength(soldatVector(
    webVelocityToSoldat(vx),
    webVelocityToSoldat(vy),
  ));
  return {
    id,
    ownerId: owner.id,
    fireId: (THROWN_KNIFE_IDENTITY_BIT | throwId) >>> 0,
    pelletIndex: 0,
    x: launchX,
    y: launchY,
    previousX: launchX,
    previousY: launchY,
    vx,
    vy,
    timeoutTicks: SOLDAT_BULLET_TIMEOUT_TICKS,
    ttl: 7,
    gravityScale: SOLDAT_BULLET_GRAVITY_ACCELERATION / SIM_GRAVITY,
    radius: 4,
    damage: soldatSingle(initialImpactSpeedTick * knife.damage * 0.01),
    damagePerSpeedTick: soldatSingle(knife.damage * 0.01),
    knifeLaunchX: launchX,
    knifeLaunchY: launchY,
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
  // Intentional physical improvement over stock Soldat: the knife inherits at
  // least the thrower's full world velocity. Preserve mods that explicitly
  // request an even larger inherited component, while stock/rest throws keep
  // exactly the same hand-relative launch curve.
  const inheritedFactor = Math.max(1, knife.inheritedVelocity);
  return {
    x: soldatSingle(
      webVelocityToSoldat(sourceVelocityX) * inheritedFactor,
    ),
    y: soldatSingle(
      webVelocityToSoldat(sourceVelocityY) * inheritedFactor,
    ),
  };
}

type WeaponThingPointDeltas = {
  point1: Vec2;
  point2: Vec2;
};

/** Things.pas CreateThing's two independent RifleSkeleton point impulses. */
function weaponThingPointDeltas(owner: SimPlayer): WeaponThingPointDeltas {
  const point15 = soldatVector(
    owner.retainedPoint15X ?? owner.firePoint15X ?? owner.x,
    owner.retainedPoint15Y ?? owner.firePoint15Y ?? owner.y - 12,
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
    point1: soldatVector(firstVX, firstVY),
    point2: soldatVector(secondVX, secondVY),
  };
}

/**
 * Things.pas CreateThing weapon branch. This remains useful to callers that
 * represent ordinary weapon things by their center; the Combat Knife keeps
 * both native points via initializeCombatKnifePickup below.
 */
export function thrownWeaponPickupVelocity(owner: SimPlayer): Vec2 {
  const deltas = weaponThingPointDeltas(owner);
  return {
    x: soldatVelocityToWeb(soldatSingle((deltas.point1.x + deltas.point2.x) / 2)),
    y: soldatVelocityToWeb(soldatSingle((deltas.point1.y + deltas.point2.y) / 2)),
  };
}

const SOLDAT_KNIFE_THING_HALF_LENGTH = soldatSingle(2 * 1.8);
const SOLDAT_KNIFE_THING_REST_LENGTH = soldatSingle(4 * 1.8);
const SOLDAT_KNIFE_THING_DAMPING = soldatSingle(0.994);
const SOLDAT_KNIFE_THING_GRAVITY = soldatSingle(1.15 * SOLDAT_GRAVITY_TICK);
const SOLDAT_THING_MIN_MOVE_DELTA = soldatSingle(0.63);
const SOLDAT_GUN_THING_RADIUS = 10;
const SOLDAT_WEAPON_THING_RADIUS = 15;

/**
 * CreateThing(OBJECT_COMBAT_KNIFE): clone/swap RifleSkeleton18, apply the two
 * Random(100)/100 offsets, then MoveSkeleton(..., False) copies the resulting
 * Pos into OldPos. The random offsets seed the initial angle only; they must
 * not become opposite endpoint velocities.
 * OBJECT_COMBAT_KNIFE is style 24 and intentionally falls outside the generic
 * weapon-throw velocity range (styles 4..15) in Things.pas.
 */
export function initializeCombatKnifePickup(
  pickup: SimWeaponPickup,
  owner?: SimPlayer,
  random: () => number = Math.random,
): void {
  const spawnX = soldatSingle(pickup.x);
  const spawnY = soldatSingle(pickup.y);
  const old1 = soldatVector(spawnX, spawnY - SOLDAT_KNIFE_THING_HALF_LENGTH);
  const old2 = soldatVector(spawnX, spawnY + SOLDAT_KNIFE_THING_HALF_LENGTH);
  const random1 = soldatSingle(Math.floor(random() * 100) / 100);
  const random2 = soldatSingle(Math.floor(random() * 100) / 100);

  pickup.x = soldatSingle(old1.x + random1);
  pickup.y = old1.y;
  pickup.point2X = soldatSingle(old2.x - random2);
  pickup.point2Y = old2.y;
  pickup.oldX = pickup.x;
  pickup.oldY = pickup.y;
  pickup.point2OldX = pickup.point2X;
  pickup.point2OldY = pickup.point2Y;
  pickup.staticType = false;
  pickup.ownerTeam = owner?.team;
  pickup.flipped = owner ? (owner.direction ?? 1) !== 1 : false;
  pickup.vx = 0;
  pickup.vy = 0;
}

/** Native CheckSpriteCollision checks midpoint, point 1, then point 2. */
export function weaponPickupTouchesPlayer(
  pickup: SimWeaponPickup,
  player: Pick<SimPlayer, "x" | "y">,
): boolean {
  return weaponPickupPlayerDistance(pickup, player) !== undefined;
}

/** Things.pas CheckSpriteCollision midpoint/endpoint fallback distance. */
export function weaponPickupPlayerDistance(
  pickup: SimWeaponPickup,
  player: Pick<SimPlayer, "x" | "y">,
): number | undefined {
  if (!isNativeCombatKnifePickup(pickup)) {
    const distance = Math.hypot(player.x - pickup.x, player.y - pickup.y);
    return distance < SOLDAT_GUN_THING_RADIUS ? distance : undefined;
  }
  const midpointX = soldatSingle((pickup.x + pickup.point2X) / 2);
  const midpointY = soldatSingle((pickup.y + pickup.point2Y) / 2);
  let distance = Math.hypot(player.x - midpointX, player.y - midpointY);
  if (distance >= SOLDAT_WEAPON_THING_RADIUS) {
    distance = Math.hypot(player.x - pickup.x, player.y - pickup.y);
    if (distance >= SOLDAT_WEAPON_THING_RADIUS) {
      distance = Math.hypot(player.x - pickup.point2X, player.y - pickup.point2Y);
    }
  }
  return distance < SOLDAT_WEAPON_THING_RADIUS ? distance : undefined;
}

/** Authoritative native RifleSkeleton18 step for a dropped Combat Knife. */
export function stepWeaponPickup(pickup: SimWeaponPickup, map: PmsMap): boolean {
  if (isNativeCombatKnifePickup(pickup)) {
    return stepCombatKnifePickup(pickup, map);
  }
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

function isNativeCombatKnifePickup(
  pickup: SimWeaponPickup,
): pickup is SimWeaponPickup & Required<Pick<
  SimWeaponPickup,
  "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
>> {
  return pickup.weaponName === "Combat Knife" &&
    pickup.oldX !== undefined && pickup.oldY !== undefined &&
    pickup.point2X !== undefined && pickup.point2Y !== undefined &&
    pickup.point2OldX !== undefined && pickup.point2OldY !== undefined;
}

function stepCombatKnifePickup(
  pickup: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
  >>,
  map: PmsMap,
): boolean {
  const wasStatic = pickup.staticType === true;
  if (!wasStatic) {
    const point1Collided = collideCombatKnifeThingPoint(pickup, map, 1);
    const point2Collided = collideCombatKnifeThingPoint(pickup, map, 2);

    const point1 = verletKnifeThingPoint(
      soldatVector(pickup.x, pickup.y),
      soldatVector(pickup.oldX, pickup.oldY),
    );
    pickup.x = point1.position.x;
    pickup.y = point1.position.y;
    pickup.oldX = point1.oldPosition.x;
    pickup.oldY = point1.oldPosition.y;

    const point2 = verletKnifeThingPoint(
      soldatVector(pickup.point2X, pickup.point2Y),
      soldatVector(pickup.point2OldX, pickup.point2OldY),
    );
    pickup.point2X = point2.position.x;
    pickup.point2Y = point2.position.y;
    pickup.point2OldX = point2.oldPosition.x;
    pickup.point2OldY = point2.oldPosition.y;

    satisfyCombatKnifeThingConstraint(pickup);
    const point1Move = soldatDistance(
      soldatVector(pickup.x, pickup.y),
      soldatVector(pickup.oldX, pickup.oldY),
    );
    const point2Move = soldatDistance(
      soldatVector(pickup.point2X, pickup.point2Y),
      soldatVector(pickup.point2OldX, pickup.point2OldY),
    );
    if (
      point1Collided && point2Collided &&
      (point1Move + point2Move) / 2 < SOLDAT_THING_MIN_MOVE_DELTA
    ) {
      pickup.staticType = true;
    }
  }

  updateKnifePickupVelocity(pickup);
  pickup.ageTicks += 1;
  pickup.ttlTicks -= 1;
  if (pickup.ttlTicks <= 0) return false;

  const bound = map.sectorsNum * map.sectorsDivision - 10;
  if (
    Math.abs(pickup.x) > bound || Math.abs(pickup.y) > bound ||
    Math.abs(pickup.point2X) > bound || Math.abs(pickup.point2Y) > bound
  ) {
    return false;
  }

  if (!wasStatic && pickup.staticType) {
    pickup.oldX = pickup.x;
    pickup.oldY = pickup.y;
    pickup.point2OldX = pickup.point2X;
    pickup.point2OldY = pickup.point2Y;
    pickup.vx = 0;
    pickup.vy = 0;
  }
  return true;
}

function collideCombatKnifeThingPoint(
  pickup: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
  >>,
  map: PmsMap,
  point: 1 | 2,
): boolean {
  const current = point === 1
    ? soldatVector(pickup.x, pickup.y)
    : soldatVector(pickup.point2X, pickup.point2Y);
  const old = point === 1
    ? soldatVector(pickup.oldX, pickup.oldY)
    : soldatVector(pickup.point2OldX, pickup.point2OldY);
  const testPosition = soldatVector(current.x, current.y - 0.5);
  let collided = false;
  for (const polygon of soldatSectorPolygons(map, testPosition, true)) {
    if (!soldatWeaponThingCollides(polygon.type, pickup.ownerTeam)) continue;
    const data = soldatPolygonData(polygon);
    if (!soldatPointInPolygonEdges(testPosition, polygon, data)) continue;
    const perpendicular = soldatClosestPerpendicularWithData(polygon, data, testPosition);
    // PolyMap.pas normalizes cached Perp vectors during map load, then
    // TThing.CheckMapCollision normalizes the selected Perp again. Preserve
    // both binary32 assignment stages; a single normalization changes the
    // settling/tumble bits on non-axis-aligned edges.
    const collisionNormal = soldatNormalize(perpendicular.normal);
    const correction = soldatVector(
      collisionNormal.x * perpendicular.distance,
      collisionNormal.y * perpendicular.distance,
    );
    const corrected = soldatVector(old.x - correction.x, old.y - correction.y);
    if (point === 1) {
      pickup.x = corrected.x;
      pickup.y = corrected.y;
    } else {
      pickup.point2X = corrected.x;
      pickup.point2Y = corrected.y;
    }
    collided = true;
  }
  return collided;
}

function soldatWeaponThingCollides(polygonType: number, team: TeamId | undefined): boolean {
  if (
    polygonType === POLY_TYPE_ONLY_BULLETS ||
    polygonType === POLY_TYPE_ONLY_PLAYER ||
    polygonType === POLY_TYPE_DOESNT ||
    polygonType === POLY_TYPE_ONLY_FLAGGERS ||
    polygonType === POLY_TYPE_NOT_FLAGGERS ||
    polygonType === 23 ||
    polygonType === POLY_TYPE_BACKGROUND ||
    polygonType === POLY_TYPE_BACKGROUND_TRANSITION
  ) {
    return false;
  }
  const nativeTeam = team ?? 0;
  for (const [bulletType, playerType, matchingTeam] of [
    [10, 11, 1], [12, 13, 2], [14, 15, 3], [16, 17, 4],
  ] as const) {
    if (polygonType === bulletType && nativeTeam === matchingTeam) return false;
    if ((polygonType === bulletType || polygonType === playerType) && nativeTeam !== matchingTeam) {
      return false;
    }
  }
  return true;
}

function verletKnifeThingPoint(position: Vec2, oldPosition: Vec2): {
  position: Vec2;
  oldPosition: Vec2;
} {
  const scaledPosition = soldatVector(
    position.x * soldatSingle(1 + SOLDAT_KNIFE_THING_DAMPING),
    position.y * soldatSingle(1 + SOLDAT_KNIFE_THING_DAMPING),
  );
  const scaledOld = soldatVector(
    oldPosition.x * SOLDAT_KNIFE_THING_DAMPING,
    oldPosition.y * SOLDAT_KNIFE_THING_DAMPING,
  );
  // Parts.pas stores Vec2Subtract(S1, S2) in D before it accumulates Gravity
  // into Forces and adds that force step. Preserve both binary32 boundaries;
  // combining the subtraction and addition in one JS expression drifts.
  const displacement = soldatSubtract(scaledPosition, scaledOld);
  const accumulatedForce = soldatVector(
    0,
    soldatSingle(0 + SOLDAT_KNIFE_THING_GRAVITY),
  );
  return {
    position: soldatAdd(displacement, accumulatedForce),
    oldPosition: soldatVector(position.x, position.y),
  };
}

function satisfyCombatKnifeThingConstraint(
  pickup: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "point2X" | "point2Y"
  >>,
): void {
  const delta = soldatSubtract(
    soldatVector(pickup.point2X, pickup.point2Y),
    soldatVector(pickup.x, pickup.y),
  );
  // Vec2Dot returns Single before Parts.pas passes it to Sqrt.
  const deltaDot = soldatSingle(delta.x * delta.x + delta.y * delta.y);
  const length = soldatSingle(Math.sqrt(deltaDot));
  if (length === 0) return;
  const difference = soldatSingle((length - SOLDAT_KNIFE_THING_REST_LENGTH) / length);
  const correction = scaleVector(delta, soldatSingle(0.5 * difference));
  const correctedPoint1 = soldatAdd(
    soldatVector(pickup.x, pickup.y),
    correction,
  );
  const correctedPoint2 = soldatSubtract(
    soldatVector(pickup.point2X, pickup.point2Y),
    correction,
  );
  pickup.x = correctedPoint1.x;
  pickup.y = correctedPoint1.y;
  pickup.point2X = correctedPoint2.x;
  pickup.point2Y = correctedPoint2.y;
}

function updateKnifePickupVelocity(
  pickup: SimWeaponPickup & Required<Pick<
    SimWeaponPickup,
    "oldX" | "oldY" | "point2X" | "point2Y" | "point2OldX" | "point2OldY"
  >>,
): void {
  pickup.vx = soldatVelocityToWeb(soldatSingle(
    ((pickup.x - pickup.oldX) + (pickup.point2X - pickup.point2OldX)) / 2,
  ));
  pickup.vy = soldatVelocityToWeb(soldatSingle(
    ((pickup.y - pickup.oldY) + (pickup.point2Y - pickup.point2OldY)) / 2,
  ));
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
    const segmentStart =
      projectile.meleeSweepStartX !== undefined && projectile.meleeSweepStartY !== undefined
        ? { x: projectile.meleeSweepStartX, y: projectile.meleeSweepStartY }
        : { x: projectile.previousX, y: projectile.previousY };
    const segmentEnd = { x: projectile.x, y: projectile.y };
    const distance = distancePointToSegment(
      playerHitCenter(player),
      segmentStart,
      segmentEnd,
    );
    // Explosion radius is not a projectile collision hull. The bullet first
    // contacts a body/map; ExplosionHit then evaluates the radial blast.
    const hitRadius = projectile.radius;
    if (distance > player.radius + hitRadius) {
      continue;
    }

    if (projectile.explosionKind) {
      // Sprite collision styles FRAGNADE, M79/FLAMEARROW/LAW, and CLUSTER all
      // call Hit before assigning the LineCircleCollision contact to Pos
      // (Bullets.pas:1681-1687, 1738-1747, and 1792-1804).
      setProjectileExplosionPosition(projectile, {
        x: projectile.previousX,
        y: projectile.previousY,
      });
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

    // Frag and cluster bodies detonate on contact without an invented direct
    // damage packet. Their radial pass below owns all health damage.
    if (projectile.bulletStyle === 2 || projectile.bulletStyle === 10) {
      return {
        playerId: player.id,
        damaged: false,
        killed: false,
        x: player.x,
        y: player.y + PLAYER_HIT_CENTER_Y,
      };
    }

    const impact = closestPointOnSegment(playerHitCenter(player), segmentStart, segmentEnd);
    const bodyPart = bodyPartForImpactY(player, impact.y);
    const ignoresBodyModifier =
      projectile.bulletStyle === 4 ||
      projectile.bulletStyle === 8 ||
      projectile.bulletStyle === 12;
    const speedTick = Math.hypot(
      webVelocityToSoldat(projectile.collisionVX ?? projectile.vx),
      webVelocityToSoldat(projectile.collisionVY ?? projectile.vy),
    );
    const collisionHitMultiply =
      projectile.collisionHitMultiply ?? projectile.hitMultiply;
    const damage = collisionHitMultiply === undefined
      ? projectile.damage
      : speedTick * collisionHitMultiply * (
        ignoresBodyModifier ? 1 : bodyModifierForProjectile(projectile, bodyPart)
      );
    projectile.damage = damage;
    player.health = soldatSingle(player.health - damage);
    if (player.health <= 0) {
      beginPlayerDeath(player);
      const hit: ProjectileHit = {
        playerId: player.id,
        damaged: true,
        killed: true,
        x: player.x,
        y: player.y + PLAYER_HIT_CENTER_Y,
        bodyPart,
      };
      return hit;
    }
    return {
      playerId: player.id,
      damaged: true,
      killed: false,
      x: player.x,
      y: player.y + PLAYER_HIT_CENTER_Y,
      bodyPart,
    };
  }
  return undefined;
}

/** Native ExplosionHit evaluates every living sprite, including the owner. */
export function damagePlayersFromExplosion(
  projectile: SimProjectile,
  players: Iterable<SimPlayer>,
  canDamage: (player: SimPlayer) => boolean = () => true,
): ExplosionHit[] {
  const kind = projectile.explosionKind;
  if (!kind) return [];
  const explosion = projectileExplosionPosition(projectile);
  const hits: ExplosionHit[] = [];

  for (const player of players) {
    if (player.health <= 0) continue;
    const nearest = nearestExplosionBodyPoint(player, explosion, projectile);
    const result = evaluateNativeExplosion(
      kind,
      explosion,
      nearest.point,
      nearest.modifier,
    );
    if (!result.withinRadius) continue;

    player.forceX = soldatSingle((player.forceX ?? 0) + result.push.x);
    player.forceY = soldatSingle((player.forceY ?? 0) + result.push.y);
    const damageAllowed = player.id === projectile.ownerId || canDamage(player);
    let killed = false;
    if (damageAllowed && result.damage > 0) {
      player.health = soldatSingle(player.health - result.damage);
      if (player.health <= 0) {
        beginPlayerDeath(player);
        killed = true;
      }
    }
    hits.push({
      playerId: player.id,
      damaged: damageAllowed && result.damage > 0,
      killed,
      x: nearest.point.x,
      y: nearest.point.y,
      bodyPart: nearest.bodyPart,
      distance: result.distance,
      damage: damageAllowed ? result.damage : 0,
      pushX: result.push.x,
      pushY: result.push.y,
    });
  }
  return hits;
}

function bodyPartForImpactY(player: SimPlayer, impactY: number): number {
  const relativeY = impactY - player.y;
  if (relativeY <= -19) return 12;
  if (relativeY <= -8) return 6;
  return 3;
}

function bodyModifierForProjectile(projectile: SimProjectile, bodyPart: number): number {
  if (bodyPart <= 4) return projectile.modifierLegs ?? 1;
  if (bodyPart <= 11) return projectile.modifierChest ?? 1;
  return projectile.modifierHead ?? 1;
}

function nearestExplosionBodyPoint(
  player: SimPlayer,
  explosion: Vec2,
  projectile: SimProjectile,
): { point: Vec2; bodyPart: number; modifier: number } {
  const candidates = [
    { point: { x: player.x, y: player.y - 24 }, bodyPart: 12 },
    { point: { x: player.x, y: player.y - 14 }, bodyPart: 6 },
    { point: { x: player.x, y: player.y - 4 }, bodyPart: 3 },
  ];
  let nearest = candidates[0];
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const distance = Math.hypot(
      candidate.point.x - explosion.x,
      candidate.point.y - explosion.y,
    );
    if (distance < nearestDistance) {
      nearest = candidate;
      nearestDistance = distance;
    }
  }
  return {
    ...nearest,
    modifier: bodyModifierForProjectile(projectile, nearest.bodyPart),
  };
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
    if (player.reloadShellByShell) {
      const nextAmmo = Math.min(
        player.reloadAmmo,
        (player.ammoByWeapon[player.reloadWeaponIndex] ?? 0) + 1,
      );
      player.ammoByWeapon[player.reloadWeaponIndex] = nextAmmo;
      if (nextAmmo < player.reloadAmmo) {
        player.reloadDuration = SOLDAT_SPAS_SHELL_RELOAD_TICKS / 60;
        player.reloadTimer = player.reloadDuration;
        return;
      }
    } else {
      player.ammoByWeapon[player.reloadWeaponIndex] = player.reloadAmmo;
    }
  }
  clearReloadState(player);
}

function clearReloadState(player: SimPlayer): void {
  player.reloadTimer = 0;
  player.reloadDuration = 0;
  player.reloadWeaponIndex = undefined;
  player.reloadAmmo = 0;
  player.reloadShellByShell = false;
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
  explosionKind?: NativeExplosionKind;
  color: string;
} {
  switch (weapon.bulletStyle) {
    case 2:
      return {
        ttl: 3,
        gravityScale: 1,
        radius: 5,
        explosionRadius: 85,
        explosionKind: "frag",
        color: "#34302b",
      };
    case 3:
      return {
        ttl: 7,
        gravityScale: 1,
        radius: 2,
        explosionRadius: 0,
        color: "#f4da93",
      };
    case 4:
      return {
        ttl: 7,
        gravityScale: 1,
        radius: 6,
        explosionRadius: 64,
        explosionKind: "m79",
        color: "#ffb14a",
      };
    case 12:
      return {
        ttl: 7,
        gravityScale: 1,
        radius: 6,
        explosionRadius: 64,
        explosionKind: "law",
        color: "#ffb14a",
      };
    case 10:
      return {
        ttl: 3,
        gravityScale: 1,
        radius: 4,
        explosionRadius: 35,
        explosionKind: "cluster",
        color: "#34302b",
      };
    case 5:
    case 8:
      return {
        ttl: weapon.bulletStyle === 8 ? 7 : 0.5,
        // FLAME applies -0.15 Y force against BulletParts gravity 0.135.
        gravityScale: weapon.bulletStyle === 8 ? 1 : -1 / 9,
        radius: weapon.bulletStyle === 8 ? 3 : 5,
        explosionRadius: weapon.bulletStyle === 8 ? 64 : 0,
        ...(weapon.bulletStyle === 8 ? { explosionKind: "m79" as const } : {}),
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
        color: "#f8f8f8",
      };
    case 7:
      return {
        ttl: 7,
        gravityScale: 1,
        radius: 3,
        explosionRadius: 0,
        color: "#dfc184",
      };
    default:
      return {
        ttl: 7,
        gravityScale: 1,
        radius: 2,
        explosionRadius: 0,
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

/** Sprites.pas HandleSpecialPolyTypes for deadly and regenerating surfaces. */
function applySoldatSpecialPolygonEffect(player: SimPlayer, polygonType: number): void {
  if (
    player.health > 0 &&
    (polygonType === POLY_TYPE_DEADLY || polygonType === POLY_TYPE_BLOODY_DEADLY)
  ) {
    beginPlayerDeath(player);
    return;
  }
  const tick = player.simulationTick ?? 0;
  if (
    player.health > 0 &&
    player.health < SOLDAT_DEFAULT_HEALTH &&
    polygonType === POLY_TYPE_REGENERATES &&
    tick % 12 === 0 &&
    player.lastRegenerationTick !== tick
  ) {
    player.health = Math.min(SOLDAT_DEFAULT_HEALTH, player.health + 2);
    player.lastRegenerationTick = tick;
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
