import { afterEach, describe, expect, test } from "bun:test";
import { Auth } from "../src/server/auth";
import { RoomRegistry } from "../src/server/roomRegistry";
import { RoomRoutes, canonicalRoomPath } from "../src/server/roomRoutes";
import { AuthenticatedEndpoint } from "../src/server/authenticatedEndpoint";
import { StatsStore } from "../src/server/stats";
import { privatePlayerName } from "../src/shared/playerIdentity";
import { PROTOCOL_VERSION, type ServerMessage } from "../src/shared/protocol";

const origin = "https://soldat.example";
const registries: RoomRegistry[] = [];
const stores: StatsStore[] = [];
afterEach(() => { for (const room of registries.splice(0)) room.stop(); for (const store of stores.splice(0)) store.close(); });
const req = (path: string, body?: unknown, cookie = "", requestOrigin = origin) => new Request(`${origin}${path}`, {
  method: body === undefined ? "GET" : "POST", headers: { origin: requestOrigin, cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function setup() {
  const stats = new StatsStore(":memory:"); stores.push(stats);
  const rooms = await RoomRegistry.create(stats); registries.push(rooms);
  const auth = new Auth({ clientId: "id", clientSecret: "secret", fetch: (async (url: unknown) => Response.json(String(url).endsWith("/token") ? { access_token: "token" } : { data: { id: "x-account", username: "RealUser" } })) as typeof fetch });
  return { rooms, auth, routes: new RoomRoutes(rooms, auth), endpoint: new AuthenticatedEndpoint(rooms, auth), stats };
}
async function signIn(auth: Auth) {
  const start = (await auth.handle(req("/auth/x?returnTo=/room")))!;
  const state = new URL(start.headers.get("location")!).searchParams.get("state");
  const oauthCookie = start.headers.getSetCookie()[0].split(";")[0];
  const callback = (await auth.handle(new Request(`${origin}/auth/x/callback?state=${state}&code=code`, { headers: { cookie: oauthCookie } })))!;
  return callback.headers.getSetCookie().find((value) => value.startsWith("soldat_session="))!.split(";")[0];
}
async function createPrivate(routes: RoomRoutes) {
  const response = (await routes.handle(req("/api/rooms", { name: "Friends Night", visibility: "private", modes: ["ctf"], maps: ["ctf_B2b.pms"], scoreLimit: 5, timeLimitMinutes: 15 })))!;
  expect(response.status).toBe(201);
  return await response.json() as { room: { id: string }; url: string };
}

describe("room URLs and admission policies", () => {
  test("remembered discovery works without an Origin header and cross-origin room creation is allowed", async () => {
    const { routes } = await setup();
    const { room } = await createPrivate(routes);
    const response = (await routes.handle(new Request(`${origin}/api/rooms/remembered?id=${room.id}&id=unknown`)))!;
    expect(response.status).toBe(200);
    expect((await response.json()).rooms.map((entry: { id: string }) => entry.id)).toEqual([room.id]);
    const empty = (await routes.handle(new Request(`${origin}/api/rooms/remembered`)))!;
    expect(await empty.json()).toEqual({ rooms: [] });
    expect((await routes.handle(req("/api/rooms", { visibility: "private" }, "", "https://other.example")))!.status).toBe(201);
  });
  test("canonicalizes old room/map links and strips map parameters from room URLs", () => {
    expect(canonicalRoomPath(new URL("http://127.0.0.1:3000/?room=general&map=Airpirates.pms"))).toBe("/room/general");
    expect(canonicalRoomPath(new URL(`${origin}/room/friends-123?map=Airpirates.pms&authError=denied`))).toBe("/room/friends-123?authError=denied");
    expect(canonicalRoomPath(new URL(`${origin}/?map=Airpirates.pms`))).toBe("/");
    expect(canonicalRoomPath(new URL(`${origin}/room/general`))).toBeUndefined();
    expect(canonicalRoomPath(new URL(`${origin}/api/map/Airpirates.pms`))).toBeUndefined();
    expect(canonicalRoomPath(new URL(`${origin}/?room=//evil.example&map=Airpirates.pms`))).toBe("/?room=%2F%2Fevil.example");
  });
  test("creates unlisted rooms anonymously with unique share URLs and retained configuration", async () => {
    const { routes, rooms } = await setup();
    const [first, second] = await Promise.all([createPrivate(routes), createPrivate(routes)]);
    expect(first.room.id).not.toBe(second.room.id);
    expect(first.room.id).toMatch(/^friends-night-[a-f0-9]{24}$/);
    expect(first.url).toBe(`/room/${first.room.id}`);
    expect(rooms.publicRooms().some((room) => room.id === first.room.id)).toBe(false);
    const direct = (await routes.handle(req(`/api/rooms/${first.room.id}`)))!;
    expect((await direct.json()).room).toMatchObject({ name: "Friends Night", visibility: "private", mode: "ctf", map: "ctf_B2b.pms" });
    expect((await routes.handle(req("/api/rooms/unknown-room")))!.status).toBe(404);
  });
  test("requires X for public creation and admission and always supplies the @handle", async () => {
    const { routes, auth } = await setup();
    expect((await routes.handle(req("/api/rooms", { visibility: "public" })))!.status).toBe(401);
    expect((await routes.handle(req("/api/auth/ticket", { roomId: "general", name: "Impostor" })))!.status).toBe(401);
    const cookie = await signIn(auth);
    const created = (await routes.handle(req("/api/rooms", { visibility: "public", name: "Public Play" }, cookie)))!;
    expect(created.status).toBe(201);
    const body = await created.json();
    const response = (await routes.handle(req("/api/auth/ticket", { roomId: body.room.id, name: "Impostor" }, cookie)))!;
    const admission = auth.consumeTicket((await response.json()).ticket)!;
    expect(admission).toMatchObject({ roomId: body.room.id, name: "@RealUser", identity: { xId: "x-account", username: "RealUser", provider: "x" } });
  });
  test("private rooms require manual names even with X login, reject @, and leave the X session intact", async () => {
    const { routes, auth } = await setup();
    const { room } = await createPrivate(routes);
    const cookie = await signIn(auth);
    const original = auth.sessionId(req("/", undefined, cookie));
    for (const name of [undefined, "", "  ", "@RealUser", "real@user", "a".repeat(23), "bad\nname", "hidden\u200bname"]) {
      expect((await routes.handle(req("/api/auth/ticket", { roomId: room.id, name }, cookie)))!.status).toBe(400);
    }
    for (const session of ["", cookie]) {
      const response = (await routes.handle(req("/api/auth/ticket", { roomId: room.id, name: " Local Friend " }, session)))!;
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(auth.consumeTicket((await response.json()).ticket)).toEqual({ roomId: room.id, name: "Local Friend" });
    }
    expect(auth.sessionId(req("/", undefined, cookie))).toBe(original);
    expect(privatePlayerName("Çağrı")).toBe("Çağrı");
  });
  test("allows mutations without Origin and rejects unknown rooms", async () => {
    const { routes } = await setup();
    const creation = req("/api/rooms", { visibility: "private" });
    creation.headers.delete("origin");
    expect((await routes.handle(creation))!.status).toBe(201);
    expect((await routes.handle(req("/api/auth/ticket", { roomId: "unknown", name: "Guest" }, "", "https://other.example")))!.status).toBe(404);
    expect((await routes.handle(req("/api/auth/ticket", { roomId: "unknown", name: "Guest" })))!.status).toBe(404);
  });
});

for (const transport of ["websocket", "webtransport"] as const) {
  test(`${transport}: private admissions pin the manual name, exclude global stats, and cannot access another room`, async () => {
    const { routes, endpoint, stats, rooms } = await setup();
    const { room } = await createPrivate(routes);
    const issue = async () => (await (await routes.handle(req("/api/auth/ticket", { roomId: room.id, name: "Local Name" })))!.json()).ticket;
    const connect = (id: string) => {
      const messages: ServerMessage[] = [];
      endpoint.addConnection({ id, transport, sendReliable: (json) => { messages.push(JSON.parse(json)); }, sendUnreliable: () => {} });
      return messages;
    };
    const wrong = connect("wrong-room");
    endpoint.handleParsedMessage("wrong-room", { type: "hello", protocol: PROTOCOL_VERSION, roomId: "general", authTicket: await issue() });
    expect(wrong.some((message) => message.type === "welcome")).toBe(false);
    expect(wrong[0].type).toBe("notice");
    const valid = connect("valid");
    endpoint.handleParsedMessage("valid", { type: "hello", protocol: PROTOCOL_VERSION, roomId: room.id, name: "@Forged", authTicket: await issue() });
    expect(valid.some((message) => message.type === "welcome")).toBe(true);
    const game = (rooms as unknown as { rooms: Map<string, { players: Map<string, { name: string }> }> }).rooms.get(room.id)!;
    expect(game.players.get("valid")?.name).toBe("Local Name");
    endpoint.handleParsedMessage("valid", { type: "hello", protocol: PROTOCOL_VERSION, roomId: room.id, name: "@Changed" });
    expect(game.players.get("valid")?.name).toBe("Local Name");
    expect(stats.dashboard(new URLSearchParams()).totals.players).toBe(0);
    endpoint.handleParsedMessage("valid", { type: "hello", protocol: PROTOCOL_VERSION, roomId: "general", name: "@Forged" });
    expect(valid.at(-1)?.type).toBe("notice");
    const rejoin = connect("rejoin");
    endpoint.handleParsedMessage("rejoin", { type: "hello", protocol: PROTOCOL_VERSION, roomId: room.id, authTicket: await issue() });
    expect(rejoin.some((message) => message.type === "welcome")).toBe(true);
  });
}
