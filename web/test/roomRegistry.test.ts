import { afterEach, describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/shared/protocol";
import { RoomRegistry } from "../src/server/roomRegistry";

let registry: RoomRegistry | undefined;
afterEach(() => registry?.stop());

describe("room registry", () => {
  test("always exposes General Admission and deprioritizes empty user rooms", async () => {
    registry = await RoomRegistry.create();
    await registry.createRoom({ name: "Empty One", modes: ["deathmatch"], maps: ["Arena.pms"] });
    const rooms = registry.publicRooms();
    expect(rooms.find((room) => room.id === "general")?.permanent).toBe(true);
    expect(rooms.at(-1)?.name).toBe("Empty One");
  });

  test("keeps private rooms out of global lists and routes a scoped connection", async () => {
    registry = await RoomRegistry.create();
    const created = await registry.createRoom({
      name: "Secret CTF", visibility: "private", modes: ["ctf"], maps: ["ctf_B2b.pms"],
    });
    expect(created.url).toBe(`/room/${created.room.id}`);
    expect(registry.publicRooms().some((room) => room.id === created.room.id)).toBe(false);
    expect(registry.rememberedRooms([{ id: "unknown" }])).toEqual([]);
    expect(registry.rememberedRooms([{ id: created.room.id }])).toHaveLength(1);

    const messages: ServerMessage[] = [];
    registry.addConnection({
      id: "private-player", roomId: created.room.id, transport: "websocket",
      sendReliable: (json) => messages.push(JSON.parse(json)), sendUnreliable: () => undefined,
    });
    registry.handleParsedMessage("private-player", {
      type: "hello", protocol: PROTOCOL_VERSION, roomId: created.room.id,
    });
    await waitFor(() => messages.some((message) => message.type === "welcome"));
    expect(messages.find((message) => message.type === "welcome")).toMatchObject({ roomId: created.room.id });
  });

  test("bots yield full-room slots to humans and return after humans leave", async () => {
    registry = await RoomRegistry.create();
    const created = await registry.createRoom({
      name: "Bot Handoff", modes: ["deathmatch"], maps: ["Arena.pms"],
      maxPlayers: 2, botCount: 2,
    });
    expect(created.room).toMatchObject({
      playerCount: 2, humanPlayerCount: 0, botPlayerCount: 2, empty: true,
    });

    for (const id of ["human-one", "human-two"]) {
      const messages: ServerMessage[] = [];
      registry.addConnection({
        id, roomId: created.room.id, identity: { provider: "x", xId: id, username: id }, transport: "websocket",
        sendReliable: (json) => messages.push(JSON.parse(json)), sendUnreliable: () => undefined,
      });
      registry.handleParsedMessage(id, {
        type: "hello", protocol: PROTOCOL_VERSION, roomId: created.room.id,
      });
      await waitFor(() => messages.some((message) => message.type === "welcome"));
    }
    expect(registry.publicRooms().find((room) => room.id === created.room.id)).toMatchObject({
      playerCount: 2, humanPlayerCount: 2, botPlayerCount: 0,
    });

    const rejected: ServerMessage[] = [];
    registry.addConnection({
      id: "human-three", roomId: created.room.id, identity: { provider: "x", xId: "3", username: "Third" }, transport: "websocket",
      sendReliable: (json) => rejected.push(JSON.parse(json)), sendUnreliable: () => undefined,
    });
    registry.handleParsedMessage("human-three", {
      type: "hello", protocol: PROTOCOL_VERSION, roomId: created.room.id,
    });
    expect(rejected[0]).toMatchObject({ type: "notice", message: "That room is full" });

    registry.removeConnection("human-one");
    expect(registry.publicRooms().find((room) => room.id === created.room.id)).toMatchObject({
      playerCount: 2, humanPlayerCount: 1, botPlayerCount: 1,
    });
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error("Timed out");
    await Bun.sleep(1);
  }
}
