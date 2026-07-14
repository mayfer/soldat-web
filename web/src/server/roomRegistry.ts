import { PROTOCOL_VERSION, parseClientMessage, type ClientMessage } from "../shared/protocol";
import {
  DEFAULT_ROOM_CONFIG,
  sanitizeRoomConfig,
  type RoomConfig,
  type RoomSummary,
} from "../shared/gameModes";
import { DEFAULT_MAP, listMaps } from "./maps";
import { GameRoom, type RoomConnection } from "./room";

type RoutedConnection = { room: GameRoom; connection: RoomConnection };

export class RoomRegistry {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly tokens = new Map<string, string>();
  private readonly pending = new Map<string, RoomConnection>();
  private readonly routed = new Map<string, RoutedConnection>();
  private availableMaps: string[] = [];

  static async create(): Promise<RoomRegistry> {
    const registry = new RoomRegistry();
    registry.availableMaps = await listMaps();
    const generalConfig: RoomConfig = {
      ...DEFAULT_ROOM_CONFIG,
      maps: registry.availableMaps.length ? registry.availableMaps : [DEFAULT_MAP],
    };
    const room = await GameRoom.create({ id: "general", config: generalConfig, permanent: true });
    room.start();
    registry.rooms.set(room.id, room);
    return registry;
  }

  get generalRoom(): GameRoom {
    const room = this.rooms.get("general");
    if (!room) throw new Error("General Admission room is missing");
    return room;
  }

  addConnection(connection: RoomConnection): void {
    this.pending.set(connection.id, connection);
  }

  removeConnection(id: string): void {
    this.pending.delete(id);
    const routed = this.routed.get(id);
    if (routed) routed.room.removeConnection(id);
    this.routed.delete(id);
  }

  handleRawMessage(id: string, raw: string | Uint8Array): void {
    const routed = this.routed.get(id);
    if (routed) {
      routed.room.handleRawMessage(id, raw);
      return;
    }
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    if (new TextEncoder().encode(text).byteLength > 4_096) {
      this.rejectPending(id, "Oversized packet ignored");
      return;
    }
    try {
      this.handleParsedMessage(id, JSON.parse(text));
    } catch {
      this.rejectPending(id, "Malformed packet ignored");
    }
  }

  handleParsedMessage(id: string, value: unknown): void {
    const routed = this.routed.get(id);
    if (routed) {
      routed.room.handleParsedMessage(id, value);
      return;
    }
    const message = parseClientMessage(value);
    if (!message || message.type !== "hello") {
      this.rejectPending(id, "Join a room before sending game input");
      return;
    }
    this.routeHello(id, message);
  }

  async createRoom(value: unknown): Promise<{ room: RoomSummary; token?: string }> {
    const config = sanitizeRoomConfig(value, this.availableMaps);
    const id = uniqueRoomId(config.name, this.rooms);
    const room = await GameRoom.create({ id, config });
    room.start();
    this.rooms.set(id, room);
    if (config.visibility === "private") {
      const token = randomToken();
      this.tokens.set(id, token);
      return { room: room.summary(), token };
    }
    return { room: room.summary() };
  }

  publicRooms(): RoomSummary[] {
    return this.sortRooms(
      [...this.rooms.values()].filter((room) => room.config.visibility === "public").map((room) => room.summary()),
    );
  }

  rememberedRooms(credentials: Array<{ id: string; token: string }>): RoomSummary[] {
    const rooms: RoomSummary[] = [];
    for (const credential of credentials.slice(0, 50)) {
      const room = this.rooms.get(credential.id);
      if (room?.config.visibility === "private" && this.tokens.get(room.id) === credential.token) {
        rooms.push(room.summary());
      }
    }
    return this.sortRooms(rooms);
  }

  stop(): void {
    for (const room of this.rooms.values()) room.stop();
  }

  private routeHello(id: string, message: Extract<ClientMessage, { type: "hello" }>): void {
    const connection = this.pending.get(id);
    if (!connection) return;
    const room = this.rooms.get(message.roomId ?? "general");
    if (!room) {
      this.rejectPending(id, "That room no longer exists");
      return;
    }
    if (room.config.visibility === "private" && this.tokens.get(room.id) !== message.roomToken) {
      this.rejectPending(id, "Private room key is invalid");
      return;
    }
    if (message.protocol !== PROTOCOL_VERSION) {
      this.rejectPending(id, `Protocol mismatch (server ${PROTOCOL_VERSION}, client ${message.protocol})`);
      return;
    }
    if (!room.prepareHumanSlot()) {
      this.rejectPending(id, "That room is full");
      return;
    }
    this.pending.delete(id);
    this.routed.set(id, { room, connection });
    room.addConnection(connection);
    room.handleParsedMessage(id, message);
  }

  private rejectPending(id: string, message: string): void {
    const connection = this.pending.get(id);
    connection?.sendReliable(JSON.stringify({ type: "notice", message }));
  }

  private sortRooms(rooms: RoomSummary[]): RoomSummary[] {
    return rooms.sort((a, b) => {
      const aGroup = a.humanPlayerCount > 0 ? 0 : a.permanent ? 1 : 2;
      const bGroup = b.humanPlayerCount > 0 ? 0 : b.permanent ? 1 : 2;
      return aGroup - bGroup || b.humanPlayerCount - a.humanPlayerCount || a.name.localeCompare(b.name);
    });
  }
}

function uniqueRoomId(name: string, rooms: Map<string, GameRoom>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "room";
  let id = base;
  let suffix = 2;
  while (rooms.has(id)) id = `${base}-${suffix++}`;
  return id;
}

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
