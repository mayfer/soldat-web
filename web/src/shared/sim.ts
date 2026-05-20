import type { PmsMap, PmsPolygon, Vec2 } from "./pms";
import { heldWeaponMuzzleLocalOffset } from "./weaponGeometry";
import {
  fireIntervalSeconds,
  isMeleeWeapon,
  reloadSeconds,
  type WeaponDefinition,
} from "./weapons";

export type InputState = {
  seq: number;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  jet: boolean;
  fire: boolean;
  weaponIndex: number;
  aimX: number;
  aimY: number;
};

export type SimPlayer = {
  id: string;
  name: string;
  color: string;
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
  wasFiring: boolean;
  fireCooldown: number;
  weaponIndex: number;
  ammoByWeapon: Record<number, number>;
  reloadTimer: number;
  reloadDuration: number;
  reloadWeaponIndex: number | undefined;
  reloadAmmo: number;
  kills: number;
  deaths: number;
  input: InputState;
};

export type SimProjectile = {
  id: number;
  ownerId: string;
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
  explosionRadius: number;
  weaponIndex: number;
  weaponName: string;
  bulletStyle: number;
  color: string;
};

export type ProjectileHit = {
  playerId: string;
  killed: boolean;
  x: number;
  y: number;
};

export const SIM_GRAVITY = 1150;

const GRAVITY = SIM_GRAVITY;
const GROUND_ACCELERATION = 1850;
const AIR_ACCELERATION = 900;
const GROUND_FRICTION = 12;
const GROUND_IDLE_TANGENT_STOP_SPEED = 95;
const GROUND_IDLE_TANGENT_LOCK_DISPLACEMENT = 4;
const GROUND_IDLE_TANGENT_DAMPING = 26;
const MAX_RUN_SPEED = 310;
const JUMP_START_VELOCITY = -330;
const JUMP_SIDE_START_VELOCITY = -300;
const JUMP_SUSTAIN_ACCELERATION = -1850;
const JUMP_SIDE_SUSTAIN_ACCELERATION_X = 1220;
const JUMP_SIDE_SUSTAIN_ACCELERATION_Y = -1550;
const JUMP_VERTICAL_SUSTAIN_SECONDS = 6 / 60;
const JUMP_SIDE_SUSTAIN_SECONDS = 7 / 60;
const JUMP_SIDE_START_BOOST = 72;
const JET_ACCELERATION = -1350;
const JET_TICK_RATE = 60;
const JET_DRAIN_PER_SECOND = JET_TICK_RATE;
const JET_GROUND_REGEN_PER_SECOND = JET_TICK_RATE;
const JET_AIR_REGEN_PER_SECOND = JET_TICK_RATE / 2;
const PLAYER_RADIUS = 14;
const PLAYER_HIT_CENTER_Y = -12;
const PLAYER_MAP_BODY_Y = -4;
const PLAYER_MAP_RADIUS = 3;
const PLAYER_GROUND_SNAP_DISTANCE = 5;
const PLAYER_HEAD_COLLISION_SPEED = 20;
const PLAYER_COLLISION_POINTS = [
  { x: -3.5, y: -12, area: 1 },
  { x: 3.5, y: -12, area: 1 },
  { x: 2, y: 2, area: 0 },
  { x: -2, y: 2, area: 0 },
] as const;
const GRENADE_SURFACE_COEF = 0.88;
const POLY_TYPE_NORMAL = 0;
const POLY_TYPE_ONLY_BULLETS = 1;
const POLY_TYPE_DOESNT = 3;
const POLY_TYPE_ICE = 4;
const POLY_TYPE_BOUNCY = 18;
const POLY_TYPE_BACKGROUND = 24;
const POLY_TYPE_BACKGROUND_TRANSITION = 25;

export function jetFuelLimitForMap(map: Pick<PmsMap, "jetAmount">): number {
  return Math.max(0, Math.floor((119 * map.jetAmount) / 100));
}

export function createEmptyInput(): InputState {
  return {
    seq: 0,
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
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
): SimPlayer {
  const spawn = randomizedSpawn(map);
  return {
    id,
    name,
    color,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    radius: PLAYER_RADIUS,
    health: 100,
    jetFuel: jetFuelLimitForMap(map),
    onGround: false,
    groundNormalX: 0,
    groundNormalY: -1,
    groundPolyType: POLY_TYPE_NORMAL,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: false,
    wasFiring: false,
    fireCooldown: 0,
    weaponIndex,
    ammoByWeapon: {},
    reloadTimer: 0,
    reloadDuration: 0,
    reloadWeaponIndex: undefined,
    reloadAmmo: 0,
    kills: 0,
    deaths: 0,
    input: createEmptyInput(),
  };
}

export function respawnPlayer(player: SimPlayer, map: PmsMap): void {
  const spawn = randomizedSpawn(map);
  player.x = spawn.x;
  player.y = spawn.y;
  player.vx = 0;
  player.vy = 0;
  player.health = 100;
  player.jetFuel = jetFuelLimitForMap(map);
  player.onGround = false;
  player.groundNormalX = 0;
  player.groundNormalY = -1;
  player.groundPolyType = POLY_TYPE_NORMAL;
  player.jumpSustainTimer = 0;
  player.jumpDirection = 0;
  player.wasJumping = false;
  player.wasFiring = false;
  player.fireCooldown = 0;
  player.reloadTimer = 0;
  player.reloadDuration = 0;
  player.reloadWeaponIndex = undefined;
  player.reloadAmmo = 0;
}

export function stepPlayer(player: SimPlayer, map: PmsMap, dt: number): void {
  const input = player.input;
  const horizontal = Number(input.right) - Number(input.left);
  const acceleration = player.onGround ? GROUND_ACCELERATION : AIR_ACCELERATION;
  const startedOnGround = player.onGround;
  const startX = player.x;
  const startY = player.y;

  player.vx += horizontal * acceleration * dt;
  if (horizontal === 0 && player.onGround) {
    const friction = Math.max(0, 1 - GROUND_FRICTION * dt);
    player.vx *= friction;
  }
  player.vx = clamp(player.vx, -MAX_RUN_SPEED, MAX_RUN_SPEED);

  if (input.jump && !player.wasJumping && player.onGround) {
    player.x += player.groundNormalX * 2;
    player.y += player.groundNormalY * 2;
    player.jumpDirection = horizontal < 0 ? -1 : horizontal > 0 ? 1 : 0;
    player.jumpSustainTimer =
      player.jumpDirection === 0 ? JUMP_VERTICAL_SUSTAIN_SECONDS : JUMP_SIDE_SUSTAIN_SECONDS;
    if (player.jumpDirection === 0) {
      player.vy = Math.min(player.vy, JUMP_START_VELOCITY);
    } else {
      player.vx += player.jumpDirection * JUMP_SIDE_START_BOOST;
      player.vy = Math.min(player.vy, JUMP_SIDE_START_VELOCITY);
    }
    player.onGround = false;
  }
  player.wasJumping = input.jump;

  applyJumpSustain(player, horizontal, dt);

  const jetFuelLimit = jetFuelLimitForMap(map);
  if (input.jet && player.jetFuel > 0) {
    player.vy += JET_ACCELERATION * (player.onGround ? 2.25 : 1) * dt;
    player.jetFuel = Math.max(0, player.jetFuel - JET_DRAIN_PER_SECOND * dt);
  } else if (!input.jet && player.jetFuel < jetFuelLimit) {
    const regen = player.onGround ? JET_GROUND_REGEN_PER_SECOND : JET_AIR_REGEN_PER_SECOND;
    player.jetFuel = Math.min(jetFuelLimit, player.jetFuel + regen * dt);
  }

  player.vy += GRAVITY * dt;
  player.vy = clamp(player.vy, -700, 900);
  const movementSteps = clamp(
    Math.ceil(Math.hypot(player.vx * dt, player.vy * dt) / (player.radius * 0.9)),
    1,
    3,
  );
  const stepDt = dt / movementSteps;
  for (let i = 0; i < movementSteps; i += 1) {
    player.x += player.vx * stepDt;
    player.y += player.vy * stepDt;
    resolvePlayerCollision(player, map);
  }
  stabilizeIdleGroundContact(player, startX, startY, startedOnGround, horizontal, dt);

  player.fireCooldown = Math.max(0, player.fireCooldown - dt);
  const wasReloading = player.reloadTimer > 0;
  player.reloadTimer = Math.max(0, player.reloadTimer - dt);
  if (wasReloading && player.reloadTimer === 0) {
    finishReload(player);
  }

  if (player.y > map.bounds.maxY + 400) {
    player.deaths += 1;
    respawnPlayer(player, map);
  }
}

function applyJumpSustain(player: SimPlayer, horizontal: number, dt: number): void {
  if (player.jumpSustainTimer <= 0) {
    return;
  }
  const sustainDt = Math.min(dt, player.jumpSustainTimer);
  const heldJump = player.input.jump;
  if (heldJump) {
    if (player.jumpDirection === 0) {
      player.vy += JUMP_SUSTAIN_ACCELERATION * sustainDt;
    } else if (horizontal === player.jumpDirection) {
      player.vx += player.jumpDirection * JUMP_SIDE_SUSTAIN_ACCELERATION_X * sustainDt;
      player.vy += JUMP_SIDE_SUSTAIN_ACCELERATION_Y * sustainDt;
    }
  }
  player.jumpSustainTimer = heldJump ? Math.max(0, player.jumpSustainTimer - sustainDt) : 0;
  if (player.jumpSustainTimer === 0) {
    player.jumpDirection = 0;
  }
}

export type FireOriginSource = {
  x: number;
  y: number;
  input: Pick<InputState, "aimX" | "aimY">;
};

export function aimDirectionForPlayer(player: FireOriginSource): Vec2 {
  const dx = player.input.aimX - player.x;
  const dy = player.input.aimY - (player.y + PLAYER_HIT_CENTER_Y);
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}

export function fireOriginForPlayer(
  player: FireOriginSource,
  weaponName: string | undefined,
): Vec2 {
  const aim = aimDirectionForPlayer(player);
  const facing = aim.x < 0 ? -1 : 1;
  const localMuzzle = heldWeaponMuzzleLocalOffset(weaponName, {
    x: Math.abs(aim.x),
    y: aim.y,
  });
  return {
    x: player.x + facing * localMuzzle.x,
    y: player.y + localMuzzle.y,
  };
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

export function stepProjectile(
  projectile: SimProjectile,
  map: PmsMap,
  dt: number,
): boolean {
  projectile.ttl -= dt;
  projectile.previousX = projectile.x;
  projectile.previousY = projectile.y;
  projectile.vy += GRAVITY * projectile.gravityScale * dt;
  projectile.x += projectile.vx * dt;
  projectile.y += projectile.vy * dt;

  if (projectile.ttl <= 0) {
    return false;
  }

  for (const polygon of map.polygons) {
    if (!collidesWithPlayer(polygon.type)) {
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
): SimProjectile[] {
  if (owner.fireCooldown > 0 || owner.reloadTimer > 0 || owner.health <= 0) {
    return [];
  }

  const ammoInClip = ensureAmmo(owner, weapon);
  if (ammoInClip <= 0) {
    startReload(owner, weapon);
    return [];
  }

  const aim = aimDirectionForPlayer(owner);
  const pellets = weapon.bulletStyle === 3 ? 6 : 1;
  const projectiles: SimProjectile[] = [];
  const spread = weapon.bulletSpread + movementSpread(owner, weapon);
  const speed = weapon.speed * 60;
  const baseDamage = damageToHealth(weapon) / Math.sqrt(pellets);
  const origin = fireOriginForPlayer(owner, weapon.name);

  owner.fireCooldown = fireIntervalSeconds(weapon);
  owner.ammoByWeapon[weapon.index] = Math.max(0, ammoInClip - 1);
  if (owner.ammoByWeapon[weapon.index] === 0 && weapon.reloadTimeTicks > 3) {
    startReload(owner, weapon);
  }

  for (let i = 0; i < pellets; i += 1) {
    const angle = Math.atan2(aim.y, aim.x) + (Math.random() - 0.5) * spread;
    const sx = Math.cos(angle);
    const sy = Math.sin(angle);
    const style = projectileStyle(weapon);
    projectiles.push({
      id: id + i,
      ownerId: owner.id,
      x: origin.x,
      y: origin.y,
      previousX: origin.x - sx * 4,
      previousY: origin.y - sy * 4,
      vx: owner.vx * weapon.inheritedVelocity + sx * speed,
      vy: owner.vy * weapon.inheritedVelocity + sy * speed,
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

export function damagePlayersFromProjectile(
  projectile: SimProjectile,
  players: Iterable<SimPlayer>,
  map: PmsMap,
): ProjectileHit | undefined {
  for (const player of players) {
    if (player.id === projectile.ownerId || player.health <= 0) {
      continue;
    }
    const distance = distancePointToSegment(
      playerHitCenter(player),
      { x: projectile.previousX, y: projectile.previousY },
      { x: projectile.x, y: projectile.y },
    );
    const hitRadius = projectile.explosionRadius || projectile.radius;
    if (distance > player.radius + hitRadius) {
      continue;
    }

    const falloff = projectile.explosionRadius
      ? 1 - Math.min(0.72, distance / Math.max(1, projectile.explosionRadius))
      : 1;
    player.health -= projectile.damage * falloff;
    if (player.health <= 0) {
      player.deaths += 1;
      const hit: ProjectileHit = {
        playerId: player.id,
        killed: true,
        x: player.x,
        y: player.y + PLAYER_HIT_CENTER_Y,
      };
      respawnPlayer(player, map);
      return hit;
    }
    return {
      playerId: player.id,
      killed: false,
      x: player.x,
      y: player.y + PLAYER_HIT_CENTER_Y,
    };
  }
  return undefined;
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

function chooseSpawn(map: PmsMap): Vec2 {
  const active = map.spawnpoints.filter((spawn) => spawn.active);
  const pool = active.length > 0 ? active : map.spawnpoints;
  if (pool.length > 0) {
    return pool[Math.floor(Math.random() * pool.length)];
  }
  return {
    x: (map.bounds.minX + map.bounds.maxX) / 2,
    y: map.bounds.minY + 100,
  };
}

function randomizedSpawn(map: PmsMap): Vec2 {
  const spawn = chooseSpawn(map);
  return {
    x: spawn.x - 4 + Math.floor(Math.random() * 8),
    y: spawn.y - 4 + Math.floor(Math.random() * 4),
  };
}

type MapCorrection = Vec2 & {
  polygonType: number;
};

type GroundContact = {
  nx: number;
  ny: number;
  polygonType: number;
};

function resolvePlayerCollision(player: SimPlayer, map: PmsMap): void {
  let groundContact: GroundContact | undefined;

  const recordGroundContact = (
    contact: { grounded: boolean; nx: number; ny: number; polygonType: number } | undefined,
  ): void => {
    if (!contact?.grounded) {
      return;
    }
    if (!groundContact || contact.ny < groundContact.ny) {
      groundContact = {
        nx: contact.nx,
        ny: contact.ny,
        polygonType: contact.polygonType,
      };
    }
  };

  for (let iteration = 0; iteration < 3; iteration += 1) {
    for (const probe of PLAYER_COLLISION_POINTS) {
      if (
        probe.area === 1 &&
        player.vy >= 0 &&
        Math.abs(player.vx) < PLAYER_HEAD_COLLISION_SPEED
      ) {
        continue;
      }
      const correction = playerPointMapCorrection(player, map, probe.x, probe.y);
      if (!correction) {
        continue;
      }
      const contact = applyPlayerCorrection(player, correction, probe.area === 0);
      recordGroundContact(contact);
    }

    const bodyCorrection = playerCircleMapCorrection(
      player,
      map,
      0,
      PLAYER_MAP_BODY_Y,
      PLAYER_MAP_RADIUS,
    );
    if (bodyCorrection) {
      const contact = applyPlayerCorrection(player, bodyCorrection, true);
      recordGroundContact(contact);
    }

    const vertexCorrection = playerCircleMapCorrection(player, map, 0, 0, PLAYER_MAP_RADIUS);
    if (vertexCorrection) {
      const contact = applyPlayerCorrection(player, vertexCorrection, true);
      recordGroundContact(contact);
    }
  }

  if (!groundContact && player.vy >= -60) {
    const snap = groundSnap(player, map, PLAYER_GROUND_SNAP_DISTANCE);
    if (snap) {
      player.x += snap.x;
      player.y += snap.y;
      const intoSurface = player.vx * snap.nx + player.vy * snap.ny;
      if (intoSurface < 0) {
        player.vx -= intoSurface * snap.nx;
        player.vy -= intoSurface * snap.ny;
      }
      groundContact = { nx: snap.nx, ny: snap.ny, polygonType: snap.polygonType };
    }
  }

  player.onGround = groundContact !== undefined;
  player.groundNormalX = groundContact?.nx ?? 0;
  player.groundNormalY = groundContact?.ny ?? -1;
  player.groundPolyType = groundContact?.polygonType ?? POLY_TYPE_NORMAL;
}

function groundSnap(
  player: SimPlayer,
  map: PmsMap,
  distance: number,
): { x: number; y: number; nx: number; ny: number; polygonType: number } | undefined {
  let best:
    | { x: number; y: number; nx: number; ny: number; polygonType: number; score: number }
    | undefined;
  const footProbes = [
    { x: 2, y: 2 },
    { x: -2, y: 2 },
  ];

  for (const foot of footProbes) {
    const probe = { x: player.x + foot.x, y: player.y + foot.y + distance };
    for (const polygon of map.polygons) {
      if (!collidesWithPlayer(polygon.type)) {
        continue;
      }
      if (!pointNearBounds(probe.x, probe.y, polygon, 0)) {
        continue;
      }
      const correction = pointTriangleCorrection(probe, polygon);
      if (!correction) {
        continue;
      }
      const length = Math.hypot(correction.x, correction.y) || 1;
      const nx = correction.x / length;
      const ny = correction.y / length;
      if (ny >= -0.38) {
        continue;
      }
      const snapX = correction.x;
      const snapY = distance + correction.y;
      if (snapY < -0.5 || snapY > distance + 0.5) {
        continue;
      }
      const score = Math.abs(snapY) + Math.abs(snapX) * 0.2;
      if (!best || score < best.score) {
        best = { x: snapX, y: snapY, nx, ny, polygonType: polygon.type, score };
      }
    }
  }

  return best;
}

function playerPointMapCorrection(
  player: SimPlayer,
  map: PmsMap,
  offsetX: number,
  offsetY: number,
): MapCorrection | undefined {
  const point = { x: player.x + offsetX, y: player.y + offsetY };
  let best: { correction: MapCorrection; length: number } | undefined;
  for (const polygon of map.polygons) {
    if (!collidesWithPlayer(polygon.type)) {
      continue;
    }
    if (!pointNearBounds(point.x, point.y, polygon, 0)) {
      continue;
    }
    const correction = pointTriangleCorrection(point, polygon);
    if (!correction) {
      continue;
    }
    const length = Math.hypot(correction.x, correction.y);
    if (!best || length < best.length) {
      best = { correction: { ...correction, polygonType: polygon.type }, length };
    }
  }
  return best?.correction;
}

function playerCircleMapCorrection(
  player: SimPlayer,
  map: PmsMap,
  offsetX: number,
  offsetY: number,
  radius: number,
): MapCorrection | undefined {
  const center = { x: player.x + offsetX, y: player.y + offsetY };
  let best: { correction: MapCorrection; length: number } | undefined;
  for (const polygon of map.polygons) {
    if (!collidesWithPlayer(polygon.type)) {
      continue;
    }
    if (!circleNearBounds(center.x, center.y, radius, polygon)) {
      continue;
    }
    const correction = circleTriangleCorrection(center, radius, polygon);
    if (!correction) {
      continue;
    }
    const length = Math.hypot(correction.x, correction.y);
    if (!best || length < best.length) {
      best = { correction: { ...correction, polygonType: polygon.type }, length };
    }
  }
  return best?.correction;
}

function applyPlayerCorrection(
  player: SimPlayer,
  correction: MapCorrection,
  canGround: boolean,
): { grounded: boolean; nx: number; ny: number; polygonType: number } | undefined {
  player.x += correction.x;
  player.y += correction.y;

  const length = Math.hypot(correction.x, correction.y) || 1;
  const nx = correction.x / length;
  const ny = correction.y / length;
  const intoSurface = player.vx * nx + player.vy * ny;
  if (intoSurface < 0) {
    player.vx -= intoSurface * nx;
    player.vy -= intoSurface * ny;
  }
  return { grounded: canGround && ny < -0.38, nx, ny, polygonType: correction.polygonType };
}

function stabilizeIdleGroundContact(
  player: SimPlayer,
  startX: number,
  startY: number,
  startedOnGround: boolean,
  horizontal: number,
  dt: number,
): void {
  if (
    !startedOnGround ||
    !player.onGround ||
    horizontal !== 0 ||
    player.input.jump ||
    player.input.jet ||
    player.groundPolyType === POLY_TYPE_ICE ||
    player.groundPolyType === POLY_TYPE_BOUNCY
  ) {
    return;
  }

  const tangentX = -player.groundNormalY;
  const tangentY = player.groundNormalX;
  const tangentSpeed = player.vx * tangentX + player.vy * tangentY;
  const normalSpeed = player.vx * player.groundNormalX + player.vy * player.groundNormalY;
  const tangentDisplacement = (player.x - startX) * tangentX + (player.y - startY) * tangentY;

  if (
    Math.abs(tangentSpeed) <= GROUND_IDLE_TANGENT_STOP_SPEED &&
    Math.abs(tangentDisplacement) <= GROUND_IDLE_TANGENT_LOCK_DISPLACEMENT
  ) {
    player.x -= tangentX * tangentDisplacement;
    player.y -= tangentY * tangentDisplacement;
    player.vx = 0;
    player.vy = 0;
    return;
  }

  const damping = Math.max(0, 1 - GROUND_IDLE_TANGENT_DAMPING * dt);
  const dampedTangentSpeed = tangentSpeed * damping;
  const outwardNormalSpeed = Math.max(0, normalSpeed);
  player.vx = tangentX * dampedTangentSpeed + player.groundNormalX * outwardNormalSpeed;
  player.vy = tangentY * dampedTangentSpeed + player.groundNormalY * outwardNormalSpeed;
}

function pointTriangleCorrection(point: Vec2, polygon: PmsPolygon): Vec2 | undefined {
  if (!pointInTriangle(point, polygon)) {
    return undefined;
  }

  const vertices = polygon.vertices;
  let closest: Vec2 = vertices[0];
  let closestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < 3; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % 3];
    const candidate = closestPointOnSegment(point, a, b);
    const distance = squaredDistance(point, candidate);
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = candidate;
    }
  }

  const dx = closest.x - point.x;
  const dy = closest.y - point.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: (dx / length) * (Math.sqrt(closestDistance) + 0.02),
    y: (dy / length) * (Math.sqrt(closestDistance) + 0.02),
  };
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

function circleNearBounds(x: number, y: number, radius: number, polygon: PmsPolygon): boolean {
  return pointNearBounds(x, y, polygon, radius);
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
