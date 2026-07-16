import type { ServerWebSocket } from "bun";
import type {
  MapListResponse,
  MapResponse,
  WeaponListResponse,
  WebTransportConfigResponse,
} from "../shared/protocol";
import { DEFAULT_WEAPON_INDEX } from "../shared/weapons";
import { DEFAULT_MAP, listMaps, loadMap, normalizeMapName } from "./maps";
import { RoomRegistry } from "./roomRegistry";
import { bundleClient, serveAsset, servePublic } from "./static";
import { maybeStartWebTransport } from "./webtransport";

type SocketData = {
  id: string;
};

const port = Number(Bun.env.PORT ?? 3000);
const httpsCertFile = Bun.env.HTTPS_CERT_FILE;
const httpsKeyFile = Bun.env.HTTPS_KEY_FILE;
if (Boolean(httpsCertFile) !== Boolean(httpsKeyFile)) {
  throw new Error("HTTPS_CERT_FILE and HTTPS_KEY_FILE must be set together");
}
const tls = httpsCertFile && httpsKeyFile
  ? { cert: Bun.file(httpsCertFile), key: Bun.file(httpsKeyFile) }
  : undefined;
const rooms = await RoomRegistry.create();
const webTransportConfig: WebTransportConfigResponse = await maybeStartWebTransport(rooms, {
  port: Number(Bun.env.WT_PORT ?? 4433),
  path: Bun.env.WT_PATH,
  certFile: Bun.env.WT_CERT_FILE,
  keyFile: Bun.env.WT_KEY_FILE,
  publicUrl: Bun.env.WT_PUBLIC_URL,
  maxConnections: Bun.env.WT_MAX_CONNECTIONS
    ? Number(Bun.env.WT_MAX_CONNECTIONS)
    : undefined,
});

const server = Bun.serve<SocketData>({
  hostname: "0.0.0.0",
  port,
  tls,
  async fetch(request, server) {
    const url = new URL(request.url);

    if (url.pathname === "/net") {
      const upgraded = server.upgrade(request, {
        data: { id: crypto.randomUUID() },
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed", { status: 400 });
    }

    if (url.pathname === "/api/maps") {
      const response: MapListResponse = {
        maps: await listMaps(),
        defaultMap: DEFAULT_MAP,
      };
      return json(response);
    }

    if (url.pathname === "/api/weapons") {
      const response: WeaponListResponse = {
        weapons: rooms.generalRoom.getWeaponDefinitions(),
        defaultWeaponIndex: DEFAULT_WEAPON_INDEX,
      };
      return json(response);
    }

    if (url.pathname === "/api/transport") {
      return json(webTransportConfig);
    }

    if (url.pathname === "/api/rooms" && request.method === "GET") {
      return json({ rooms: rooms.publicRooms() });
    }

    if (url.pathname === "/api/rooms" && request.method === "POST") {
      try {
        return json(await rooms.createRoom(await request.json()), 201);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : "Could not create room" }, 400);
      }
    }

    if (url.pathname === "/api/rooms/remembered" && request.method === "POST") {
      const body = await request.json().catch(() => ({})) as { rooms?: Array<{ id: string; token: string }> };
      return json({ rooms: rooms.rememberedRooms(Array.isArray(body.rooms) ? body.rooms : []) });
    }

    if (url.pathname.startsWith("/api/map/")) {
      const name = await normalizeMapName(url.pathname.slice("/api/map/".length));
      const response: MapResponse = { map: await loadMap(name) };
      return json(response);
    }

    if (url.pathname === "/client.js") {
      return bundleClient();
    }

    if (url.pathname.startsWith("/assets/")) {
      return serveAsset(url.pathname);
    }

    const publicResponse = await servePublic(url.pathname);
    if (publicResponse) {
      return publicResponse;
    }

    return new Response("Not found", { status: 404 });
  },
  websocket: {
    open(ws: ServerWebSocket<SocketData>) {
      rooms.addConnection({
        id: ws.data.id,
        transport: "websocket",
        sendReliable: (message) => ws.send(message),
        sendUnreliable: (message) => ws.send(message),
      });
    },
    message(ws: ServerWebSocket<SocketData>, message: string | Buffer) {
      rooms.handleRawMessage(ws.data.id, message.toString());
    },
    close(ws: ServerWebSocket<SocketData>) {
      rooms.removeConnection(ws.data.id);
    },
  },
});

console.info(`Soldat web server listening on ${tls ? "https" : "http"}://127.0.0.1:${server.port}`);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
