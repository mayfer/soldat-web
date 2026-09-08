import { describe, expect, test } from "bun:test";
import {
  PROTOCOL_VERSION,
  type ServerMessage,
  type ServerSnapshotMessage,
} from "../src/shared/protocol";
import {
  createEmptyInput,
  SOLDAT_BULLET_GRAVITY_TICK,
  SOLDAT_DEFAULT_HEALTH,
  spawnThrownKnife,
  thrownWeaponPickupVelocity,
} from "../src/shared/sim";
import type { SimPlayer, SimProjectile, SimWeaponPickup } from "../src/shared/sim";
import type { PmsMap } from "../src/shared/pms";
import type { ObjectiveState, RoomConfig } from "../src/shared/gameModes";
import { GameRoom, type RoomConnection } from "../src/server/room";

describe("authoritative room handshake", () => {
  test("a client map request cannot change the room map on join or a later hello", async () => {
    const room = await GameRoom.create({ config: { name: "Server Map", visibility: "public", modePolicy: "fixed", modes: ["deathmatch"], mapPolicy: "fixed", maps: ["Arena.pms"], scoreLimit: 10, timeLimitMinutes: 10, maxPlayers: 16, botCount: 0 } });
    const messages: ServerMessage[] = [];
    room.addConnection({ id: "map-client", transport: "websocket", sendReliable: (json) => { messages.push(JSON.parse(json)); }, sendUnreliable: () => {} });
    room.handleParsedMessage("map-client", { type: "hello", protocol: PROTOCOL_VERSION, map: "Airpirates.pms" });
    await waitFor(() => messages.some((message) => message.type === "welcome"));
    expect(messages.find((message) => message.type === "welcome")).toMatchObject({ map: "Arena.pms" });
    room.handleParsedMessage("map-client", { type: "hello", protocol: PROTOCOL_VERSION, map: "ctf_B2b.pms" });
    expect(room.summary().map).toBe("Arena.pms");
  });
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

describe("authoritative movement input", () => {
  test.each(["websocket", "webtransport"] as const)("%s keeps a jump release and re-press that arrive before the same server tick", async (transport) => {
    const room = await GameRoom.create();
    room.addConnection({
      id: "jump-stream", transport,
      sendReliable: () => {}, sendUnreliable: () => {},
    });
    room.handleParsedMessage("jump-stream", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
      snapshot(): ServerSnapshotMessage;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("jump-stream")!;
    player.input = { ...createEmptyInput(), seq: 10, right: true, jump: true };
    player.legsAnimation = "jumpSide";
    player.legsFrame = 20;
    const release = { ...player.input, seq: 11, jump: false };
    const press = { ...player.input, seq: 12 };
    if (transport === "websocket") {
      room.handleParsedMessage(player.id, { type: "input", input: release });
      room.handleParsedMessage(player.id, { type: "input", input: press });
    } else {
      // The release datagram was lost, but the next packet repeats it.
      room.handleParsedMessage(player.id, { type: "input", input: press, previousInputs: [release] });
      room.handleParsedMessage(player.id, { type: "input", input: press, previousInputs: [release] });
    }

    // Receipt alone cannot acknowledge a tick that has never been simulated.
    expect(debug.snapshot().players[0]!.inputSeq).toBe(10);
    debug.step(1 / 60);
    expect(player.input.seq).toBe(11);
    expect(player.legsAnimation as string).toBe("run");
    player.onGround = true;
    debug.step(1 / 60);
    expect(player.input.seq).toBe(12);
    expect(player.legsAnimation).toBe("jumpSide");
    expect(player.legsFrame).toBe(2);
    expect(debug.snapshot().players[0]!.inputSeq).toBe(12);
  });
});

describe("native roll presentation events", () => {
  test("plays jump.wav once when a valid jump animation starts", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "jumping-player",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("jumping-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("jumping-player")!;
    player.onGround = true;
    player.legsAnimation = "stand";
    player.legsFrame = 1;
    player.legsFrameTick = 0;
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      jump: true,
      aimX: player.x + 100,
      aimY: player.y,
    };
    messages.length = 0;

    debug.step(1 / 60);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "jump",
        playerId: player.id,
        sound: "jump.wav",
      }),
    }));
    debug.step(1 / 60);
    expect(messages.filter(
      (message) => message.type === "event" && message.event.kind === "jump",
    )).toHaveLength(1);
  });

  test("sounds a grounded roll once and keeps the jet backflip silent", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "rolling-player",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("rolling-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("rolling-player")!;

    messages.length = 0;
    player.onGround = true;
    player.direction = 1;
    player.bodyAnimation = "stand";
    player.bodyFrame = 1;
    player.bodyFrameTick = 0;
    player.legsAnimation = "run";
    player.legsFrame = 1;
    player.legsFrameTick = 0;
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      right: true,
      down: true,
      aimX: player.x + 500,
      aimY: player.y,
    };
    debug.step(1 / 60);

    expect(player.bodyAnimation as string).toBe("roll");
    expect(
      messages.filter(
        (message) => message.type === "event" && message.event.kind === "roll",
      ),
    ).toHaveLength(1);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "roll",
        playerId: player.id,
        sound: "roll.wav",
      }),
    }));

    debug.step(1 / 60);
    expect(
      messages.filter(
        (message) => message.type === "event" && message.event.kind === "roll",
      ),
    ).toHaveLength(1);

    messages.length = 0;
    player.onGround = false;
    player.direction = 1;
    player.bodyAnimation = "stand";
    player.bodyFrame = 1;
    player.bodyFrameTick = 0;
    player.legsAnimation = "jumpSide";
    player.legsFrame = 1;
    player.legsFrameTick = 0;
    player.input = {
      ...createEmptyInput(),
      seq: 2,
      left: true,
      jet: true,
      aimX: player.x + 500,
      aimY: player.y,
    };
    debug.step(1 / 60);

    expect(player.bodyAnimation as string).toBe("rollBack");
    expect(
      messages.some(
        (message) => message.type === "event" && message.event.kind === "roll",
      ),
    ).toBe(false);
  });

  test("plays throwgun once on native ThrowWeapon frame 2, not on release", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "throw-sound-player",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("throw-sound-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("throw-sound-player")!;
    messages.length = 0;
    player.bodyAnimation = "throwWeapon";
    player.bodyFrame = 2;
    player.bodyFrameTick = 0;
    player.bodyAnimationSpeed = 2;
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      throwWeapon: true,
      aimX: player.x + 500,
      aimY: player.y,
    };

    debug.step(1 / 60);
    debug.step(1 / 60);

    const throwEvents = messages.filter(
      (message) =>
        message.type === "event" && message.event.kind === "weaponThrow",
    );
    expect(throwEvents).toHaveLength(1);
    expect(throwEvents[0]).toEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        playerId: player.id,
        sound: "throwgun.wav",
      }),
    }));
  });
});

describe("authoritative pose snapshots", () => {
  test("propagates the retained pre-DoAnimation frame and roll offset", async () => {
    const room = await GameRoom.create();
    room.addConnection({
      id: "pose-player",
      transport: "websocket",
      sendReliable: () => undefined,
      sendUnreliable: () => undefined,
    });
    room.handleParsedMessage("pose-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      snapshot(): ServerSnapshotMessage;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("pose-player")!;
    player.poseLegsFrame = 22;
    player.poseBodyFrame = 21;
    player.poseOffsetX = -1.75;
    player.poseOffsetY = 2.25;

    expect(debug.snapshot().players[0]).toMatchObject({
      id: player.id,
      poseLegsFrame: 22,
      poseBodyFrame: 21,
      poseOffsetX: -1.75,
      poseOffsetY: 2.25,
    });
  });
});

describe("manual reload and native map kits", () => {
  test("reloads a partial magazine from the R-key input exactly once", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "reload-player",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("reload-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("reload-player")!;
    const weapon = room.getWeaponDefinitions()[player.weaponIndex]!;
    player.ammoByWeapon[weapon.index] = Math.max(1, weapon.ammo - 7);
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      reload: true,
      weaponIndex: weapon.index,
      aimX: player.x + 100,
      aimY: player.y,
    };
    messages.length = 0;

    debug.step(1 / 60);
    expect(player.ammoByWeapon[weapon.index]).toBe(0);
    expect(player.reloadTimer).toBeGreaterThan(0);
    expect(messages.filter(
      (message) => message.type === "event" && message.event.kind === "reload",
    )).toHaveLength(1);

    for (let tick = 0; tick < weapon.reloadTimeTicks; tick += 1) {
      debug.step(1 / 60);
    }
    expect(player.ammoByWeapon[weapon.index]).toBe(weapon.ammo);
    expect(player.reloadTimer).toBe(0);
    expect(messages.filter(
      (message) => message.type === "event" && message.event.kind === "reload",
    )).toHaveLength(1);
  });

  test("gives a fresh grenade press priority over simultaneous reload", async () => {
    const room = await GameRoom.create();
    room.addConnection({
      id: "action-conflict-player",
      transport: "websocket",
      sendReliable: () => undefined,
      sendUnreliable: () => undefined,
    });
    room.handleParsedMessage("action-conflict-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("action-conflict-player")!;
    const weapon = room.getWeaponDefinitions()[player.weaponIndex]!;
    player.ammoByWeapon[weapon.index] = Math.max(1, weapon.ammo - 1);
    room.handleParsedMessage("action-conflict-player", {
      type: "input",
      input: {
        ...createEmptyInput(),
        seq: 1,
        grenade: true,
        reload: true,
        weaponIndex: weapon.index,
        aimX: player.x + 100,
        aimY: player.y,
      },
    });

    debug.step(1 / 60);
    expect(player.input).toMatchObject({ grenade: true, reload: false });
    expect(player.bodyAnimation).toBe("throw");
    expect(player.reloadTimer).toBe(0);
  });

  test("spawns map-authored kits by default, heals on pickup, and honors the room toggle", async () => {
    const config: RoomConfig = {
      name: "Kit Test", visibility: "public", modePolicy: "fixed", modes: ["deathmatch"],
      mapPolicy: "fixed", maps: ["Arena.pms"], scoreLimit: 30,
      timeLimitMinutes: 10, maxPlayers: 8, botCount: 0, kitsEnabled: true,
    };
    const room = await GameRoom.create({ id: "kit-test", config });
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "kit-player", transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("kit-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      mapKits: Map<number, {
        id: number;
        kind: "medical" | "grenade";
        x: number;
        y: number;
        respawnTicks: number;
      }>;
      stepMapKits(): void;
      snapshot(): ServerSnapshotMessage;
    };
    await waitFor(() => debug.players.size === 1);
    expect([...debug.mapKits.values()].filter((kit) => kit.kind === "medical")).toHaveLength(5);
    expect([...debug.mapKits.values()].filter((kit) => kit.kind === "grenade")).toHaveLength(4);
    expect(debug.snapshot().pickups.filter((pickup) => pickup.weaponName === "Medical Kit")).toHaveLength(5);

    const player = debug.players.get("kit-player")!;
    const medical = [...debug.mapKits.values()].find((kit) => kit.kind === "medical")!;
    player.health = 25;
    player.x = medical.x;
    player.y = medical.y + 12;
    messages.length = 0;
    debug.stepMapKits();
    expect(player.health).toBe(SOLDAT_DEFAULT_HEALTH);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "kitPickup",
        playerId: player.id,
        weaponName: "Medical Kit",
        sound: "takemedikit.wav",
      }),
    }));
    expect(medical.respawnTicks).toBe(20 * 60);
    expect(debug.snapshot().pickups.some((pickup) => pickup.id === medical.id)).toBe(false);
    for (let tick = 0; tick < 20 * 60 - 1; tick += 1) {
      debug.stepMapKits();
    }
    expect(debug.snapshot().pickups.some((pickup) => pickup.id === medical.id)).toBe(false);
    debug.stepMapKits();
    expect(debug.snapshot().pickups.some((pickup) => pickup.id === medical.id)).toBe(true);

    const disabledRoom = await GameRoom.create({
      id: "kits-off",
      config: { ...config, kitsEnabled: false },
    });
    const disabledDebug = disabledRoom as unknown as { mapKits: Map<number, unknown> };
    expect(disabledDebug.mapKits.size).toBe(0);
  });

  test("throws the starting frag grenade with E and makes grenade kits usable", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "grenade-player",
      transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("grenade-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      projectiles: Map<number, SimProjectile>;
      grenadeAmmo: Map<string, number>;
      mapKits: Map<number, { kind: "medical" | "grenade"; x: number; y: number }>;
      step(dt: number): void;
      stepMapKits(): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("grenade-player")!;
    for (const kit of debug.mapKits.values()) {
      kit.x = 1_000_000;
      kit.y = 1_000_000;
    }
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      grenade: true,
      weaponIndex: player.weaponIndex,
      aimX: player.x + 200,
      aimY: player.y - 12,
    };
    messages.length = 0;

    for (let tick = 0; tick < 14; tick += 1) debug.step(1 / 60);
    player.input.grenade = false;
    debug.step(1 / 60);

    expect(debug.grenadeAmmo.get(player.id)).toBe(0);
    expect([...debug.projectiles.values()]).toContainEqual(expect.objectContaining({
      ownerId: player.id,
      weaponName: "Grenade",
      bulletStyle: 2,
      explosionKind: "frag",
    }));
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "grenadePin",
        playerId: player.id,
        sound: "grenade-pullout.wav",
      }),
    }));
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "grenadeThrow",
        playerId: player.id,
        sound: "grenade-throw.wav",
      }),
    }));

    const grenadeKit = [...debug.mapKits.values()].find((kit) => kit.kind === "grenade")!;
    grenadeKit.x = player.x;
    grenadeKit.y = player.y - 12;
    debug.stepMapKits();
    expect(debug.grenadeAmmo.get(player.id)).toBe(2);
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
    const messages: ServerMessage[] = [];
    for (const id of ["alpha-player", "bravo-player"]) {
      room.addConnection({
        id, transport: "websocket",
        sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
        sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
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
    messages.length = 0;
    debug.stepRoundAndObjectives();
    expect(bravoFlag).toMatchObject({ status: "carried", carrierId: alpha.id });
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "objectivePickup",
        playerId: alpha.id,
        objectiveKind: "bravo",
        sound: "capture.wav",
      }),
    }));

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
    messages.length = 0;
    debug.stepRoundAndObjectives();
    expect(debug.teamScores[1]).toBe(1);
    expect(bravoFlag.status).toBe("base");
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "objectiveCapture",
        playerId: alpha.id,
        team: 1,
        message: "Alpha Team Scores!",
        sound: "ctf.wav",
        soundGlobal: true,
      }),
    }));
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

describe("live loadout and team selection", () => {
  test("replaces the primary immediately, retains the knife, and allows solo-mode teams", async () => {
    const room = await GameRoom.create();
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "loadout-player",
      transport: "webtransport",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("loadout-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      resetPlayerWeapons(player: SimPlayer): void;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("loadout-player")!;
    const m79 = room.getWeaponDefinitions().find((weapon) => weapon.name === "M79")!;
    const knife = room.getWeaponDefinitions().find((weapon) => weapon.name === "Combat Knife")!;
    const bow = room.getWeaponDefinitions().find((weapon) => weapon.name === "Rambo Bow")!;
    messages.length = 0;

    room.handleParsedMessage(player.id, {
      type: "loadout",
      primaryWeaponIndex: m79.index,
    });

    expect(player).toMatchObject({
      weaponIndex: m79.index,
      primaryWeaponIndex: m79.index,
      preferredPrimaryWeaponIndex: m79.index,
      secondaryWeaponIndex: knife.index,
    });
    expect(player.ammoByWeapon[m79.index]).toBe(0);
    expect(player.reloadTimer).toBe(m79.reloadTimeTicks / 60);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "weaponSwitch",
        playerId: player.id,
        weaponName: "M79",
      }),
    }));

    room.handleParsedMessage(player.id, {
      type: "input",
      input: {
        ...createEmptyInput(),
        seq: 1,
        weaponIndex: knife.index,
      },
    });
    debug.step(1 / 60);
    expect(player.weaponIndex).toBe(knife.index);

    // A death/round weapon reset preserves the chosen live primary.
    debug.resetPlayerWeapons(player);
    expect(player.weaponIndex).toBe(m79.index);
    expect(player.primaryWeaponIndex).toBe(m79.index);
    expect(player.secondaryWeaponIndex).toBe(knife.index);

    // Bonus/map weapons cannot be injected into the persistent loadout.
    room.handleParsedMessage(player.id, {
      type: "loadout",
      primaryWeaponIndex: bow.index,
    });
    expect(player.primaryWeaponIndex).toBe(m79.index);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "notice",
      message: "That primary weapon is not available in this mode",
    }));

    const position = { x: player.x, y: player.y };
    room.handleParsedMessage(player.id, { type: "team", team: 2 });
    expect(player.team).toBe(2);
    expect({ x: player.x, y: player.y }).toEqual(position);
    room.handleParsedMessage(player.id, { type: "team", team: 0 });
    expect(player.team).toBe(0);
  });
});

describe("native Punch and Combat Knife cadence", () => {
  test("fires only on Punch frame 11 without ammo reloads or punch audio", async () => {
    const config: RoomConfig = {
      name: "Melee Cadence",
      visibility: "public",
      modePolicy: "fixed",
      modes: ["deathmatch"],
      mapPolicy: "fixed",
      maps: ["Arena.pms"],
      scoreLimit: 30,
      timeLimitMinutes: 10,
      maxPlayers: 8,
      botCount: 0,
    };
    const room = await GameRoom.create({ id: "melee-cadence", config });
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "melee-player",
      transport: "webtransport",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
    });
    room.handleParsedMessage("melee-player", {
      type: "hello",
      protocol: PROTOCOL_VERSION,
    });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      step(dt: number): void;
    };
    await waitFor(() => debug.players.size === 1);
    const player = debug.players.get("melee-player")!;
    const knife = room.getWeaponDefinitions().find((weapon) => weapon.name === "Combat Knife")!;
    const punch = room.getWeaponDefinitions().find((weapon) => weapon.name === "Punch")!;
    player.weaponIndex = knife.index;
    player.primaryWeaponIndex = knife.index;
    player.input = {
      ...createEmptyInput(),
      seq: 1,
      fire: true,
      weaponIndex: knife.index,
      aimX: player.x + 500,
      aimY: player.y,
    };
    messages.length = 0;

    for (let tick = 0; tick < 10; tick += 1) debug.step(1 / 60);
    expect(messages.filter(isFireEvent)).toHaveLength(0);
    debug.step(1 / 60);

    expect(messages.filter(isFireEvent)).toHaveLength(1);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "fire",
        weaponName: "Combat Knife",
        sound: "knife.wav",
      }),
    }));
    expect(messages.some(
      (message) => message.type === "event" && message.event.kind === "reload",
    )).toBe(false);
    expect(player.ammoByWeapon[knife.index]).toBe(1);
    expect(player.reloadTimer).toBe(0);
    expect(player.fireCooldown).toBe(0);

    player.weaponIndex = punch.index;
    player.primaryWeaponIndex = punch.index;
    player.input.weaponIndex = punch.index;
    player.bodyAnimation = "stand";
    player.bodyFrame = 1;
    player.bodyFrameTick = 0;
    messages.length = 0;
    for (let tick = 0; tick < 11; tick += 1) debug.step(1 / 60);

    const [punchEvent] = messages.filter(isFireEvent);
    expect(punchEvent).toMatchObject({
      type: "event",
      event: { kind: "fire", weaponName: "Punch" },
    });
    if (punchEvent?.type === "event") {
      expect(punchEvent.event.sound).toBeUndefined();
    }
    expect(messages.some(
      (message) => message.type === "event" && message.event.kind === "reload",
    )).toBe(false);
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
    const messages: ServerMessage[] = [];
    room.addConnection({
      id: "knife-player", transport: "webtransport",
      sendReliable: (json) => messages.push(JSON.parse(json) as ServerMessage),
      sendUnreliable: () => undefined,
    });
    room.handleParsedMessage("knife-player", { type: "hello", protocol: PROTOCOL_VERSION });
    const debug = room as unknown as {
      players: Map<string, SimPlayer>;
      projectiles: Map<number, SimProjectile>;
      weaponPickups: Map<number, SimWeaponPickup>;
      map: PmsMap;
      snapshot(): ServerSnapshotMessage;
      beginWeaponThrow(player: SimPlayer, throwId: number, chargeTicks: number): void;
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
    const ak = room.getWeaponDefinitions().find((weapon) => weapon.name === "Ak-74")!;
    room.handleParsedMessage(player.id, {
      type: "loadout",
      primaryWeaponIndex: ak.index,
    });
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Combat Knife");
    expect((room.getWeaponDefinitions()[player.secondaryWeaponIndex!]).name).toBe("Punch");
    player.bodyAnimation = "roll";
    debug.beginWeaponThrow(player, 90, 30);
    expect(debug.projectiles.size).toBe(0);
    expect(player.weaponIndex).toBe(knife.index);
    player.bodyAnimation = "rollBack";
    debug.beginWeaponThrow(player, 91, 30);
    expect(debug.projectiles.size).toBe(0);
    expect(player.weaponIndex).toBe(knife.index);
    player.bodyAnimation = "stand";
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
    expect(fullThrow.gravityScale).toBe(
      SOLDAT_BULLET_GRAVITY_TICK * 60 * 60 / 1150,
    );

    player.fireVelocityX = 240;
    player.fireVelocityY = 60;
    const stockMovingThrow = spawnThrownKnife(-3, player, knife, 3, 30);
    expect(stockMovingThrow.vx).toBe(780);
    expect(stockMovingThrow.vy).toBe(60);
    player.fireVelocityX = 600;
    player.fireVelocityY = 0;
    const fastMovingThrow = spawnThrownKnife(-7, player, knife, 7, 30);
    expect(fastMovingThrow.vx).toBe(1140);
    expect(fastMovingThrow.vy).toBe(0);
    player.fireVelocityX = 240;
    player.fireVelocityY = 60;
    const moddedMovingThrow = spawnThrownKnife(
      -4, player, { ...knife, inheritedVelocity: 0.5 }, 4, 30,
    );
    expect(moddedMovingThrow.vx).toBe(780);
    expect(moddedMovingThrow.vy).toBe(60);
    player.fireVelocityX = undefined;
    player.fireVelocityY = undefined;

    const releaseAimX = player.x + 500;
    const releaseAimY = player.y;
    room.handleParsedMessage(player.id, {
      type: "input",
      input: {
        ...createEmptyInput(), seq: 1, throwWeapon: true,
        aimX: releaseAimX, aimY: releaseAimY,
      },
    });
    debug.step(1 / 60);
    expect(player.bodyAnimation as string).toBe("throwWeapon");
    expect(player.bodyAnimationSpeed).toBe(2);
    expect(debug.projectiles.size).toBe(0);

    const releaseLaunchX = Math.fround(player.retainedPoint16X! + 0.5);
    const releaseLaunchY = Math.fround(player.retainedPoint16Y! - 0.25);
    const releaseVelocityX = Math.fround(7.2);
    const releaseVelocityY = Math.fround(-5.4);
    room.handleParsedMessage(player.id, {
      type: "input",
      input: {
        ...createEmptyInput(), seq: 2, throwId: 1, throwChargeTicks: 30,
        // Simulate a dropped release packet: the next cumulative sample has
        // already locally switched to Punch, but must still carry the throw.
        weaponIndex: player.secondaryWeaponIndex!,
        aimX: releaseAimX, aimY: releaseAimY,
        throwLaunchX: releaseLaunchX,
        throwLaunchY: releaseLaunchY,
        throwVelocityX: releaseVelocityX,
        throwVelocityY: releaseVelocityY,
      },
    });
    // A charged release may arrive after ThrowWeapon has progressed beyond
    // Stand's 17 frames. The post-step weapon replacement must not leave the
    // sampled pose as the impossible pair `stand + 19`.
    player.bodyAnimation = "throwWeapon";
    player.bodyFrame = 19;
    player.bodyFrameTick = 0;
    expect(debug.projectiles.size).toBe(0);
    debug.step(1 / 60);
    expect(debug.projectiles.size).toBe(1);
    expect(String(player.bodyAnimation)).toBe("stand");
    expect(player.bodyFrame).toBe(1);
    expect(player.poseBodyFrame).toBe(1);
    const thrown = [...debug.projectiles.values()][0];
    expect(thrown).toMatchObject({ bulletStyle: 13, weaponName: "Combat Knife", pelletIndex: 0 });
    expect(thrown.fireId >>> 31).toBe(1);
    // Native ClientBulletSnapshot sends the local release Pos/Velocity. The
    // server must not rebuild them from its now-newer pose and horizontal aim.
    expect(thrown.previousX).toBe(releaseLaunchX);
    expect(thrown.previousY).toBe(releaseLaunchY);
    expect(thrown.x).toBe(Math.fround(releaseLaunchX + releaseVelocityX));
    expect(thrown.y).toBe(Math.fround(
      releaseLaunchY + Math.fround(releaseVelocityY + SOLDAT_BULLET_GRAVITY_TICK),
    ));
    expect(thrown.vx).toBe(Math.fround(releaseVelocityX * 0.99) * 60);
    expect(thrown.vy).toBe(
      Math.fround(Math.fround(releaseVelocityY + SOLDAT_BULLET_GRAVITY_TICK) * 0.99) * 60,
    );
    const thrownSnapshot = debug.snapshot().projectiles[0];
    expect(thrownSnapshot).toMatchObject({
      x: thrown.x,
      y: thrown.y,
      previousX: thrown.previousX,
      previousY: thrown.previousY,
      vx: thrown.vx,
      vy: thrown.vy,
      timeoutTicks: Math.round(thrown.ttl * 60),
    });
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
    expect((room.getWeaponDefinitions()[player.weaponIndex]).name).toBe("Punch");
    pickup.x = player.x;
    pickup.y = player.y;
    pickup.oldX = player.x;
    pickup.oldY = player.y;
    pickup.point2X = player.x;
    pickup.point2Y = player.y + 7.2;
    pickup.point2OldX = pickup.point2X;
    pickup.point2OldY = pickup.point2Y;
    pickup.staticType = true;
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
    messages.length = 0;
    debug.step(1 / 60);
    expect(debug.projectiles.size).toBe(0);
    expect(messages).toContainEqual(expect.objectContaining({
      type: "event",
      event: expect.objectContaining({
        kind: "projectileTerminate",
        playerId: player.id,
        fireId: fullThrow.fireId,
        bulletStyle: 13,
      }),
    }));
    const impactPickup = [...debug.weaponPickups.values()][0];
    expect(impactPickup).toMatchObject({
      weaponName: "Combat Knife", ammo: 1,
    });
    expect(typeof impactPickup.point2X).toBe("number");
    expect(typeof impactPickup.point2Y).toBe("number");
    // Combat Knife is style 24, outside Things.pas's generic gun-throw
    // velocity branch, and a Thing created by Bullets is updated this tick.
    expect(impactPickup.ageTicks).toBe(1);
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
    player.vx = 180;
    player.vy = -60;
    const movingThrowVelocity = thrownWeaponPickupVelocity(player);
    expect(movingThrowVelocity.x).toBeCloseTo(270.3, 4);
    expect(movingThrowVelocity.y).toBe(-60);
    debug.beginWeaponThrow(player, 1, 0);
    for (let tick = 0; tick < 18; tick += 1) debug.stepWeaponDropsAndPickups();
    expect(debug.weaponPickups.size).toBe(0);
    expect(player).toMatchObject({ bodyAnimation: "throwWeapon", bodyFrame: 19 });
    debug.stepWeaponDropsAndPickups();
    const dropped = [...debug.weaponPickups.values()][0];
    expect(dropped).toMatchObject({ weaponName: "M79", ammo: 1, ageTicks: 1 });
    expect(dropped.vx).toBeCloseTo(movingThrowVelocity.x * 0.994, 4);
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

function isFireEvent(message: ServerMessage): boolean {
  return message.type === "event" && message.event.kind === "fire";
}
