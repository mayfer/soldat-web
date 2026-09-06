import { PROTOCOL_VERSION, parseClientMessage, type ClientMessage } from "../shared/protocol";
import {
  DEFAULT_ROOM_CONFIG,
  inferredMapModes,
  sanitizeRoomConfig,
  type RoomConfig,
  type RoomSummary,
} from "../shared/gameModes";
import { DEFAULT_MAP, listMaps } from "./maps";
import { GameRoom, type RoomConnection } from "./room";

import type { StatsStore } from "./stats";

type RoutedConnection = { room: GameRoom; connection: RoomConnection };

export class RoomRegistry {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly pending = new Map<string, RoomConnection>();
  private readonly routed = new Map<string, RoutedConnection>();
  private availableMaps: string[] = [];

  constructor(private readonly stats?: StatsStore) {}

  static async create(stats?: StatsStore): Promise<RoomRegistry> {
    const registry = new RoomRegistry(stats);
    registry.availableMaps = await listMaps();
    const maps = registry.availableMaps.length ? registry.availableMaps : [DEFAULT_MAP];
    const presets: Array<{ id: string; name: string; mode?: RoomConfig['modes'][number] }> = [
      { id: 'general', name: 'General Admission' },
      { id: 'open-deathmatch', name: 'Open Deathmatch', mode: 'deathmatch' },
      { id: 'capture-the-flag', name: 'Capture The Flag', mode: 'ctf' },
      { id: 'knives-only', name: 'Knives Only', mode: 'knifeDeathmatch' },
      { id: 'snipers-only', name: 'Snipers Only', mode: 'sniperDeathmatch' },
    ];
    for (const preset of presets) {
      const rotation = preset.mode ? maps.filter(map => inferredMapModes(map).includes(preset.mode!)) : maps;
      const config: RoomConfig = {
        ...DEFAULT_ROOM_CONFIG, name: preset.name, botCount: 4,
        ...(preset.mode ? { modePolicy: 'fixed', modes: [preset.mode] } : {}),
        maps: rotation.length ? rotation : maps,
      };
      const room = await GameRoom.create({ id: preset.id, config, permanent: true, stats });
      room.start();
      registry.rooms.set(room.id, room);
    }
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

  async createRoom(value: unknown): Promise<{ room: RoomSummary; url: string }> {
    const config = sanitizeRoomConfig(value, this.availableMaps);
    const id = uniqueRoomId(config.name, this.rooms);
    const room = await GameRoom.create({ id, config, stats: config.visibility === "public" ? this.stats : undefined });
    room.start();
    this.rooms.set(id, room);
    return { room: room.summary(), url: `/room/${id}` };
  }

  roomSummary(id: string): RoomSummary | undefined {
    return this.rooms.get(id)?.summary();
  }

  publicRooms(): RoomSummary[] {
    return this.sortRooms(
      [...this.rooms.values()].filter((room) => room.config.visibility === "public").map((room) => room.summary()),
    );
  }

  rememberedRooms(credentials: Array<{ id: string }>): RoomSummary[] {
    const rooms: RoomSummary[] = [];
    for (const credential of credentials.slice(0, 50)) {
      const room = this.rooms.get(credential.id);
      if (room?.config.visibility === "private") {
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
    if (connection.roomId !== room.id || (room.config.visibility === "public" && connection.identity?.provider !== "x")) {
      this.rejectPending(id, "This connection is not authorized for that room");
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
  let id: string;
  do { id = `${base}-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`; } while (rooms.has(id));
  return id;
}
