import { privatePlayerName } from "../shared/playerIdentity";
import type { Auth } from "./auth";
import type { RoomRegistry } from "./roomRegistry";

/** Room discovery and admission are shared by the lobby and direct room URLs. */
export class RoomRoutes {
  constructor(private rooms: RoomRegistry, private auth: Auth) {}

  async handle(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path !== "/api/auth/ticket" && path !== "/api/rooms" && !path.startsWith("/api/rooms/")) return undefined;
    if (request.method !== "GET" && request.method !== "POST") return this.json({ error: "Method not allowed" }, 405);
    if (path === "/api/rooms" && request.method === "GET") return this.json({ rooms: this.rooms.publicRooms() });
    if (path === "/api/rooms/remembered" && request.method === "GET") {
      const credentials = url.searchParams.getAll("id").slice(0, 50).map((id) => ({ id }));
      return this.json({ rooms: this.rooms.rememberedRooms(credentials) });
    }
    if (path === "/api/rooms/remembered" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const credentials = Array.isArray(body?.rooms) ? body.rooms.filter((entry: any) => typeof entry?.id === "string").slice(0, 50) : [];
      return this.json({ rooms: this.rooms.rememberedRooms(credentials) });
    }
    const sessionId = this.auth.sessionId(request);
    const identity = sessionId ? this.auth.identity(sessionId) : undefined;
    if (path === "/api/rooms" && request.method === "POST") {
      try {
        const config = await request.json();
        if (config?.visibility !== "private" && identity?.provider !== "x") return this.json({ error: "Sign in with X to create a public room." }, 401);
        return this.json(await this.rooms.createRoom(config), 201);
      } catch (error) {
        return this.json({ error: error instanceof Error ? error.message : "Could not create room" }, 400);
      }
    }
    if (path === "/api/auth/ticket") {
      if (request.method !== "POST") return this.json({ error: "Method not allowed" }, 405);
      const body = await request.json().catch(() => null);
      const room = typeof body?.roomId === "string" ? this.rooms.roomSummary(body.roomId) : undefined;
      if (!room) return this.json({ error: "That room no longer exists." }, 404);
      if (room.humanPlayerCount >= room.maxPlayers) return this.json({ error: "That room is full." }, 409);
      if (room.visibility === "private") {
        const name = privatePlayerName(body.name);
        if (!name) return this.json({ error: "Choose a name of 1–22 characters, without @ or control characters." }, 400);
        const ticket = this.auth.issueTicket({ roomId: room.id, name });
        return this.json({ ticket, name });
      }
      if (identity?.provider !== "x") return this.json({ error: "Sign in with X to join a public room." }, 401);
      const name = `@${identity.username}`;
      const ticket = this.auth.issueTicket({ roomId: room.id, name, identity, sessionId });
      return this.json({ ticket, name });
    }
    const match = /^\/api\/rooms\/([a-z0-9-]+)$/.exec(path);
    if (match && request.method === "GET") {
      const room = this.rooms.roomSummary(match[1]);
      return room ? this.json({ room }) : this.json({ error: "That room no longer exists." }, 404);
    }
    return this.json({ error: "Not found" }, 404);
  }

  private json(value: unknown, status = 200): Response {
    return Response.json(value, { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
}

/** Normalize old game bookmarks without carrying a client map into room state. */
export function canonicalRoomPath(url: URL): string | undefined {
  const root = url.pathname === "/" || url.pathname === "/index.html";
  const legacyRoom = root ? url.searchParams.get("room") : null;
  if (legacyRoom && /^[a-z0-9-]+$/.test(legacyRoom)) {
    const query = new URLSearchParams();
    const authError = url.searchParams.get("authError");
    if (authError) query.set("authError", authError);
    return `/room/${legacyRoom}${query.size ? `?${query}` : ""}`;
  }
  if ((root || /^\/room(?:\/[a-z0-9-]+)?\/?$/.test(url.pathname)) && url.searchParams.has("map")) {
    const clean = new URL(url);
    clean.searchParams.delete("map");
    return `${clean.pathname}${clean.search}`;
  }
  return undefined;
}
