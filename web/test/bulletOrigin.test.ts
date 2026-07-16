import { beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  SOLDAT_ANIMATION_POA_FILES,
  composeGostekSkeleton,
  gostekFireGeometry,
  gostekPositionForLegsAnimation,
  type GostekAnimationLibrary,
} from "../src/shared/gostek";
import { parsePoaAnimation } from "../src/shared/po";
import type { PmsMap } from "../src/shared/pms";
import {
  createPlayer,
  playerFireGeometry,
  spawnProjectile,
  stepPlayer,
  stepProjectile,
  type SimPlayer,
} from "../src/shared/sim";
import {
  heldWeaponDrawRecord,
  weaponFireDrawRecord,
} from "../src/shared/weaponGeometry";
import type { WeaponDefinition } from "../src/shared/weapons";

const animationsRoot = resolve(import.meta.dir, "../../soldat-base-master/shared/anims");
let animations: GostekAnimationLibrary;

beforeAll(async () => {
  const entries = await Promise.all(
    Object.entries(SOLDAT_ANIMATION_POA_FILES).map(async ([name, file]) => [
      name,
      parsePoaAnimation(await Bun.file(resolve(animationsRoot, file)).text()),
    ]),
  );
  animations = Object.fromEntries(entries) as GostekAnimationLibrary;
});

describe("source firearm origin", () => {
  test("uses Skeleton.Pos[15] minus four cursor-direction units and two Y units", () => {
    const player = sourcePlayer();
    const poseInput = poseInputFor(player);
    const pose = composeGostekSkeleton(poseInput, animations);
    const point15 = pose.points[14];
    const dx = player.input.aimX - point15.x;
    const dy = player.input.aimY - point15.y;
    const length = Math.hypot(dx, dy);
    const expectedDirection = {
      x: Math.fround(dx / length),
      y: Math.fround(dy / length),
    };

    const geometry = playerFireGeometry(player, animations);

    expect(geometry.point15.x).toBe(Math.fround(point15.x));
    expect(geometry.point15.y).toBe(Math.fround(point15.y));
    expect(geometry.direction.x).toBe(expectedDirection.x);
    expect(geometry.direction.y).toBe(expectedDirection.y);
    expect(geometry.origin.x).toBe(
      Math.fround(geometry.point15.x - geometry.direction.x * 4),
    );
    expect(geometry.origin.y).toBe(
      Math.fround(geometry.point15.y - geometry.direction.y * 4 - 2),
    );
  });

  test("retains the preceding sprite update's point 15 for the next Control/Fire phase", () => {
    const player = sourcePlayer();
    player.vx = 60;
    const before = gostekFireGeometry(poseInputFor(player), animations).hand;

    stepPlayer(player, airMap(), 1 / 60, { gostekAnimations: animations });

    expect(player.firePoint15X).toBe(Math.fround(before.x));
    expect(player.firePoint15Y).toBe(Math.fround(before.y));
    expect(player.retainedPoint15X).not.toBe(player.firePoint15X);
    const fire = playerFireGeometry(player, animations);
    expect(fire.point15).toEqual({
      x: player.firePoint15X!,
      y: player.firePoint15Y!,
    });
  });

  test("applies weapon speed and the Fire-phase inherited player velocity in tick units", () => {
    const player = sourcePlayer();
    player.firePoint15X = 105;
    player.firePoint15Y = 40;
    player.input.aimX = 205;
    player.input.aimY = 40;
    player.fireVelocityX = 120;
    player.fireVelocityY = 60;
    player.ammoByWeapon[2] = 30;

    const [projectile] = spawnProjectile(17, player, ak74(), animations, airMap());

    expect(projectile.x).toBe(101);
    expect(projectile.y).toBe(38);
    expect(projectile.previousX).toBe(projectile.x);
    expect(projectile.previousY).toBe(projectile.y);
    expect(projectile.vx).toBe(19 * 60);
    expect(projectile.vy).toBe(0.5 * 60);
  });

  test("moves a bullet origin down 2.5 units when native CollisionTest starts inside terrain", () => {
    const player = sourcePlayer();
    player.firePoint15X = 105;
    player.firePoint15Y = 40;
    player.input.aimX = 205;
    player.input.aimY = 40;

    const geometry = playerFireGeometry(player, animations, originCollisionMap());

    expect(geometry.origin).toEqual({ x: 101, y: 40.5 });
  });

  test("uses retained hands direction for knife-style Chainsaw fire", () => {
    const player = sourcePlayer();
    player.firePoint15X = 105;
    player.firePoint15Y = 40;
    player.firePoint16X = 98;
    player.firePoint16Y = 40;
    player.input.aimX = -500;
    player.input.aimY = 40;
    player.ammoByWeapon[12] = 200;
    const chainsaw = {
      ...ak74(),
      index: 12,
      id: "chainsaw",
      name: "Chainsaw",
      speed: 2,
      bulletStyle: 11,
      inheritedVelocity: 0,
    };

    const [projectile] = spawnProjectile(21, player, chainsaw, animations, airMap());

    // Base a = Pos15 - hands*4, then Chainsaw advances a by b*2.
    expect(projectile.x).toBe(105);
    expect(projectile.y).toBe(38);
  });

  test("attaches the held weapon to native points 16→15 with mirrored pivot Y", () => {
    const player = sourcePlayer();
    const pose = composeGostekSkeleton(poseInputFor(player), animations);
    const point16 = pose.points[15];
    const point15 = pose.points[14];
    const right = heldWeaponDrawRecord("Ak-74", pose, 1)!;
    const left = heldWeaponDrawRecord("HK MP5", pose, -1)!;
    const knife = heldWeaponDrawRecord("Combat Knife", pose, 1)!;

    expect(right.x).toBe(point16.x);
    expect(right.y).toBe(point16.y + 1);
    expect(right.rotation).toBe(
      Math.atan2(point15.y - point16.y, point15.x - point16.x),
    );
    expect(right.pivotX).toBe(0.15);
    expect(right.pivotY).toBe(0.5);
    expect(left.pivotY).toBeCloseTo(0.4, 12);
    expect(left.flipped).toBe(true);
    expect(knife.rotation).toBe(
      Math.atan2(
        pose.points[19].y - point16.y,
        pose.points[19].x - point16.x,
      ),
    );
  });

  test("renders NOWEAPON/Punch as empty hands after throwing a knife", () => {
    const player = sourcePlayer();
    const pose = composeGostekSkeleton(poseInputFor(player), animations);
    expect(heldWeaponDrawRecord("Punch", pose, 1)).toBeUndefined();
  });

  test("advances a newly created local bullet through its native creation tick", () => {
    const player = sourcePlayer();
    player.firePoint15X = 105;
    player.firePoint15Y = 40;
    player.input.aimX = 205;
    player.input.aimY = 40;
    player.ammoByWeapon[2] = 30;
    const [projectile] = spawnProjectile(30, player, ak74(), animations, airMap());
    const start = { x: projectile.x, y: projectile.y };

    expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);

    expect(projectile.previousX).toBe(start.x);
    expect(projectile.previousY).toBe(start.y);
    expect(projectile.x).toBeCloseTo(start.x + projectile.collisionVX! / 60, 6);
    expect(projectile.vx).toBeCloseTo(projectile.collisionVX! * 0.99, 4);
  });

  test("uses the same networked spread seed on prediction and authority", () => {
    const predictedPlayer = sourcePlayer();
    const authoritativePlayer = sourcePlayer();
    const spreadWeapon = { ...ak74(), bulletSpread: 0.35 };

    const [predicted] = spawnProjectile(
      1,
      predictedPlayer,
      spreadWeapon,
      animations,
      airMap(),
      77,
    );
    const [authoritative] = spawnProjectile(
      900,
      authoritativePlayer,
      spreadWeapon,
      animations,
      airMap(),
      77,
    );

    expect(predicted.fireId).toBe(77);
    expect(predicted.pelletIndex).toBe(0);
    expect(predicted.vx).toBe(authoritative.vx);
    expect(predicted.vy).toBe(authoritative.vy);
  });

  test("draws the one-tick AK fire bitmap at points 16→15 with its native pivot", () => {
    const point15 = { x: 108, y: 47 };
    const point16 = { x: 101, y: 50 };

    expect(weaponFireDrawRecord("Ak-74", point15, point16, 1)).toEqual({
      x: 101,
      y: 51,
      rotation: Math.atan2(-3, 7),
      pivotX: -0.37,
      pivotY: 0.8,
      scaleY: 1,
    });
    expect(weaponFireDrawRecord("Ak-74", point15, point16, -1)?.scaleY).toBe(-1);
    expect(weaponFireDrawRecord("Combat Knife", point15, point16, 1)).toBeUndefined();
  });
});

function sourcePlayer(): SimPlayer {
  const player = createPlayer("owner", "Owner", "#fff", airMap(), 2);
  player.x = 100;
  player.y = 50;
  player.direction = 1;
  player.input.aimX = 300;
  player.input.aimY = 35;
  player.onGround = true;
  return player;
}

function poseInputFor(player: SimPlayer) {
  return {
    origin: { x: player.x, y: player.y },
    aim: { x: player.input.aimX, y: player.input.aimY },
    direction: player.direction ?? 1,
    position: gostekPositionForLegsAnimation(player.legsAnimation),
    legs: { animation: player.legsAnimation, frame: player.legsFrame },
    body: { animation: player.bodyAnimation, frame: player.bodyFrame },
  } as const;
}

function ak74(): WeaponDefinition {
  return {
    index: 2,
    id: "ak-74",
    name: "Ak-74",
    damage: 100,
    fireIntervalTicks: 10,
    ammo: 30,
    reloadTimeTicks: 120,
    speed: 18,
    bulletStyle: 1,
    startUpTimeTicks: 0,
    bink: 0,
    movementAcc: 0,
    bulletSpread: 0,
    recoil: 0,
    push: 0,
    inheritedVelocity: 0.5,
    modifierHead: 1,
    modifierChest: 1,
    modifierLegs: 1,
    fireMode: 0,
  };
}

function airMap(): PmsMap {
  return {
    version: 1,
    name: "air",
    texture: "default.png",
    backgroundTop: { r: 0, g: 0, b: 0, a: 255 },
    backgroundBottom: { r: 0, g: 0, b: 0, a: 255 },
    jetAmount: 100,
    grenades: 0,
    medikits: 0,
    weather: 0,
    steps: 0,
    randomId: 0,
    polygons: [],
    sectorsDivision: 2_000_000,
    sectorsNum: 1,
    sectors: Array.from({ length: 9 }, (_, index) => ({
      x: Math.floor(index / 3) - 1,
      y: (index % 3) - 1,
      polygons: [],
    })),
    scenery: [],
    props: [],
    colliders: [],
    spawnpoints: [{ active: true, x: 0, y: 0, team: 0 }],
    waypoints: [],
    bounds: {
      minX: -1_000_000,
      minY: -1_000_000,
      maxX: 1_000_000,
      maxY: 1_000_000,
    },
    bytesRead: 0,
    trailingBytes: 0,
    byteLength: 0,
  };
}

function originCollisionMap(): PmsMap {
  const map = airMap();
  const vertices = [
    { x: 90, y: 30 },
    { x: 115, y: 30 },
    { x: 100, y: 55 },
  ].map((point) => ({
    ...point,
    z: 0,
    rhw: 1,
    color: { r: 255, g: 255, b: 255, a: 255 },
    tu: 0,
    tv: 0,
  })) as [
    PmsMap["polygons"][number]["vertices"][number],
    PmsMap["polygons"][number]["vertices"][number],
    PmsMap["polygons"][number]["vertices"][number],
  ];
  map.polygons = [
    {
      vertices,
      normals: [
        { x: 0, y: 1, z: 0 },
        { x: -1, y: -1, z: 0 },
        { x: 1, y: -1, z: 0 },
      ],
      type: 0,
      bounds: { minX: 90, minY: 30, maxX: 115, maxY: 55 },
    },
  ];
  map.sectors[4].polygons = [1];
  return map;
}
