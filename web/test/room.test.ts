import { describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/shared/protocol";
import { createEmptyInput, spawnThrownKnife, thrownWeaponPickupVelocity } from "../src/shared/sim";
import type { SimPlayer, SimProjectile, SimWeaponPickup } from "../src/shared/sim";
import type { PmsMap } from "../src/shared/pms";
import type { ObjectiveState, RoomConfig } from "../src/shared/gameModes";
import { GameRoom, type RoomConnection } from "../src/server/room";

describe("authoritative room handshake", () => {
  test("does not create or publish a player until a valid hello", async () => {
    const room = await GameRoom.create();
    const reliable: ServerMessage[] = [];
    const connection: RoomConnection = {
      id: "connection-1",
      transport: "webtransport",
      sendReliable: (json) => reliable.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: () => undefined,
    };
    room.addConnection(connection);
    expect(reliable).toEqual([]);

    room.handleParsedMessage(connection.id, {
      type: "input",
      input: { ...createEmptyInput(), seq: 1 },
    });
    await Promise.resolve();
    expect(reliable).toEqual([]);

    room.handleParsedMessage(connection.id, {
      type: "hello",
      protocol: PROTOCOL_VERSION,
      name: "Trace Player",
    });
    await waitFor(() => reliable.some((message) => message.type === "welcome"));

    expect(reliable.map((message) => message.type)).toEqual([
      "welcome",
      "mapChanged",
      "event",
    ]);
    expect(reliable[0]).toMatchObject({
      type: "welcome",
      id: connection.id,
      protocol: PROTOCOL_VERSION,
      transport: "webtransport",
    });
  });

  test("rejects a protocol mismatch without admitting the connection", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "old-client",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: () => undefined,
    });

    room.handleParsedMessage("old-client", {
      type: "hello",
      protocol: PROTOCOL_VERSION - 1,
    });
    await Promise.resolve();

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ type: "notice" });
  });
});

describe("capture the flag lifecycle", () => {
  test("auto-balances teams, carries, drops, returns, and captures the enemy flag", async () => {
    const config: RoomConfig = {
      name: "CTF Test", visibility: "public", modePolicy: "fixed", modes: ["ctf"],
      mapPolicy: "fixed", maps: ["ctf_B2b.pms"], scoreLimit: 5,
      timeLimitMinutes: 10, maxPlayers: 16, botCount: 0,
    };
    const room = await GameRoom.create({ id: "ctf-test", config });
    for (const id of ["alpha-player", "bravo-player"]) {
      room.addConnection({
        id, transport: "websocket", sendReliable: () => undefined, sendUnreliable: () => undefined,
      });
      room.handleParsedMessage(id, { type: "hello", protocol: PROTOCOL_VERSION });
    }
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      objectives: ObjectiveState[];
      teamScores: [number, number, number, number, number];
      stepRoundAndObjectives(): void;
      dropObjectiveForPlayer(id: string): void;
    };
    await waitFor(() => debug.players.size === 2);
    const alpha = debug.players.get("alpha-player")!;
    const bravo = debug.players.get("bravo-player")!;
    expect([alpha.team, bravo.team]).toEqual([1, 2]);
    const alphaFlag = debug.objectives.find((objective) => objective.kind === "alpha")!;
    const bravoFlag = debug.objectives.find((objective) => objective.kind === "bravo")!;

    alpha.x = bravoFlag.x;
    alpha.y = bravoFlag.y;
    debug.stepRoundAndObjectives();
    expect(bravoFlag).toMatchObject({ status: "carried", carrierId: alpha.id });

    debug.dropObjectiveForPlayer(alpha.id);
    expect(bravoFlag).toMatchObject({ status: "dropped", returnTicks: 1_500 });
    alpha.x = alphaFlag.baseX;
    alpha.y = alphaFlag.baseY;
    bravoFlag.returnTicks = 1;
    debug.stepRoundAndObjectives();
    expect(bravoFlag).toMatchObject({ status: "base", x: bravoFlag.baseX, y: bravoFlag.baseY });

    alpha.x = bravoFlag.x;
    alpha.y = bravoFlag.y;
    debug.stepRoundAndObjectives();
    alpha.x = alphaFlag.baseX;
    alpha.y = alphaFlag.baseY;
    debug.stepRoundAndObjectives();
    expect(debug.teamScores[1]).toBe(1);
    expect(bravoFlag.status).toBe("base");
  });
});

describe("deadly map polygons", () => {
  test("runs the authoritative self-death lifecycle instead of respawning immediately", async () => {
    const config: RoomConfig = {
      name: "Deadly Polygon Test", visibility: "public", modePolicy: "fixed", modes: ["ctf"],
      mapPolicy: "fixed", maps: ["ctf_B2b.pms"], scoreLimit: 5,
      timeLimitMinutes: 10, maxPlayers: 8, botCount: 0,
    };
    const room = await GameRoom.create({ id: "deadly-polygon-test", config });
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "falling-player", transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("falling-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      map: PmsMap;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    messages.length = 0;

    const deadly = debug.map.polygons.find((polygon) => polygon.type === 5)!;
    const player = debug.players.get("falling-player")!;
    player.x = deadly.vertices.reduce((sum, vertex) => sum + vertex.x, 0) / 3;
    player.y = deadly.vertices.reduce((sum, vertex) => sum + vertex.y, 0) / 3;
    player.vx = 0;
    player.vy = 0;

    debug.step(1 / 60);

    expect(player).toMatchObject({ health: 0, deaths: 1, respawnCounter: 360 });
    const events = messages
      .filter((message) => message.type === "event")
      .map((message) => message.event);
    expect(events).toContainEqual(expect.objectContaining({
      kind: "death", playerId: player.id, targetId: player.id,
    }));
    expect(events.some((event) => event.kind === "spawn")).toBe(false);
  });
});

describe("knife-only deathmatch and weapon things", () => {
  test("spawns with a knife, throws exactly once, and retrieves it after native resistance", async () => {
    const config: RoomConfig = {
      name: "Knife Test", visibility: "public", modePolicy: "fixed", modes: ["knifeDeathmatch"],
      mapPolicy: "fixed", maps: ["Arena.pms"], scoreLimit: 30,
      timeLimitMinutes: 10, maxPlayers: 8, botCount: 0,
    };
    const room = await GameRoom.create({ id: "knife-test", config });
    room.addConnection({
      id: "knife-player", transport: "webtransport",
      sendReliable: () => undefined, sendUnreliable: () => undefined,
    });
    room.handleParsedMessage("knife-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      projectiles: Map<number, SimProjectile>;
      weaponPickups: Map<number, SimWeaponPickup>;
      map: PmsMap;
      createWeaponPickup(index: number, x: number, y: number, vx?: number, vy?: number, ammo?: number): void;
      stepWeaponDropsAndPickups(): void;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("knife-player")!;
    expect(player.weaponIndex).toBe(player.primaryWeaponIndex!);
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Combat Knife");
    expect((room.getWeaponDefinitions()[player.secondaryWeaponIndex!]).name).toBe("Punch");
    const knife = room.getWeaponDefinitions()[player.weaponIndex];
    player.retainedPoint15X = player.x;
    player.retainedPoint15Y = player.y;
    player.retainedPoint16X = player.x + 7;
    player.retainedPoint16Y = player.y + 3;
    player.input.aimX = player.x + 500;
    player.input.aimY = player.y;
    const shortThrow = spawnThrownKnife(-1, player, knife, 1, 0);
    const lastMinimumThrow = spawnThrownKnife(-5, player, knife, 5, 15);
    const firstChargedThrow = spawnThrownKnife(-6, player, knife, 6, 16);
    const fullThrow = spawnThrownKnife(-2, player, knife, 2, 30);
    expect(shortThrow.x).toBe(player.retainedPoint16X);
    expect(shortThrow.y).toBe(player.retainedPoint16Y);
    expect(shortThrow.vx).toBe(270);
    expect(lastMinimumThrow.vx).toBe(270);
    expect(firstChargedThrow.vx).toBe(303.75);
    expect(fullThrow.vx).toBe(540);
    expect(shortThrow.damage).toBe(96.75);
    expect(fullThrow.damage).toBe(193.5);
    expect(fullThrow.gravityScale).toBeCloseTo(486 / 1150, 8);

    player.fireVelocityX = 240;
    player.fireVelocityY = 60;
    const stockMovingThrow = spawnThrownKnife(-3, player, knife, 3, 30);
    expect(stockMovingThrow.vx).toBe(600);
    expect(stockMovingThrow.vy).toBe(15);
    player.fireVelocityX = 600;
    player.fireVelocityY = 0;
    const cappedMovingThrow = spawnThrownKnife(-7, player, knife, 7, 30);
    expect(cappedMovingThrow.vx).toBe(630);
    expect(cappedMovingThrow.vy).toBe(0);
    player.fireVelocityX = 240;
    player.fireVelocityY = 60;
    const moddedMovingThrow = spawnThrownKnife(
      -4, player, { ...knife, inheritedVelocity: 0.5 }, 4, 30,
    );
    expect(moddedMovingThrow.vx).toBe(660);
    expect(moddedMovingThrow.vy).toBe(30);
    player.fireVelocityX = undefined;
    player.fireVelocityY = undefined;

    room.handleParsedMessage(player.id, {
      type: "input",
      input: {
        ...createEmptyInput(), seq: 1, throwWeapon: true,
        aimX: player.x + 500, aimY: player.y,
      },
    });
    await waitFor(() => player.bodyAnimation === "throwWeapon");
    expect(player.bodyAnimationSpeed).toBe(2);
    expect(debug.projectiles.size).toBe(0);

    room.handleParsedMessage(player.id, {
      type: "input",
      input: {
        ...createEmptyInput(), seq: 2, throwId: 1, throwChargeTicks: 30,
        // Simulate a dropped release packet: the next cumulative sample has
        // already locally switched to Punch, but must still carry the throw.
        weaponIndex: player.secondaryWeaponIndex!,
        aimX: player.x + 500, aimY: player.y,
      },
    });
    expect(debug.projectiles.size).toBe(0);
    debug.step(1 / 60);
    expect(debug.projectiles.size).toBe(1);
    const thrown = [...debug.projectiles.values()][0];
    expect(thrown).toMatchObject({ bulletStyle: 13, weaponName: "Combat Knife", pelletIndex: 0 });
    expect(thrown.fireId >>> 31).toBe(1);
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Punch");

    room.handleParsedMessage(player.id, {
      type: "input",
      input: { ...createEmptyInput(), seq: 3, throwId: 1, throwChargeTicks: 30 },
    });
    debug.step(1 / 60);
    expect(debug.projectiles.size).toBe(1);

    debug.createWeaponPickup(thrown.weaponIndex, player.x, player.y, 0, 0, 1);
    const pickup = [...debug.weaponPickups.values()][0];
    pickup.ageTicks = 29;
    debug.stepWeaponDropsAndPickups();
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Punch");
    pickup.x = player.x;
    pickup.y = player.y;
    debug.stepWeaponDropsAndPickups();
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Combat Knife");
    expect(debug.weaponPickups.size).toBe(0);

    debug.projectiles.clear();
    const solid = debug.map.polygons.find((polygon) => ![24, 25].includes(polygon.type))!;
    const impactX = (solid.vertices[0].x + solid.vertices[1].x + solid.vertices[2].x) / 3;
    const impactY = (solid.vertices[0].y + solid.vertices[1].y + solid.vertices[2].y) / 3;
    debug.projectiles.set(999, {
      ...fullThrow, id: 999, x: impactX, y: impactY, previousX: impactX,
      previousY: impactY, vx: 0, vy: 0, ttl: 6,
    });
    player.input.aimX = player.x + 500;
    player.input.aimY = player.y - 12;
    debug.step(1 / 60);
    expect(debug.projectiles.size).toBe(0);
    const impactPickup = [...debug.weaponPickups.values()][0];
    expect(impactPickup).toMatchObject({
      weaponName: "Combat Knife", ammo: 1,
    });
    const nativePickupVelocity = thrownWeaponPickupVelocity(player);
    expect(impactPickup.vx).toBeCloseTo(nativePickupVelocity.x, 5);
    expect(impactPickup.vy).toBeCloseTo(nativePickupVelocity.y, 5);
  });

  test("drops an ordinary held weapon on native ThrowWeapon frame 19", async () => {
    const config: RoomConfig = {
      name: "Drop Test", visibility: "public", modePolicy: "fixed", modes: ["deathmatch"],
      mapPolicy: "fixed", maps: ["Arena.pms"], scoreLimit: 30,
      timeLimitMinutes: 10, maxPlayers: 8, botCount: 0,
    };
    const room = await GameRoom.create({ id: "drop-test", config });
    room.addConnection({
      id: "drop-player", transport: "websocket",
      sendReliable: () => undefined, sendUnreliable: () => undefined,
    });
    room.handleParsedMessage("drop-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      weaponPickups: Map<number, SimWeaponPickup>;
      beginWeaponThrow(player: SimPlayer, throwId: number, chargeTicks: number): void;
      stepWeaponDropsAndPickups(): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("drop-player")!;
    const m79 = room.getWeaponDefinitions().find((weapon) => weapon.name === "M79")!;
    player.primaryWeaponIndex = m79.index;
    player.weaponIndex = m79.index;
    player.ammoByWeapon[m79.index] = 1;
    player.retainedPoint15X = player.x;
    player.retainedPoint15Y = player.y - 12;
    player.retainedPoint16X = player.x;
    player.retainedPoint16Y = player.y - 10;
    player.input.aimX = player.x + 500;
    player.input.aimY = player.y - 12;
    const throwVelocity = thrownWeaponPickupVelocity(player);
    expect(throwVelocity.x).toBeCloseTo(90.3, 5);
    expect(throwVelocity.y).toBe(0);
    debug.beginWeaponThrow(player, 1, 0);
    for (let tick = 0; tick < 18; tick += 1) debug.stepWeaponDropsAndPickups();
    expect(debug.weaponPickups.size).toBe(0);
    expect(player).toMatchObject({ bodyAnimation: "throwWeapon", bodyFrame: 19 });
    debug.stepWeaponDropsAndPickups();
    const dropped = [...debug.weaponPickups.values()][0];
    expect(dropped).toMatchObject({ weaponName: "M79", ammo: 1, ageTicks: 1 });
    expect(dropped.vx).toBeGreaterThan(89);
    expect(dropped.x).toBeGreaterThan(player.retainedPoint16X!);
    expect(room.getWeaponDefinitions()[player.weaponIndex].name).toBe("Punch");
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!predicate()) {
    if (performance.now() >= deadline) {
      throw new Error("Timed out waiting for room message");
    }
    await Bun.sleep(1);
  }
}
