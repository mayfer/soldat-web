import { parseClientMessage } from "../shared/protocol";
import type { Auth, RoomAdmission } from "./auth";
import type { RoomConnection } from "./room";
import type { RoomEndpoint } from "./webtransport";

// Both transports use this boundary. Client-supplied names never reach a room.
export class AuthenticatedEndpoint implements RoomEndpoint {
  private connections = new Map<string, { connection: RoomConnection; admission?: RoomAdmission }>();
  constructor(private rooms: RoomEndpoint, private auth: Auth) {}

  addConnection(connection: RoomConnection): void {
    this.connections.set(connection.id, { connection });
  }

  removeConnection(id: string): void {
    this.connections.delete(id);
    this.rooms.removeConnection(id);
  }

  handleRawMessage(id: string, raw: string | Uint8Array): void {
    if ((typeof raw === "string" ? new TextEncoder().encode(raw).byteLength : raw.byteLength) > 4096) return;
    try {
      this.handleParsedMessage(id, JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)));
    } catch { /* Ignore malformed packets before admission. */ }
  }

  handleParsedMessage(id: string, value: unknown): void {
    const entry = this.connections.get(id);
    const message = parseClientMessage(value);
    if (!entry || !message) return;
    // QUIC datagrams can overtake the reliable hello during reconnects.
    // Ignore early gameplay packets without consuming/rejecting admission.
    if (!entry.admission && message.type !== "hello") return;
    if (!entry.admission && message.type === "hello" && message.authTicket) {
      const admission = this.auth.consumeTicket(message.authTicket);
      if (admission?.roomId === (message.roomId ?? "general")) entry.admission = admission;
      if (entry.admission) {
        const canSend = () => entry.admission && this.auth.admissionValid(entry.admission);
        this.rooms.addConnection({
          ...entry.connection,
          identity: entry.admission.identity,
          roomId: entry.admission.roomId,
          sendReliable: (message) => { if (canSend()) entry.connection.sendReliable(message); },
          sendUnreliable: (message) => { if (canSend()) entry.connection.sendUnreliable(message); },
        });
      }
    }
    const admission = entry.admission;
    if (!admission || !this.auth.admissionValid(admission) || (message.type === "hello" && (message.roomId ?? "general") !== admission.roomId)) {
      entry.connection.sendReliable(JSON.stringify({ type: "notice", message: "Room access expired or invalid. Open the room link to join again." }));
      this.removeConnection(id);
      return;
    }
    this.rooms.handleParsedMessage(id, message.type === "hello" ? { ...message, name: admission.name, authTicket: undefined } : message);
  }
}
