import { describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/shared/protocol";
import { createEmptyInput } from "../src/shared/sim";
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

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!predicate()) {
    if (performance.now() >= deadline) {
      throw new Error("Timed out waiting for room message");
    }
    await Bun.sleep(1);
  }
}
