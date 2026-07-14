import { describe, expect, test } from "bun:test";
import type { PmsMap, PmsPolygon, PmsVertex, Rgba } from "../src/shared/pms";
import {
  advanceRespawnCounter,
  createEmptyInput,
  createPlayer,
  damagePlayersFromProjectile,
  extrapolatePlayerEulerPosition,
  jetFuelLimitForMap,
  projectileMapCollisionAgeTicks,
  respawnPlayer,
  SOLDAT_DEFAULT_HEALTH,
  soldatClosestPerpendicular,
  stepProjectile,
  stepPlayer,
  type SimPlayer,
  type SimProjectile,
} from "../src/shared/sim";

describe("player movement simulation", () => {
  test("plays the native 18-frame Punch body animation for knife fire", () => {
    const player = testPlayer(0, 0);
    player.input.fire = true;

    stepPlayer(player, airMap(), 1 / 60, { usesPunchAnimation: true });
    expect({ animation: player.bodyAnimation, frame: player.bodyFrame }).toEqual({
      animation: "punch",
      frame: 2,
    });

    // BodyApplyAnimation does not restart an already active Punch while Fire
    // remains held. It reaches frame 18 after 17 simulation ticks.
    stepPlayer(player, airMap(), 16 / 60, { usesPunchAnimation: true });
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

  test("queues vertical jump only on source animation frames 9 through 14", () => {
    const player = testPlayer(0, 0);
    player.input.jump = true;

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsAnimation).toBe("jump");
    expect(player.legsFrame).toBe(2);
    expect(player.forceY).toBe(0);
    expect(player.y).toBeCloseTo(0.06, 7);
    expect(player.vy).toBeCloseTo(0.0594 * 60, 6);

    for (let tick = 2; tick <= 8; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(9);
    expect(player.forceY).toBe(0);

    stepPlayer(player, airMap(), 1 / 60);
    expect(player.legsFrame).toBe(10);
    expect(player.forceY).toBeCloseTo(-0.66, 6);

    const yBeforeForce = player.y;
    const velocityBeforeForce = player.vy / 60;
    stepPlayer(player, airMap(), 1 / 60);
    expect(player.y).toBeCloseTo(yBeforeForce + velocityBeforeForce + 0.06 - 0.66, 6);
    expect(player.forceY).toBeCloseTo(-0.66, 6);

    for (let tick = 11; tick <= 15; tick += 1) {
      stepPlayer(player, airMap(), 1 / 60);
    }
    expect(player.legsFrame).toBe(16);
    expect(player.forceY).toBe(0);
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
    expect(player.forceX).toBeCloseTo(2 * (0.118 / 0.6), 6);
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

  test("makes thrown knives stick on teammates and arms owner collision after 20 ticks", () => {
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
      gravityScale: 486 / 1150,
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
      gravityScale: 486 / 1150,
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
    const gravity = Math.fround(0.06 * 2.25);
    const damping = Math.fround(0.99);

    for (let tick = 0; tick < 60; tick += 1) {
      const impactDamage = Math.hypot(vx, vy) * 21.5;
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
      vertex(3, -2),
      vertex(4, -2),
      vertex(3.5, 2),
    ]);
    expect(
      stepProjectile(crossing, { ...airMap(), polygons: [thinWall] }, 1 / 60),
    ).toBe(false);
    expect(crossing.x).toBeGreaterThanOrEqual(3);
    expect(crossing.x).toBeLessThanOrEqual(4);
    const behindWall = testPlayer(8, 12);
    behindWall.radius = 0;
    expect(damagePlayersFromProjectile(crossing, [behindWall], airMap())).toBeUndefined();

    const onlyBullets = polygon([
      vertex(3, -2), vertex(4, -2), vertex(3.5, 2),
    ], 1);
    const bulletOnlyCrossing: SimProjectile = {
      ...crossing, x: 0, y: 0, previousX: 0, previousY: 0,
      vx: 9 * 60, vy: 0, ttl: 7,
    };
    expect(
      stepProjectile(
        bulletOnlyCrossing,
        { ...airMap(), polygons: [onlyBullets] },
        1 / 60,
      ),
    ).toBe(false);

    const onlyPlayer = polygon([
      vertex(3, -2), vertex(4, -2), vertex(3.5, 2),
    ], 2);
    const playerOnlyCrossing: SimProjectile = {
      ...bulletOnlyCrossing, x: 0, y: 0, previousX: 0, previousY: 0,
      vx: 9 * 60, vy: 0, ttl: 7,
    };
    expect(
      stepProjectile(
        playerOnlyCrossing,
        { ...airMap(), polygons: [onlyPlayer] },
        1 / 60,
      ),
    ).toBe(true);
    expect(playerOnlyCrossing.x).toBe(9);

    const laterWall = polygon([
      vertex(20, -3), vertex(21, -3), vertex(20.5, 4),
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
      { ...airMap(), polygons: [laterWall] },
      33,
    );
    expect(collisionAge).toBeGreaterThan(2);
    expect(collisionAge).toBeLessThan(3);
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
    forceX: 0,
    forceY: 0,
    simulationAccumulator: 0,
    simulationTick: 0,
    direction: 1,
    input: createEmptyInput(),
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
