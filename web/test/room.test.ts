import { describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/shared/protocol";
import { createEmptyInput } from "../src/shared/sim";
import type { SimPlayer } from "../src/shared/sim";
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
      timeLimitMinutes: 10, maxPlayers: 16,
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

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!predicate()) {
    if (performance.now() >= deadline) {
      throw new Error("Timed out waiting for room message");
    }
    await Bun.sleep(1);
  }
}
