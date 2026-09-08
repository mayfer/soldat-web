import { describe, expect, test } from "bun:test";
import type { PmsMap, PmsPolygon, PmsVertex, Rgba } from "../src/shared/pms";
import {
  advanceRespawnCounter,
  beginManualReload,
  canBeginWeaponThrow,
  completeGrenadeThrow,
  createEmptyInput,
  createPlayer,
  damagePlayersFromProjectile,
  damagePlayersFromExplosion,
  extrapolatePlayerEulerPosition,
  initializeCombatKnifePickup,
  interpolateSoldatAnimationPhase,
  jetFuelLimitForMap,
  projectileExplosionPosition,
  projectileMapCollisionAgeTicks,
  resolveConflictingActionInput,
  respawnPlayer,
  SOLDAT_BULLET_GRAVITY_TICK,
  SOLDAT_DEFAULT_HEALTH,
  soldatClosestPerpendicular,
  soldatLineCircleCollision,
  spawnFragGrenade,
  spawnMeleeProjectile,
  stepProjectile,
  stepPlayer,
  stepThrownKnifeTick,
  stepWeaponPickup,
  weaponPickupTouchesPlayer,
  type SimPlayer,
  type SimProjectile,
  type SimWeaponPickup,
} from "../src/shared/sim";
import type { GostekAnimationLibrary } from "../src/shared/gostek";
import type { WeaponDefinition } from "../src/shared/weapons";
import { PlayerInputQueue, inputMessageWithHistory } from "../src/shared/inputStream";

describe("player movement simulation", () => {
  test("starts a native manual reload from partial or empty ammo", () => {
    const weapon: WeaponDefinition = {
      ...combatKnife(),
      index: 2,
      id: "ak-74",
      name: "Ak-74",
      ammo: 40,
      reloadTimeTicks: 150,
      bulletStyle: 1,
    };
    const partial = testPlayer(0, 0);
    partial.ammoByWeapon[weapon.index] = 17;
    expect(beginManualReload(partial, weapon)).toBe(true);
    expect(partial.ammoByWeapon[weapon.index]).toBe(0);
    expect(partial.reloadTimer).toBe(2.5);
    expect(partial.reloadWeaponIndex).toBe(weapon.index);
    expect(beginManualReload(partial, weapon)).toBe(false);

    const empty = testPlayer(0, 0);
    empty.ammoByWeapon[weapon.index] = 0;
    expect(beginManualReload(empty, weapon)).toBe(true);

    const full = testPlayer(0, 0);
    full.ammoByWeapon[weapon.index] = weapon.ammo;
    expect(beginManualReload(full, weapon)).toBe(false);

    const spas: WeaponDefinition = {
      ...weapon,
      index: 4,
      id: "spas-12",
      name: "Spas-12",
      ammo: 7,
      reloadTimeTicks: 175,
      bulletStyle: 3,
    };
    const shotgunner = testPlayer(0, 0);
    shotgunner.ammoByWeapon[spas.index] = 2;
    expect(beginManualReload(shotgunner, spas)).toBe(true);
    expect(shotgunner.ammoByWeapon[spas.index]).toBe(2);
    stepPlayer(shotgunner, airMap(), 26 / 60);
    expect(shotgunner.ammoByWeapon[spas.index]).toBe(3);
    expect(shotgunner.reloadTimer).toBeCloseTo(26 / 60, 8);
    stepPlayer(shotgunner, airMap(), 4 * 26 / 60);
    expect(shotgunner.ammoByWeapon[spas.index]).toBe(7);
    expect(shotgunner.reloadTimer).toBe(0);
  });

  test("arms and releases the stock E-key frag grenade on Throw frame 15", () => {
    const player = testPlayer(0, 0);
    player.retainedPoint15X = 0;
    player.retainedPoint15Y = 0;
    player.input.aimX = 100;
    player.input.aimY = 0;
    player.input.grenade = true;

    for (let tick = 0; tick < 14; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player).toMatchObject({ bodyAnimation: "throw", bodyFrame: 15 });

    player.input.grenade = false;
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.grenadeThrowTick).toBe(player.simulationTick);
    expect(player.grenadeThrowFrame).toBe(15);

    const grenade = spawnFragGrenade(90, player, fragGrenade(), airMap());
    expect(grenade).toMatchObject({
      id: 90,
      ownerId: player.id,
      fireId: 0,
      bulletStyle: 2,
      explosionKind: "frag",
      ttl: 3,
    });
    expect(grenade!.vx).toBeGreaterThan(0);
    expect(grenade!.x).toBeGreaterThan(0);
  });

  test("finishes a quick E tap at the first native grenade release frame", () => {
    const player = testPlayer(0, 0);
    player.retainedPoint15X = 0;
    player.retainedPoint15Y = 0;
    player.input.aimX = 100;
    player.input.aimY = 0;
    player.input.grenade = true;
    stepPlayer(player, airMap(), 1 / 60);
    player.input.grenade = false;

    for (let tick = 0; tick < 20; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
      if (player.grenadeThrowTick === player.simulationTick) break;
    }

    expect(player.grenadeThrowFrame).toBe(15);
    expect(player.bodyAnimation).toBe("throw");
    const grenade = spawnFragGrenade(91, player, fragGrenade(), airMap());
    expect(grenade).toBeDefined();
    completeGrenadeThrow(player);
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.grenadeThrowTick).not.toBe(player.simulationTick);
    expect(player.bodyAnimation).toBe("throw");
  });

  test("uses native action priority and displaces a previously held action", () => {
    const history: Pick<
      SimPlayer,
      "wasThrowingGrenade" | "wasThrowingWeapon" | "wasReloadingWeapon"
    > = {};
    const fresh = resolveConflictingActionInput(history, {
      ...createEmptyInput(),
      grenade: true,
      throwWeapon: true,
      reload: true,
    });
    expect(fresh).toMatchObject({ grenade: true, throwWeapon: false, reload: false });
    expect(history).toEqual({});

    resolveConflictingActionInput(history, {
      ...createEmptyInput(),
      grenade: true,
    });
    const replacesHeldGrenade = resolveConflictingActionInput(history, {
      ...createEmptyInput(),
      grenade: true,
      reload: true,
    });
    expect(replacesHeldGrenade).toMatchObject({ grenade: false, reload: true });
    expect(history.wasThrowingGrenade).toBe(true);
    expect(resolveConflictingActionInput(history, {
      ...createEmptyInput(),
      grenade: true,
      reload: true,
    })).toMatchObject({ grenade: false, reload: true });

    const reloadHistory = { wasReloadingWeapon: true };
    expect(resolveConflictingActionInput(reloadHistory, {
      ...createEmptyInput(),
      grenade: true,
      reload: true,
    })).toMatchObject({ grenade: true, reload: false });
  });

  test("uses current native bullet speed and body modifier for firearm damage", () => {
    const player = testPlayer(17, 23);
    const projectile: SimProjectile = {
      id: 1,
      ownerId: "enemy",
      fireId: 1,
      pelletIndex: 0,
      x: 22,
      y: 11,
      previousX: 12,
      previousY: 11,
      vx: 24 * 60,
      vy: 0,
      ttl: 7,
      gravityScale: 0,
      radius: 2,
      damage: 0,
      hitMultiply: 1.11,
      modifierHead: 1.1,
      modifierChest: 0.95,
      modifierLegs: 0.85,
      explosionRadius: 0,
      weaponIndex: 2,
      weaponName: "Ak-74",
      bulletStyle: 1,
      color: "#fff",
    };

    const hit = damagePlayersFromProjectile(projectile, [player], airMap());

    expect(hit).toMatchObject({ damaged: true, bodyPart: 6 });
    expect(player.health).toBeCloseTo(150 - 24 * 1.11 * 0.95, 5);
  });

  test("applies one explosion to every nearby player, including its owner", () => {
    const owner = testPlayer(30, 0);
    owner.id = "owner";
    const enemy = testPlayer(1, 0);
    enemy.id = "enemy";
    const far = testPlayer(100, 0);
    far.id = "far";
    const projectile: SimProjectile = {
      id: 1,
      ownerId: owner.id,
      fireId: 1,
      pelletIndex: 0,
      x: 0,
      y: -14,
      previousX: 0,
      previousY: -14,
      vx: 0,
      vy: 0,
      ttl: 0,
      gravityScale: 0,
      radius: 5,
      damage: 0,
      modifierHead: 1,
      modifierChest: 1,
      modifierLegs: 1,
      explosionRadius: 85,
      explosionKind: "frag",
      weaponIndex: 15,
      weaponName: "Grenade",
      bulletStyle: 2,
      color: "#fff",
    };

    const hits = damagePlayersFromExplosion(
      projectile,
      [owner, enemy, far],
      (player) => player.id !== owner.id,
    );

    expect(hits.map((hit) => hit.playerId)).toEqual([owner.id, enemy.id]);
    expect(owner.health).toBeLessThan(SOLDAT_DEFAULT_HEALTH);
    expect(enemy.health).toBe(0);
    expect(enemy.deaths).toBe(1);
    expect(far.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(owner.forceX).toBeGreaterThan(0);
    expect(enemy.forceX).toBeGreaterThan(0);
  });

  test("keeps a direct explosive sprite hit at the pre-Euler native Pos", () => {
    const projectile = m79Projectile();
    expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
    expect(projectile.x).toBe(10);

    const target = testPlayer(8, 12);
    target.id = "target";
    expect(damagePlayersFromProjectile(projectile, [target], airMap())).toBeDefined();

    // Bullets.pas calls Hit(EXPLODE) before assigning the circle contact Pos.
    expect(projectileExplosionPosition(projectile)).toEqual({ x: 0, y: 0 });
  });

  test("explodes collider hits at the unchanged native tick start", () => {
    const projectile = m79Projectile();
    const map = {
      ...airMap(),
      colliders: [{ active: true, x: 5, y: 0, radius: 1.7 }],
    };

    expect(stepProjectile(projectile, map, 1 / 60)).toBe(false);
    expect(projectile.x).toBeCloseTo(4, 5);
    expect(projectileExplosionPosition(projectile)).toEqual({ x: 0, y: 0 });
  });

  test("uses the source sampled map Pos minus a full velocity for M79 blasts", () => {
    const projectile = m79Projectile();
    const map = {
      ...airMap(),
      polygons: [polygon([
        vertex(4, -100),
        vertex(100, -100),
        vertex(4, 100),
      ])],
    };

    expect(stepProjectile(projectile, map, 1 / 60)).toBe(false);
    // DetAcc=4 samples x=0, 2.5, 5, 7.5. Native Hit runs at 5 - 10.
    expect(projectile.x).toBe(5);
    expect(projectileExplosionPosition(projectile)).toEqual({ x: -5, y: 0 });
  });

  test("explodes a terminal timeout before the native Euler move", () => {
    const projectile = m79Projectile();
    projectile.x = 3;
    projectile.y = 4;
    projectile.previousX = 3;
    projectile.previousY = 4;
    projectile.ttl = 1 / 60;

    expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(false);
    expect(projectile.x).toBe(13);
    expect(projectileExplosionPosition(projectile)).toEqual({ x: 3, y: 4 });
  });

  test("damps BulletParts velocity and halves ordinary weapon power past 500 units", () => {
    const projectile: SimProjectile = {
      id: 2,
      ownerId: "owner",
      fireId: 2,
      pelletIndex: 0,
      x: 0,
      y: 0,
      previousX: 0,
      previousY: 0,
      initialX: 0,
      initialY: 0,
      vx: 24 * 60,
      vy: 0,
      ttl: 7,
      gravityScale: 1,
      radius: 2,
      damage: 24 * 1.11,
      hitMultiply: 1.11,
      damageDegradeCount: 0,
      explosionRadius: 0,
      weaponIndex: 2,
      weaponName: "Ak-74",
      bulletStyle: 1,
      color: "#fff",
    };

    for (let tick = 0; tick < 24; tick += 1) {
      expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
    }
    expect(projectile.x).toBeGreaterThan(500);
    expect(projectile.vx).toBeLessThan(24 * 60);
    expect(projectile.hitMultiply).toBeCloseTo(1.11 * 0.5, 6);
    expect(projectile.damageDegradeCount).toBe(1);
  });

  test("uses native ThrowWeapon animation gates", () => {
    const player = testPlayer(0, 0);
    expect(canBeginWeaponThrow(player, "Combat Knife")).toBe(true);
    player.bodyAnimation = "roll";
    expect(canBeginWeaponThrow(player, "Combat Knife")).toBe(false);
    player.bodyAnimation = "rollBack";
    expect(canBeginWeaponThrow(player, "Combat Knife")).toBe(false);
    player.bodyAnimation = "stand";
    expect(canBeginWeaponThrow(player, "Punch")).toBe(false);

    const changing = { health: player.health, bodyAnimation: "change", bodyFrame: 25 };
    expect(canBeginWeaponThrow(changing, "Combat Knife")).toBe(false);
    changing.bodyFrame = 26;
    expect(canBeginWeaponThrow(changing, "Combat Knife")).toBe(true);
  });

  test("plays the native 18-frame Punch body animation for knife fire", () => {
    const player = testPlayer(0, 0);
    player.input.fire = true;

    stepPlayer(player, airMap(), 1 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "punch",
      frame: 2,
    });

    // BodyApplyAnimation does not restart an active Punch. Control waits for
    // frame 11 and has not emitted the strike before that frame is entered.
    stepPlayer(player, airMap(), 9 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "punch",
      frame: 11,
    });
    expect(player.meleeStrikeTick).toBeUndefined();

    // Native creates one bullet on frame 11, increments CurrFrame to 12, and
    // DoAnimation then advances it to 13 at the end of the same update.
    stepPlayer(player, airMap(), 1 / 60, { usesPunchAnimation: true });
    expect(player.meleeStrikeTick).toBe(player.simulationTick);
    expect(player.poseBodyFrame).toBe(12);
    expect(player.bodyFrame).toBe(13);

    stepPlayer(player, airMap(), 5 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "punch",
      frame: 18,
    });

    // Control's general final-frame branch returns to Stand, and another held
    // tick begins the next Punch just as in the native game.
    stepPlayer(player, airMap(), 1 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "stand",
      frame: 1,
    });
    stepPlayer(player, airMap(), 1 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "punch",
      frame: 2,
    });
  });

  test("creates one source-accurate melee hit without ammo, reload, or fire cooldown", () => {
    const player = testPlayer(10, 20);
    player.simulationTick = 11;
    player.meleeStrikeTick = 11;
    player.meleeStrikeX = 8;
    player.meleeStrikeY = 23;
    player.meleeStrikeDirection = -1;
    player.retainedPoint15X = 14;
    player.retainedPoint15Y = 18;
    player.retainedPoint16X = 10;
    player.retainedPoint16Y = 18;
    player.ammoByWeapon[11] = 1;
    const knife = combatKnife();

    const [projectile] = spawnMeleeProjectile(40, player, knife, 7);

    expect(projectile).toMatchObject({
      id: 40,
      fireId: 7,
      x: 8,
      y: 23,
      vy: 0,
      timeoutTicks: 1,
      radius: 7,
      damage: 215,
      meleeSweepStartX: 18,
      meleeSweepStartY: 18,
    });
    expect(projectile.vx).toBeCloseTo(-6, 6);
    expect(player.ammoByWeapon[11]).toBe(1);
    expect(player.fireCooldown).toBe(0);
    expect(player.reloadTimer).toBe(0);
  });

  test("does not use Punch for ordinary firearm input", () => {
    const player = testPlayer(0, 0);
    player.input.fire = true;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.bodyAnimation).toBe("stand");
  });

  test("prefers active neutral spawns and falls back only to active team spawns", () => {
    const originalRandom = Math.random;
    Math.random = () => 0;
    try {
      const neutralMap = {
        ...airMap(),
        spawnpoints: [
          { active: false, x: 100, y: 100, team: 0 },
          { active: true, x: 200, y: 20, team: 1 },
          { active: true, x: 300, y: 40, team: 0 },
        ],
      };
      const neutral = createPlayer("neutral", "Neutral", "#fff", neutralMap);
      expect({ x: neutral.x, y: neutral.y }).toEqual({ x: 296, y: 36 });
      expect(neutral.health).toBe(SOLDAT_DEFAULT_HEALTH);

      const fallbackMap = {
        ...airMap(),
        spawnpoints: [
          { active: false, x: 100, y: 100, team: 0 },
          { active: true, x: 20, y: 20, team: 2 },
          { active: true, x: 40, y: 40, team: 3 },
        ],
      };
      const fallback = createPlayer("fallback", "Fallback", "#fff", fallbackMap);
      expect({ x: fallback.x, y: fallback.y }).toEqual({ x: 16, y: 16 });

      const empty = createPlayer("empty", "Empty", "#fff", {
        ...airMap(),
        spawnpoints: [{ active: false, x: 100, y: 100, team: 0 }],
      });
      expect({ x: empty.x, y: empty.y }).toEqual({ x: 0, y: 0 });
    } finally {
      Math.random = originalRandom;
    }
  });

  test("matches a Parts.pas binary32 Euler/control trace over 120 ticks", () => {
    const player = testPlayer(123.456789, -12.34567);
    player.onGround = false;
    player.vx = 73.25;
    player.vy = -42.875;
    player.forceX = 0.011;
    player.forceY = -0.021;
    player.input.right = true;
    player.input.aimX = 30_000;

    const f32 = Math.fround;
    const gravity = f32(0.06);
    const damping = f32(0.99);
    let x = f32(123.456789);
    let y = f32(-12.34567);
    let velocityX = f32(73.25 / 60);
    let velocityY = f32(-42.875 / 60);
    let forceX = f32(0.011);
    let forceY = f32(-0.021);

    for (let tick = 0; tick < 120; tick += 1) {
      forceY = f32(forceY + gravity);
      velocityX = f32(velocityX + forceX);
      velocityY = f32(velocityY + forceY);
      x = f32(x + velocityX);
      y = f32(y + velocityY);
      velocityX = f32(velocityX * damping);
      velocityY = f32(velocityY * damping);
      forceX = f32(0.03); // airborne Control.Right queues FLYSPEED
      forceY = 0;
    }

    stepPlayer(player, airMap(), 120 / 60);

    expect(player.x).toBe(x);
    expect(player.y).toBe(y);
    expect(player.vx).toBe(velocityX * 60);
    expect(player.vy).toBe(velocityY * 60);
    expect(player.forceX).toBe(f32(0.03));

    // A binary64-only integration visibly diverges over the same trace.
    let doubleY = -12.34567;
    let doubleVelocityY = -42.875 / 60;
    let doubleForceY = -0.021;
    for (let tick = 0; tick < 120; tick += 1) {
      doubleVelocityY += doubleForceY + 0.06;
      doubleY += doubleVelocityY;
      doubleVelocityY *= 0.99;
      doubleForceY = 0;
    }
    expect(Math.abs(player.y - doubleY)).toBeGreaterThan(0.00001);
  });

  test("extrapolates only the visual position toward the next Euler tick", () => {
    const player = testPlayer(10, 20);
    player.vx = 60;
    player.vy = -30;
    player.forceX = 0.2;
    player.forceY = -0.1;

    expect(extrapolatePlayerEulerPosition(player, 0)).toEqual({ x: 10, y: 20 });
    const halfway = extrapolatePlayerEulerPosition(player, 0.5);
    expect(halfway.x).toBeCloseTo(10.6, 10);
    expect(halfway.y).toBeCloseTo(19.73, 8);
    expect({ x: player.x, y: player.y }).toEqual({ x: 10, y: 20 });
  });

  test("uses the native stationary anti-slide branch on ordinary slopes", () => {
    const player = testPlayer(0, 39);
    const map = slopeMap();

    for (let i = 0; i < 180; i += 1) {
      stepPlayer(player, map, 1 / 60);
    }

    expect(player.onGround).toBe(true);
    const settled = { x: player.x, y: player.y };
    for (let i = 0; i < 600; i += 1) {
      stepPlayer(player, map, 1 / 60);
    }

    expect({ x: player.x, y: player.y }).toEqual(settled);
    expect(player.vx).toBe(0);
    expect(player.vy).toBe(0);
    expect(player.forceY).toBe(Math.fround(-Math.fround(0.06)));
  });

  test("still allows deliberate movement on slopes", () => {
    const player = testPlayer(0, 39);
    const map = slopeMap();
    player.input.right = true;

    for (let i = 0; i < 30; i += 1) {
      stepPlayer(player, map, 1 / 60);
    }

    expect(player.x).toBeGreaterThan(20);
  });

  test("preserves chained uphill jumps into flight when inputs arrive in bursts", () => {
    const points = [[-1000, 0], [-600, 20], [-300, 100], [0, 140], [300, 220], [600, 260], [1000, 400]];
    const polygons: PmsPolygon[] = [];
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1]!;
      const [x1, y1] = points[i]!;
      polygons.push(polygon([vertex(x0!, y0!), vertex(x1!, y1!), vertex(x1!, 900)]));
      polygons.push(polygon([vertex(x0!, y0!), vertex(x1!, 900), vertex(x0!, 900)]));
    }
    const map = {
      ...slopeMap(), polygons,
      sectorsDivision: 2000,
      sectors: testSectors(polygons.map((_, i) => i + 1)),
    };
    const direct = testPlayer(450, 238);
    direct.direction = -1;
    direct.input.aimX = -1500;
    for (let tick = 0; tick < 30; tick++) stepPlayer(direct, map, 1 / 60);
    const received = structuredClone(direct);
    const queue = new PlayerInputQueue();
    const samples = [];
    let jumps = 0;
    for (let tick = 0; tick < 180; tick++) {
      const sample = {
        ...createEmptyInput(), seq: tick + 1, left: true,
        jump: tick < 140 && tick % 20 < 10, jet: tick >= 140,
        aimX: -1500, aimY: 0,
      };
      const wasJumping = direct.legsAnimation === "jumpSide";
      direct.input = { ...sample };
      stepPlayer(direct, map, 1 / 60);
      if (!wasJumping && direct.legsAnimation === "jumpSide") jumps++;
      samples.push(sample);
      if (samples.length % 3 === 0) {
        // Two missing datagrams followed by a burst containing their history.
        const packet = inputMessageWithHistory(sample, samples.slice(-3, -1));
        for (const input of [...(packet.previousInputs ?? []), packet.input]) {
          queue.push(input, received.input.seq);
        }
        for (let step = 0; step < 3; step++) {
          received.input = queue.shift()!;
          stepPlayer(received, map, 1 / 60);
        }
        expect(received).toEqual(direct);
      }
    }
    expect(jumps).toBeGreaterThanOrEqual(3);
    expect(direct.x).toBeLessThan(0);
    expect(direct.y).toBeLessThan(140);
    expect(direct.vx).toBeLessThan(-120);
    expect(direct.vy).toBeLessThan(0);
    expect(direct.onGround).toBe(false);
    expect(direct.jetFuel).toBeLessThan(200);
  });

  test("consults only the native sector candidate list for player probes", () => {
    const included = testPlayer(0, -2);
    const omitted = testPlayer(0, -2);

    stepPlayer(included, flatMap(0, [1]), 1 / 60);
    stepPlayer(omitted, flatMap(0, []), 1 / 60);

    expect(included.onGround).toBe(true);
    expect(included.y).toBe(Math.fround(Math.fround(-2) + Math.fround(0.06)));
    expect(included.vy).toBeCloseTo(0, 10);
    expect(included.forceY).toBe(Math.fround(-Math.fround(0.06)));
    expect(included.groundNormalX).toBeCloseTo(0, 10);
    expect(included.groundNormalY).toBeCloseTo(-1, 10);

    expect(omitted.onGround).toBe(false);
    expect(omitted.y).toBeCloseTo(-1.94, 6);
    expect(omitted.vy).toBeCloseTo(0.0594 * 60, 6);
    expect(omitted.forceY).toBe(0);
  });

  test("uses PolyMap's infinite-edge ClosestPerpendicular distances", () => {
    const triangle = polygon([vertex(0, 0), vertex(10, 0), vertex(0, 10)]);
    const closest = soldatClosestPerpendicular(triangle, { x: 20, y: 1 });

    expect(closest.edge).toBe(0);
    expect(closest.distance).toBeCloseTo(1, 10);
    expect(closest.normal.x).toBeCloseTo(0, 10);
    expect(closest.normal.y).toBeCloseTo(1, 10);
    // A clamped AB segment would instead return distance sqrt(101) to B.
    expect(closest.distance).toBeLessThan(Math.sqrt(101));
  });

  test("uses the raw third-normal length as native bounciness", () => {
    const player = testPlayer(0, -3);
    player.vy = 60;

    stepPlayer(player, flatMap(18, [1], 1.5), 1 / 60);

    expect(player.onGround).toBe(true);
    expect(player.y).toBeCloseTo(-1.94, 6);
    expect(player.vy).toBeCloseTo(-0.5247 * 60, 5);
    expect(player.forceY).toBeCloseTo(-0.06, 6);
    expect(player.groundPolyType).toBe(18);
  });

  test("keeps current pass-through semantics for background polygon kinds", () => {
    for (const polygonType of [24, 25]) {
      const player = testPlayer(0, -2);
      stepPlayer(player, flatMap(polygonType, [1]), 1 / 60);

      expect(player.onGround).toBe(false);
      expect(player.y).toBeCloseTo(-1.94, 6);
      expect(player.vy).toBeCloseTo(0.0594 * 60, 6);
    }
  });

  test("uses Soldat's map jet quickfix for maximum fuel", () => {
    expect(jetFuelLimitForMap(slopeMap())).toBe(238);
  });

  test("regenerates airborne jets by one only on even source ticks", () => {
    const airborne = testPlayer(0, 0);
    airborne.jetFuel = 100;
    airborne.onGround = false;

    stepPlayer(airborne, airMap(), 1 / 60);
    expect(airborne.jetFuel).toBe(100);

    stepPlayer(airborne, airMap(), 1 / 60);
    expect(airborne.jetFuel).toBe(101);

    stepPlayer(airborne, airMap(), 1 / 60);
    expect(airborne.jetFuel).toBe(101);

    stepPlayer(airborne, airMap(), 1 / 60);
    expect(airborne.jetFuel).toBe(102);
  });

  test("skips controls and jet recharge after the native input timeout", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.jetFuel = 100;
    player.input.right = true;

    stepPlayer(player, airMap(), 1 / 60, { controlsEnabled: false });

    expect(player.forceX).toBe(0);
    expect(player.jetFuel).toBe(100);
  });

  test("does not regenerate empty jets while the jet key is held", () => {
    const player = testPlayer(0, -180);
    player.jetFuel = 0;
    player.onGround = true;
    player.input.jet = true;

    stepPlayer(player, slopeMap(), 1 / 60);

    expect(player.jetFuel).toBe(0);
  });

  test("consumes prior-tick force, moves undamped, then stores damped velocity", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.input.right = true;
    player.input.aimX = 100;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.x).toBeCloseTo(0, 10);
    expect(player.y).toBeCloseTo(0.06, 7);
    expect(player.vx).toBeCloseTo(0, 10);
    expect(player.vy).toBeCloseTo(0.0594 * 60, 6);
    expect(player.forceX).toBeCloseTo(0.03, 7);
    expect(player.forceY).toBe(0);
    expect(player.legsAnimation).toBe("run");
    expect(player.legsFrame).toBe(2);

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.x).toBeCloseTo(0.03, 7);
    expect(player.y).toBeCloseTo(0.1794, 6);
    expect(player.vx).toBeCloseTo(0.0297 * 60, 6);
    expect(player.vy).toBeCloseTo(0.118206 * 60, 5);
    expect(player.forceX).toBeCloseTo(0.03, 7);
    expect(player.legsFrame).toBe(3);
  });

  test("does not simulate fractional ticks", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;

    stepPlayer(player, airMap(), 1 / 120);

    expect(player.x).toBe(0);
    expect(player.y).toBe(0);
    expect(player.simulationTick).toBe(0);

    stepPlayer(player, airMap(), 1 / 120);

    expect(player.y).toBeCloseTo(0.06, 7);
    expect(player.simulationTick).toBe(1);
    expect(player.simulationAccumulator).toBe(0);
  });

  test("produces the same state at 60 Hz and 144 Hz render cadence", () => {
    const sixtyHertz = testPlayer(0, 0);
    const oneFortyFourHertz = testPlayer(0, 0);
    for (const player of [sixtyHertz, oneFortyFourHertz]) {
      player.onGround = false;
      player.input.right = true;
      player.input.aimX = 100;
    }

    for (let i = 0; i < 60; i += 1) {
      stepPlayer(sixtyHertz, airMap(), 1 / 60);
    }
    for (let i = 0; i < 144; i += 1) {
      stepPlayer(oneFortyFourHertz, airMap(), 1 / 144);
    }

    expect(oneFortyFourHertz.simulationTick).toBe(60);
    expect(oneFortyFourHertz.x).toBeCloseTo(sixtyHertz.x, 10);
    expect(oneFortyFourHertz.y).toBeCloseTo(sixtyHertz.y, 10);
    expect(oneFortyFourHertz.vx).toBeCloseTo(sixtyHertz.vx, 10);
    expect(oneFortyFourHertz.vy).toBeCloseTo(sixtyHertz.vy, 10);
    expect(oneFortyFourHertz.forceX).toBeCloseTo(sixtyHertz.forceX ?? NaN, 10);
    expect(oneFortyFourHertz.legsAnimation).toBe(sixtyHertz.legsAnimation);
    expect(oneFortyFourHertz.legsFrame).toBe(sixtyHertz.legsFrame);
  });

  test("uses six native jump impulses on the lower-latency frames 6 through 11", () => {
    const player = testPlayer(0, 0);
    player.input.jump = true;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("jump");
    expect(player.legsFrame).toBe(2);
    expect(player.forceY).toBe(0);
    expect(player.y).toBeCloseTo(0.06, 7);
    expect(player.vy).toBeCloseTo(0.0594 * 60, 6);

    for (let tick = 2; tick <= 5; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(6);
    expect(player.forceY).toBe(0);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsFrame).toBe(7);
    expect(player.forceY).toBeCloseTo(-0.66, 6);

    const yBeforeForce = player.y;
    const velocityBeforeForce = player.vy / 60;
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.y).toBeCloseTo(yBeforeForce + velocityBeforeForce + 0.06 - 0.66, 6);
    expect(player.forceY).toBeCloseTo(-0.66, 6);

    for (let tick = 0; tick < 4; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(12);
    expect(player.forceY).toBeCloseTo(-0.66, 6);
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsFrame).toBe(13);
    expect(player.forceY).toBe(0);
    for (let tick = 0; tick < 3; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(16);
    expect(player.forceY).toBe(0);
  });

  test("early jet handoffs preserve launch thrust with Jump held or released", () => {
    for (const sideways of [false, true]) {
      for (const releaseJump of [false, true]) {
        for (const handoffTick of [1, 3, 6, 9]) {
          const jumping = testPlayer(0, 0);
          jumping.input.jump = true;
          jumping.input.right = sideways;
          jumping.input.aimX = 100;
          const flying = structuredClone(jumping);
          for (let tick = 0; tick < 16; tick++) {
            if (tick === handoffTick) {
              flying.input.jet = true;
              flying.input.jump = !releaseJump;
            }
            stepPlayer(jumping, airMap(), 1 / 60);
            stepPlayer(flying, airMap(), 1 / 60);
            // Jet thrust must add lift, never truncate the launch impulse window.
            expect(flying.vy).toBeLessThanOrEqual(jumping.vy + 0.0001);
            expect(flying.y).toBeLessThanOrEqual(jumping.y + 0.0001);
            if (sideways && tick < 11) expect(flying.vx).toBeCloseTo(jumping.vx, 5);
          }
          expect(flying.jetFuel).toBeLessThan(jumping.jetFuel);
        }
      }
    }
  });

  test("leaves the jump final frame observable until the next Control tick", () => {
    const player = testPlayer(0, 0);
    player.input.jump = true;

    for (let tick = 1; tick <= 36; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsAnimation).toBe("jump");
    expect(player.legsFrame).toBe(37);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("fall");
    expect(player.legsFrame).toBe(2);
  });

  test("queues side-jump force only after JumpSide reaches frame 4", () => {
    const player = testPlayer(0, 0);
    player.input.right = true;
    player.input.jump = true;
    player.input.aimX = 100;

    for (let tick = 1; tick <= 3; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsAnimation).toBe("jumpSide");
    expect(player.legsFrame).toBe(4);
    expect(player.forceX).toBe(0);
    expect(player.forceY).toBe(0);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsFrame).toBe(5);
    expect(player.forceX).toBeCloseTo(0.3, 6);
    expect(player.forceY).toBeCloseTo(-0.25, 6);
  });

  test("keeps the airborne JumpSide final frame until Control changes it", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.legsAnimation = "jumpSide" as SimPlayer["legsAnimation"];
    player.legsFrame = 33;
    player.input.right = true;
    player.input.jump = true;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("jumpSide");
    expect(player.legsFrame).toBe(34);

    stepPlayer(player, airMap(), 1 / 60);
    expect((player as SimPlayer).legsAnimation).toBe("jumpSide");
    expect(player.legsFrame).toBe(34);
  });

  test("updates facing from aim only after the current Control branch", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.direction = 1 as NonNullable<SimPlayer["direction"]>;
    player.input.right = true;
    player.input.aimX = -100;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("run");
    expect(player.direction).toBe(-1);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("runBack");
    expect(player.direction).toBe(-1);
  });

  test("rounds source-sized mouse aim after adding damped velocity", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.vx = 60;
    player.vy = -30;
    player.input.aimX = 100.2;
    player.input.aimY = -20.2;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.input.aimX).toBe(101);
    expect(player.input.aimY).toBe(-21);
  });

  test("resolves simultaneous directions with native running history", () => {
    const changesDirection = testPlayer(0, 0);
    changesDirection.input.left = true;
    changesDirection.input.right = true;
    changesDirection.wasJumping = false;
    changesDirection.wasRunningLeft = false;

    stepPlayer(changesDirection, airMap(), 1 / 60);
    expect(changesDirection.forceX).toBeCloseTo(-0.118, 7);

    const keepsDirectionInJump = testPlayer(0, 0);
    keepsDirectionInJump.input.left = true;
    keepsDirectionInJump.input.right = true;
    keepsDirectionInJump.wasJumping = true;
    keepsDirectionInJump.wasRunningLeft = false;

    stepPlayer(keepsDirectionInJump, airMap(), 1 / 60);
    expect(keepsDirectionInJump.forceX).toBeCloseTo(0.118, 7);
  });

  test("enters prone and toggles into the source get-up frame window", () => {
    const player = testPlayer(0, 0);
    player.input.prone = true;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("prone");
    expect(player.legsFrame).toBe(2);

    player.input.prone = false;
    for (let tick = 0; tick < 22; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(24);

    player.input.prone = true;
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("getUp");
    expect(player.legsFrame).toBe(10);
  });

  test("gives right-down roll initiation priority and its source-only boost", () => {
    const player = testPlayer(0, 0);
    player.legsAnimation = "run" as SimPlayer["legsAnimation"];
    player.input.right = true;
    player.input.down = true;
    player.input.aimX = 100;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.legsAnimation).toBe("roll");
    expect(player.bodyAnimation).toBe("roll");
    expect(player.legsFrame).toBe(2);
    expect(player.bodyFrame).toBe(2);
    expect(player.poseLegsFrame).toBe(1);
    expect(player.poseBodyFrame).toBe(1);
    expect(player.forceX).toBeCloseTo(2 * (0.118 / 0.6), 6);
  });

  test("shows Roll frames 1 through 33 before Control leaves its hidden final frame", () => {
    const player = testPlayer(0, 0);
    player.legsAnimation = "run" as SimPlayer["legsAnimation"];
    player.input.right = true;
    player.input.down = true;
    player.input.aimX = 100;
    const visibleFrames: number[] = [];

    for (let tick = 0; tick < 40; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
      if (player.legsAnimation === "roll") {
        visibleFrames.push(player.poseLegsFrame);
      }
    }

    expect(visibleFrames).toEqual(Array.from({ length: 33 }, (_, index) => index + 1));
    expect(visibleFrames).not.toContain(34);
  });

  test("preserves the asymmetric no-boost left-down roll initiation", () => {
    const player = testPlayer(0, 0);
    player.legsAnimation = "run" as SimPlayer["legsAnimation"];
    player.input.left = true;
    player.input.down = true;
    player.input.aimX = 100;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.legsAnimation).toBe("rollBack");
    expect(player.bodyAnimation).toBe("rollBack");
    expect(player.forceX).toBe(0);
  });

  test("shows RollBack frames 1 through 31 before Control leaves its hidden final frame", () => {
    const player = testPlayer(0, 0);
    player.legsAnimation = "run" as SimPlayer["legsAnimation"];
    player.input.left = true;
    player.input.down = true;
    player.input.aimX = 100;
    const visibleFrames: number[] = [];

    for (let tick = 0; tick < 38; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
      if (player.legsAnimation === "rollBack") {
        visibleFrames.push(player.poseLegsFrame);
      }
    }

    expect(visibleFrames).toEqual(Array.from({ length: 31 }, (_, index) => index + 1));
    expect(visibleFrames).not.toContain(32);
  });

  test("captures the Control-selected pose at its pre-collision particle origin", () => {
    const player = testPlayer(0, -3);
    player.legsAnimation = "run" as SimPlayer["legsAnimation"];
    player.vy = 60;
    player.input.right = true;
    player.input.down = true;
    player.input.aimX = 100;
    const preCollisionY = Math.fround(
      Math.fround(-3) +
        Math.fround(Math.fround(60 / 60) + Math.fround(0.06)),
    );

    stepPlayer(player, flatMap(), 1 / 60);

    expect(player.legsAnimation).toBe("roll");
    expect(player.legsFrame).toBe(2);
    expect(player.poseLegsFrame).toBe(1);
    expect(player.poseBodyFrame).toBe(1);
    expect(player.poseOffsetY).not.toBe(0);
    expect(player.y + player.poseOffsetY).toBeCloseTo(preCollisionY, 7);
    expect(player.x + player.poseOffsetX).toBeCloseTo(0, 7);
  });

  test("interpolates native animation phases as whole frames across loops", () => {
    const rollStart = { animation: "roll" as const, frame: 1 };
    const rollLater = { animation: "roll" as const, frame: 5 };
    expect(interpolateSoldatAnimationPhase(rollStart, rollLater, -1)).toEqual(rollStart);
    expect(interpolateSoldatAnimationPhase(rollStart, rollLater, 0.49)).toEqual({
      animation: "roll",
      frame: 2,
    });
    expect(interpolateSoldatAnimationPhase(rollStart, rollLater, 0.5)).toEqual({
      animation: "roll",
      frame: 3,
    });
    expect(interpolateSoldatAnimationPhase(rollStart, rollLater, 2)).toEqual(rollLater);

    const runEnd = { animation: "run" as const, frame: 37 };
    const runAfterLoop = { animation: "run" as const, frame: 2 };
    expect(interpolateSoldatAnimationPhase(runEnd, runAfterLoop, 0.32)).toEqual(runEnd);
    expect(interpolateSoldatAnimationPhase(runEnd, runAfterLoop, 0.34)).toEqual({
      animation: "run",
      frame: 38,
    });
    expect(interpolateSoldatAnimationPhase(runEnd, runAfterLoop, 0.67)).toEqual({
      animation: "run",
      frame: 1,
    });
    expect(interpolateSoldatAnimationPhase(runEnd, runAfterLoop, 1)).toEqual(runAfterLoop);
  });

  test("switches different animation phases at the nearest sampled pose", () => {
    const before = { animation: "roll" as const, frame: 33 };
    const after = { animation: "crouchRun" as const, frame: 1 };

    expect(interpolateSoldatAnimationPhase(before, after, 0.499)).toEqual(before);
    expect(interpolateSoldatAnimationPhase(before, after, 0.5)).toEqual(after);
  });

  test("allows the JumpSide jet backflip at zero fuel without draining", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.legsAnimation = "jumpSide" as SimPlayer["legsAnimation"];
    player.legsFrame = 5;
    player.jetFuel = 0;
    player.direction = 1;
    player.input.left = true;
    player.input.jet = true;

    stepPlayer(player, airMap(), 1 / 60);

    expect(player.legsAnimation).toBe("rollBack");
    expect(player.bodyAnimation).toBe("rollBack");
    expect(player.legsFrame).toBe(2);
    expect(player.bodyFrame).toBe(2);
    expect(player.forceX).toBeCloseTo(-0.06, 7);
    expect(player.jetFuel).toBe(0);
  });

  test("queues normal airborne jet force for the next Euler tick and drains one fuel", () => {
    const player = testPlayer(0, 0);
    player.onGround = false;
    player.jetFuel = 2;
    player.input.jet = true;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.y).toBeCloseTo(0.06, 7);
    expect(player.vy).toBeCloseTo(0.0594 * 60, 6);
    expect(player.forceY).toBeCloseTo(-0.1, 7);
    expect(player.jetFuel).toBe(1);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.y).toBeCloseTo(0.0794, 6);
    expect(player.vy).toBeCloseTo(0.019206 * 60, 6);
    expect(player.forceY).toBeCloseTo(-0.1, 7);
    expect(player.jetFuel).toBe(0);
  });

  test("keeps a lethal hit dead for 360 ticks instead of immediately respawning", () => {
    const player = testPlayer(17, 23);
    player.health = 5;
    const projectile: SimProjectile = {
      id: 1,
      ownerId: "enemy",
      fireId: 1,
      pelletIndex: 0,
      x: 18,
      y: 11,
      previousX: 16,
      previousY: 11,
      vx: 0,
      vy: 0,
      ttl: 1,
      gravityScale: 0,
      radius: 1,
      damage: 20,
      explosionRadius: 0,
      weaponIndex: 2,
      weaponName: "Ak-74",
      bulletStyle: 1,
      color: "#fff",
    };

    const hit = damagePlayersFromProjectile(projectile, [player], airMap());

    expect(hit?.killed).toBe(true);
    expect(player.health).toBe(0);
    expect(player.deaths).toBe(1);
    expect(player.respawnCounter).toBe(360);
    expect(player.x).toBe(17);
    expect(player.y).toBe(23);

    respawnPlayer(player, airMap());
    expect(player.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(player.respawnCounter).toBe(0);
  });

  test("makes thrown knives stick on teammates and arms owner collision below timeout 400", () => {
    const projectile: SimProjectile = {
      id: 1,
      ownerId: "owner",
      fireId: 1,
      pelletIndex: 0,
      x: 18,
      y: 11,
      previousX: 16,
      previousY: 11,
      vx: 9 * 60,
      vy: 0,
      ttl: 400 / 60,
      gravityScale: SOLDAT_BULLET_GRAVITY_TICK * 60 * 60 / 1150,
      radius: 1,
      damage: 20,
      explosionRadius: 0,
      weaponIndex: 11,
      weaponName: "Combat Knife",
      bulletStyle: 13,
      color: "#fff",
    };
    const teammate = testPlayer(17, 23);
    teammate.id = "teammate";
    teammate.radius = 0;

    const protectedHit = damagePlayersFromProjectile(
      projectile,
      [teammate],
      airMap(),
      () => false,
    );
    expect(protectedHit).toMatchObject({
      playerId: teammate.id,
      damaged: false,
      killed: false,
    });
    expect(teammate.health).toBe(SOLDAT_DEFAULT_HEALTH);

    const owner = testPlayer(17, 23);
    owner.id = projectile.ownerId;
    owner.radius = 0;
    expect(
      damagePlayersFromProjectile(projectile, [owner], airMap(), () => false),
    ).toBeUndefined();
    const armed = damagePlayersFromProjectile(
      { ...projectile, ttl: 399 / 60 },
      [owner],
      airMap(),
      () => false,
    );
    expect(armed).toMatchObject({ playerId: owner.id, damaged: true });
    expect(owner.health).toBe(SOLDAT_DEFAULT_HEALTH - projectile.damage);
  });

  test("matches native BulletParts drag, gravity, and lifetime for a thrown knife", () => {
    const projectile: SimProjectile = {
      id: 1,
      ownerId: "knife-owner",
      fireId: 1,
      pelletIndex: 0,
      x: 10,
      y: 20,
      previousX: 10,
      previousY: 20,
      vx: 9 * 60,
      vy: 0,
      ttl: 7,
      gravityScale: SOLDAT_BULLET_GRAVITY_TICK * 60 * 60 / 1150,
      radius: 4,
      damage: 193.5,
      damagePerSpeedTick: 21.5,
      knifeLaunchX: 10,
      knifeLaunchY: 20,
      knifeDamageDegradeCount: 0,
      explosionRadius: 0,
      weaponIndex: 11,
      weaponName: "Combat Knife",
      bulletStyle: 13,
      color: "#fff",
    };
    let x = Math.fround(projectile.x);
    let y = Math.fround(projectile.y);
    let vx = Math.fround(9);
    let vy = Math.fround(0);
    const gravity = SOLDAT_BULLET_GRAVITY_TICK;
    const damping = Math.fround(0.99);

    for (let tick = 0; tick < 60; tick += 1) {
      const impactDamage = Math.fround(Math.fround(Math.hypot(vx, vy)) * 21.5);
      vy = Math.fround(vy + gravity);
      x = Math.fround(x + vx);
      y = Math.fround(y + vy);
      vx = Math.fround(vx * damping);
      vy = Math.fround(vy * damping);
      expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
      expect(projectile.damage).toBeCloseTo(impactDamage, 6);
    }

    expect(projectile.x).toBe(x);
    expect(projectile.y).toBe(y);
    expect(projectile.vx).toBe(vx * 60);
    expect(projectile.vy).toBe(vy * 60);
    expect(projectile.x - 10).toBeCloseTo(407.55, 1);

    for (let tick = 60; tick < 72; tick += 1) {
      expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
    }
    expect(projectile.damagePerSpeedTick).toBe(10.75);
    expect(projectile.knifeDamageDegradeCount).toBe(1);
    for (let tick = 72; tick < 120; tick += 1) {
      expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
    }
    expect(projectile.damagePerSpeedTick).toBe(5.375);
    expect(projectile.knifeDamageDegradeCount).toBe(2);

    // TBullet.Update reaches timeout zero before the 420th Euler pass.
    for (let tick = 120; tick < 419; tick += 1) {
      expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(true);
    }
    expect(stepProjectile(projectile, airMap(), 1 / 60)).toBe(false);
    expect(projectile.x - 10).toBeCloseTo(886.65, 1);

    for (const [speedTick, nativeRange] of [
      [4.5, 443.3271484375],
      [9, 886.654296875],
    ] as const) {
      const rangeProbe: SimProjectile = {
        ...projectile,
        id: 100 + speedTick,
        x: 0,
        y: 0,
        previousX: 0,
        previousY: 0,
        vx: speedTick * 60,
        vy: 0,
        ttl: 7,
        damage: speedTick * 21.5,
        damagePerSpeedTick: 21.5,
        knifeLaunchX: 0,
        knifeLaunchY: 0,
        knifeDamageDegradeCount: 0,
      };
      for (let tick = 0; tick < 419; tick += 1) {
        expect(stepProjectile(rangeProbe, airMap(), 1 / 60)).toBe(true);
      }
      expect(stepProjectile(rangeProbe, airMap(), 1 / 60)).toBe(false);
      expect(rangeProbe.x).toBe(nativeRange);
    }

    const crossing: SimProjectile = {
      ...projectile,
      id: 2,
      x: 0,
      y: 0,
      previousX: 0,
      previousY: 0,
      vx: 9 * 60,
      vy: 0,
      ttl: 7,
      damage: 193.5,
      damagePerSpeedTick: 21.5,
      knifeLaunchX: 0,
      knifeLaunchY: 0,
      knifeDamageDegradeCount: 0,
    };
    const thinWall = polygon([
      vertex(2, -2),
      vertex(4, -2),
      vertex(3, 2),
    ]);
    const wallMap = {
      ...airMap(),
      polygons: [thinWall],
      sectors: testSectors([1]),
    };
    const wallOutcome = stepThrownKnifeTick(crossing, wallMap, [], {}, {});
    expect(wallOutcome).toMatchObject({
      alive: false,
      termination: "map",
      // DetAcc=3 samples x=0,3,6; style 13 places the Thing at sample - V.
      pickupPosition: { x: -6, y: 0 },
    });
    expect(crossing.x).toBe(0);

    const onlyBullets = polygon([
      vertex(2, -2), vertex(4, -2), vertex(3, 2),
    ], 1);
    const bulletOnlyCrossing: SimProjectile = {
      ...crossing, x: 0, y: 0, previousX: 0, previousY: 0,
      vx: 9 * 60, vy: 0, ttl: 7,
    };
    expect(
      stepProjectile(
        bulletOnlyCrossing,
        { ...airMap(), polygons: [onlyBullets], sectors: testSectors([1]) },
        1 / 60,
      ),
    ).toBe(false);

    const onlyPlayer = polygon([
      vertex(2, -2), vertex(4, -2), vertex(3, 2),
    ], 2);
    const playerOnlyCrossing: SimProjectile = {
      ...bulletOnlyCrossing, x: 0, y: 0, previousX: 0, previousY: 0,
      vx: 9 * 60, vy: 0, ttl: 7,
    };
    expect(
      stepProjectile(
        playerOnlyCrossing,
        { ...airMap(), polygons: [onlyPlayer], sectors: testSectors([1]) },
        1 / 60,
      ),
    ).toBe(true);
    expect(playerOnlyCrossing.x).toBe(9);

    const laterWall = polygon([
      vertex(19, -3), vertex(22, -3), vertex(20.5, 4),
    ]);
    const locallyPredicted: SimProjectile = {
      ...playerOnlyCrossing,
      x: 0,
      y: 0,
      previousX: 0,
      previousY: 0,
      vx: 9 * 60,
      vy: 0,
      ttl: 7,
    };
    const collisionAge = projectileMapCollisionAgeTicks(
      locallyPredicted,
      { ...airMap(), polygons: [laterWall], sectors: testSectors([1]) },
      33,
    );
    expect(collisionAge).toBeGreaterThan(2);
    expect(collisionAge).toBeLessThan(3);
  });

  test("uses native sampled pre-Euler knife collision and the final timeout sweep", () => {
    const endpointWall = polygon([
      vertex(4, -1), vertex(5, -1), vertex(4.5, 1),
    ]);
    const map = {
      ...airMap(),
      polygons: [endpointWall],
      sectors: testSectors([1]),
    };
    const minimumSpeed = thrownKnifeProbe(4.5, 10);
    const first = stepThrownKnifeTick(minimumSpeed, map, [], {}, {});
    // DetAcc=1 checks only P, never P+V. Gravity is applied after that trace.
    expect(first).toMatchObject({ alive: true, termination: "none" });
    expect(minimumSpeed.x).toBe(4.5);
    expect(minimumSpeed.y).toBe(SOLDAT_BULLET_GRAVITY_TICK);

    const sampledWall = polygon([
      vertex(2, -1), vertex(4, -1), vertex(3, 1),
    ]);
    const finalSweep = thrownKnifeProbe(9, 1);
    const finalOutcome = stepThrownKnifeTick(
      finalSweep,
      { ...map, polygons: [sampledWall] },
      [],
      {},
      {},
    );
    expect(finalOutcome).toMatchObject({
      alive: false,
      termination: "map",
      pickupPosition: { x: -6, y: 0 },
    });

    const expires = thrownKnifeProbe(9, 1);
    const timeoutOutcome = stepThrownKnifeTick(expires, airMap(), [], {}, {});
    expect(timeoutOutcome).toMatchObject({
      alive: false,
      termination: "timeout",
    });
    expect("pickupPosition" in timeoutOutcome).toBe(false);
    expect(expires.x).toBe(0);
  });

  test("preserves native team-coded bullet polygons, including the blue source typo", () => {
    const teamWall = (type: number) => ({
      ...airMap(),
      polygons: [polygon([
        vertex(2, -1), vertex(4, -1), vertex(3, 1),
      ], type)],
      sectors: testSectors([1]),
    });
    expect(stepThrownKnifeTick(
      thrownKnifeProbe(9, 300),
      teamWall(10),
      [],
      {},
      { ownerTeam: 1 },
    ).termination).toBe("map");
    expect(stepThrownKnifeTick(
      thrownKnifeProbe(9, 300),
      teamWall(10),
      [],
      {},
      { ownerTeam: 2 },
    ).termination).toBe("none");
    // TeamCollides' stock blue branch compares against YELLOW_BULLETS while
    // inside the blue-type branch, so blue bullet polygons never collide.
    expect(stepThrownKnifeTick(
      thrownKnifeProbe(9, 300),
      teamWall(12),
      [],
      {},
      { ownerTeam: 2 },
    ).termination).toBe("none");
  });

  test("matches native line-circle endpoint priority, body ordering, and knife push", () => {
    expect(soldatLineCircleCollision(
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 8, y: 0 },
      3,
    )).toEqual({ x: 10, y: 0 });
    expect(soldatLineCircleCollision(
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 0 },
      3,
    )).toEqual({ x: 0, y: 0 });

    const owner = testPlayer(10, 0);
    owner.id = "knife-owner";
    owner.input.aimX = 100;
    owner.input.aimY = 8;
    const protectedKnife = thrownKnifeProbe(9, 400);
    protectedKnife.ownerId = owner.id;
    protectedKnife.y = 8;
    protectedKnife.previousY = 8;
    expect(stepThrownKnifeTick(
      protectedKnife,
      airMap(),
      [owner],
      singleFrameGostekAnimations(),
      { weaponPush: 0.12 },
    ).hit).toBeUndefined();

    const armedKnife = thrownKnifeProbe(9, 399);
    armedKnife.ownerId = owner.id;
    armedKnife.y = 8;
    armedKnife.previousY = 8;
    owner.health = SOLDAT_DEFAULT_HEALTH;
    owner.forceX = 0;
    owner.forceY = 0;
    const armed = stepThrownKnifeTick(
      armedKnife,
      airMap(),
      [owner],
      singleFrameGostekAnimations(),
      { weaponPush: 0.12 },
    );
    expect(armed).toMatchObject({
      alive: false,
      termination: "player",
      pickupPosition: { x: 0, y: 8 },
      hit: { playerId: owner.id, damaged: true, bodyPart: 12 },
    });
    expect(owner.forceX).toBe(Math.fround(9 * 0.12));
    expect(owner.forceY).toBe(0);
    expect(owner.health).toBe(0);

    const teammate = testPlayer(10, 0);
    teammate.id = "teammate";
    teammate.input.aimX = 100;
    teammate.input.aimY = 8;
    const friendlyKnife = thrownKnifeProbe(9, 399);
    friendlyKnife.ownerId = "other";
    friendlyKnife.y = 8;
    friendlyKnife.previousY = 8;
    const friendly = stepThrownKnifeTick(
      friendlyKnife,
      airMap(),
      [teammate],
      singleFrameGostekAnimations(),
      { canDamage: () => false, weaponPush: 0.12 },
    );
    expect(friendly.hit).toMatchObject({ damaged: false, killed: false });
    expect(teammate.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(teammate.forceX).toBe(Math.fround(9 * 0.12));
  });

  test("lets a nearer body beat the native map barrier but blocks a body behind it", () => {
    const wall = polygon([
      vertex(5, 6), vertex(7, 6), vertex(6, 10),
    ]);
    const map = {
      ...airMap(),
      polygons: [wall],
      sectors: testSectors([1]),
    };
    const nearer = testPlayer(6, 0);
    nearer.id = "nearer";
    nearer.input.aimX = 100;
    nearer.input.aimY = 8;
    const nearKnife = thrownKnifeProbe(9, 399);
    nearKnife.y = 8;
    nearKnife.previousY = 8;
    expect(stepThrownKnifeTick(
      nearKnife,
      map,
      [nearer],
      singleFrameGostekAnimations(),
      {},
    ).termination).toBe("player");

    const behind = testPlayer(16, 0);
    behind.id = "behind";
    behind.input.aimX = 100;
    behind.input.aimY = 8;
    const blockedKnife = thrownKnifeProbe(9, 399);
    blockedKnife.y = 8;
    blockedKnife.previousY = 8;
    expect(stepThrownKnifeTick(
      blockedKnife,
      map,
      [behind],
      singleFrameGostekAnimations(),
      {},
    )).toMatchObject({
      termination: "map",
      pickupPosition: { x: -3, y: 8 },
    });
  });

  test("simulates a dropped knife as the native two-point RifleSkeleton18", () => {
    const pickup: SimWeaponPickup = {
      id: 1,
      weaponIndex: 11,
      weaponName: "Combat Knife",
      ammo: 1,
      x: 100,
      y: 200,
      vx: 900,
      vy: -500,
      ageTicks: 0,
      ttlTicks: 1200,
    };
    const randomValues = [0.42, 0.17];
    const owner = testPlayer(0, 0);
    owner.team = 2;
    owner.direction = -1;
    owner.vx = 600;
    owner.vy = -300;
    initializeCombatKnifePickup(pickup, owner, () => randomValues.shift()!);

    expect(pickup.x).toBe(Math.fround(100 + 0.42));
    expect(pickup.y).toBe(Math.fround(200 - 3.6));
    expect(pickup.point2X).toBe(Math.fround(100 - 0.17));
    expect(pickup.point2Y).toBe(Math.fround(200 + 3.6));
    // MoveSkeleton(..., False) runs after the random offsets and copies Pos
    // into OldPos, so the offsets set angle without injecting endpoint speed.
    expect(pickup.oldX).toBe(pickup.x);
    expect(pickup.oldY).toBe(pickup.y);
    expect(pickup.point2OldX).toBe(pickup.point2X);
    expect(pickup.point2OldY).toBe(pickup.point2Y);
    expect(pickup.ownerTeam).toBe(2);
    expect(pickup.flipped).toBe(true);
    // Style 24 is outside Things.pas's generic weapon velocity injection.
    expect(pickup.vx).toBe(0);
    expect(pickup.vy).toBe(0);

    expect(stepWeaponPickup(pickup, airMap())).toBe(true);
    expect(pickup.ageTicks).toBe(1);
    expect(pickup.ttlTicks).toBe(1199);
    expect((pickup.x + pickup.point2X!) / 2).toBeCloseTo(100.125, 4);
    expect(Math.hypot(
      pickup.point2X! - pickup.x,
      pickup.point2Y! - pickup.y,
    )).toBeCloseTo(7.2, 4);
    expect(weaponPickupTouchesPlayer(pickup, { x: 100, y: 200 })).toBe(true);
    expect(weaponPickupTouchesPlayer(pickup, { x: 140, y: 200 })).toBe(false);
  });

  test("keeps dropped-knife Verlet and constraint operations at native Single boundaries", () => {
    const pickup: SimWeaponPickup = {
      id: 1,
      weaponIndex: 11,
      weaponName: "Combat Knife",
      ammo: 1,
      x: 0,
      y: -1000,
      oldX: 0,
      oldY: -50,
      point2X: 20,
      point2Y: -970,
      point2OldX: 0,
      point2OldY: -40,
      vx: 0,
      vy: 0,
      ageTicks: 0,
      ttlTicks: 1200,
      staticType: false,
    };

    expect(stepWeaponPickup(pickup, airMap())).toBe(true);

    // Golden values from Parts.pas's Vec2Scale -> Vec2Subtract -> Vec2Add
    // Verlet sequence followed by its Vec2Dot(Single) constraint solve. A
    // fused double-precision subtract/add produces different endpoint bits.
    expect(pickup.x).toBe(17.691925048828125);
    expect(pickup.y).toBe(-1922.102783203125);
    expect(pickup.point2X).toBe(22.188072204589844);
    expect(pickup.point2Y).toBe(-1916.479248046875);
  });

  test("matches the second native map-normal normalization on a sloped knife impact", () => {
    const sloped = polygon([
      vertex(-50, -50),
      vertex(50, 50),
      vertex(-50, 50),
    ], 0, 0.1);
    const map: PmsMap = {
      ...airMap(),
      polygons: [sloped],
      sectorsDivision: 2_000_000,
      sectors: testSectors([1]),
    };
    const pickup: SimWeaponPickup = {
      id: 2,
      weaponIndex: 11,
      weaponName: "Combat Knife",
      ammo: 1,
      x: 0,
      y: 10,
      oldX: -1,
      oldY: 9,
      point2X: 5,
      point2Y: 10,
      point2OldX: 4,
      point2OldY: 9,
      vx: 0,
      vy: 0,
      ageTicks: 0,
      ttlTicks: 1200,
      staticType: false,
    };

    expect(stepWeaponPickup(pickup, map)).toBe(true);
    expect({
      x: pickup.x,
      y: pickup.y,
      point2X: pickup.point2X,
      point2Y: pickup.point2Y,
    }).toEqual({
      x: 8.468168258666992,
      y: -1.5099842548370361,
      point2X: 8.489831924438477,
      point2Y: 5.689982891082764,
    });
  });

  test.each([5, 6])("dies on native deadly polygon type %i", (polygonType) => {
    const player = testPlayer(0, -2);

    const respawned = stepPlayer(player, flatMap(polygonType), 1 / 60);

    expect(respawned).toBe(false);
    expect(player.health).toBe(0);
    expect(player.deaths).toBe(1);
    expect(player.respawnCounter).toBe(360);
    expect(player.y).toBeGreaterThan(-10);
  });

  test("heals two health every twelve native ticks on regeneration polygons", () => {
    const player = testPlayer(0, -2);
    player.health = 140;
    player.simulationTick = 11;

    stepPlayer(player, flatMap(8), 1 / 60);
    expect(player.health).toBe(142);
    expect(player.lastRegenerationTick).toBe(12);

    stepPlayer(player, flatMap(8), 1 / 60);
    expect(player.health).toBe(142);
  });

  test("immediately respawns native sector-bound exits without a death", () => {
    const map = flatMap();
    const player = testPlayer(951, 0);

    const respawned = stepPlayer(player, map, 1 / 60);

    expect(respawned).toBe(true);
    expect(player.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(player.deaths).toBe(0);
    expect(player.respawnCounter).toBe(0);
    expect(player.x).toBeGreaterThanOrEqual(-4);
    expect(player.x).toBeLessThanOrEqual(3);
    expect(player.y).toBeGreaterThanOrEqual(-6);
    expect(player.y).toBeLessThanOrEqual(-3);
  });

  test("respawns only after all 360 native countdown ticks have elapsed", () => {
    const map = airMap();
    const player = testPlayer(11, 22);
    player.health = 0;
    player.respawnCounter = 360;

    for (let tick = 0; tick < 360; tick += 1) {
      expect(advanceRespawnCounter(player, map)).toBe(false);
    }
    expect(player.health).toBe(0);
    expect(player.respawnCounter).toBe(0);

    expect(advanceRespawnCounter(player, map)).toBe(true);
    expect(player.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(player.respawnCounter).toBe(0);
  });
});

function thrownKnifeProbe(speedTick: number, timeoutTicks: number): SimProjectile {
  return {
    id: 77,
    ownerId: "owner",
    fireId: 1,
    pelletIndex: 0,
    x: 0,
    y: 0,
    previousX: 0,
    previousY: 0,
    vx: speedTick * 60,
    vy: 0,
    timeoutTicks,
    ttl: timeoutTicks / 60,
    gravityScale: SOLDAT_BULLET_GRAVITY_TICK * 60 * 60 / 1150,
    radius: 4,
    damage: speedTick * 21.5,
    damagePerSpeedTick: 21.5,
    knifeLaunchX: 0,
    knifeLaunchY: 0,
    knifeDamageDegradeCount: 0,
    explosionRadius: 0,
    weaponIndex: 11,
    weaponName: "Combat Knife",
    bulletStyle: 13,
    color: "#fff",
  };
}

function m79Projectile(): SimProjectile {
  return {
    id: 79,
    ownerId: "owner",
    fireId: 1,
    pelletIndex: 0,
    x: 0,
    y: 0,
    previousX: 0,
    previousY: 0,
    vx: 10 * 60,
    vy: 0,
    ttl: 7,
    gravityScale: 0,
    radius: 6,
    damage: 10 * 1550,
    hitMultiply: 1550,
    modifierHead: 1,
    modifierChest: 1,
    modifierLegs: 1,
    explosionRadius: 64,
    explosionKind: "m79",
    weaponIndex: 7,
    weaponName: "M79",
    bulletStyle: 4,
    color: "#fff",
  };
}

function singleFrameGostekAnimations(): GostekAnimationLibrary {
  const frame = Array.from({ length: 20 }, () => ({ x: 0, y: 0 }));
  return { stand: { frames: [frame] } };
}

function testPlayer(x: number, y: number): SimPlayer {
  return {
    id: "test",
    name: "Test",
    color: "#fff",
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 14,
    health: SOLDAT_DEFAULT_HEALTH,
    jetFuel: 200,
    onGround: true,
    groundNormalX: 0,
    groundNormalY: -1,
    groundPolyType: 0,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: false,
    wasRunningLeft: false,
    proneDirection: 1,
    wasFiring: false,
    fireCooldown: 0,
    weaponIndex: 2,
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

function combatKnife(): WeaponDefinition {
  return {
    index: 11,
    id: "combat-knife",
    name: "Combat Knife",
    damage: 2150,
    fireIntervalTicks: 6,
    ammo: 1,
    reloadTimeTicks: 3,
    speed: 6,
    bulletStyle: 11,
    startUpTimeTicks: 0,
    bink: 0,
    movementAcc: 0,
    bulletSpread: 0,
    recoil: 0,
    push: 0.12,
    inheritedVelocity: 0,
    modifierHead: 1.15,
    modifierChest: 1,
    modifierLegs: 0.9,
    fireMode: 0,
  };
}

function fragGrenade(): WeaponDefinition {
  return {
    index: 17,
    id: "grenade",
    name: "Grenade",
    damage: 1500,
    fireIntervalTicks: 80,
    ammo: 1,
    reloadTimeTicks: 20,
    speed: 5,
    bulletStyle: 2,
    startUpTimeTicks: 0,
    bink: 0,
    movementAcc: 0,
    bulletSpread: 0,
    recoil: 0,
    push: 0,
    inheritedVelocity: 1,
    modifierHead: 1,
    modifierChest: 1,
    modifierLegs: 1,
    fireMode: 0,
  };
}

function airMap(): PmsMap {
  const map = slopeMap();
  return {
    ...map,
    name: "air-test",
    polygons: [],
    sectorsDivision: 2_000_000,
    sectors: testSectors([]),
    spawnpoints: [{ active: true, x: 0, y: 0, team: 0 }],
    bounds: { minX: -1_000_000, minY: -1_000_000, maxX: 1_000_000, maxY: 1_000_000 },
  };
}

function flatMap(polygonType = 0, centerPolygons = [1], normalScale = 1): PmsMap {
  const map = slopeMap();
  return {
    ...map,
    name: "flat-test",
    polygons: [
      polygon(
        [vertex(-100, 0), vertex(100, 0), vertex(100, 100)],
        polygonType,
        normalScale,
      ),
    ],
    sectors: testSectors(centerPolygons),
    spawnpoints: [{ active: true, x: 0, y: -2, team: 0 }],
    bounds: { minX: -150, minY: -150, maxX: 150, maxY: 150 },
  };
}

function slopeMap(): PmsMap {
  const slope = polygon([
    vertex(-220, 0),
    vertex(220, 80),
    vertex(220, 240),
  ]);
  return {
    version: 1,
    name: "slope-test",
    texture: "default.png",
    backgroundTop: color(),
    backgroundBottom: color(),
    jetAmount: 200,
    grenades: 0,
    medikits: 0,
    weather: 0,
    steps: 0,
    randomId: 0,
    polygons: [slope],
    sectorsDivision: 1_000,
    sectorsNum: 1,
    sectors: testSectors([1]),
    scenery: [],
    props: [],
    colliders: [],
    spawnpoints: [{ active: true, x: 0, y: 39, team: 0 }],
    waypoints: [],
    bounds: { minX: -240, minY: -40, maxX: 260, maxY: 280 },
    bytesRead: 0,
    trailingBytes: 0,
    byteLength: 0,
  };
}

function polygon(
  vertices: [PmsVertex, PmsVertex, PmsVertex],
  type = 0,
  normalScale = 1,
): PmsPolygon {
  const xs = vertices.map((point) => point.x);
  const ys = vertices.map((point) => point.y);
  const normals = vertices.map((start, edge) => {
    const end = vertices[(edge + 1) % 3];
    const opposite = vertices[(edge + 2) % 3];
    let x = -(end.y - start.y);
    let y = end.x - start.x;
    if (x * (opposite.x - start.x) + y * (opposite.y - start.y) < 0) {
      x = -x;
      y = -y;
    }
    const length = Math.hypot(x, y);
    return { x: (x / length) * normalScale, y: (y / length) * normalScale, z: 0 };
  }) as PmsPolygon["normals"];
  return {
    vertices,
    normals,
    type,
    bounds: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
  };
}

function testSectors(centerPolygons: number[]): PmsMap["sectors"] {
  const sectors: PmsMap["sectors"] = [];
  for (let x = -1; x <= 1; x += 1) {
    for (let y = -1; y <= 1; y += 1) {
      sectors.push({ x, y, polygons: x === 0 && y === 0 ? centerPolygons : [] });
    }
  }
  return sectors;
}

function vertex(x: number, y: number): PmsVertex {
  return {
    x,
    y,
    z: 0,
    rhw: 1,
    color: color(),
    tu: 0,
    tv: 0,
  };
}

function color(): Rgba {
  return { r: 255, g: 255, b: 255, a: 255 };
}
