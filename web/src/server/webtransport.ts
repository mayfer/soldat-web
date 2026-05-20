import type { GameRoom } from "./room";

type WebTransportOptions = {
  port: number;
  certFile?: string;
  keyFile?: string;
};

export async function maybeStartWebTransport(
  room: GameRoom,
  options: WebTransportOptions,
): Promise<void> {
  if (!options.certFile || !options.keyFile) {
    console.info("WebTransport disabled: set WT_CERT_FILE and WT_KEY_FILE to enable it.");
    return;
  }

  let webtransport: any;
  try {
    webtransport = await import("@fails-components/webtransport");
    await import("@fails-components/webtransport-transport-http3-quiche").catch(() => undefined);
  } catch (error) {
    console.warn(
      "WebTransport disabled: optional @fails-components/webtransport package is not installed.",
    );
    console.warn(error instanceof Error ? error.message : String(error));
    return;
  }

  try {
    const cert = await Bun.file(options.certFile).text();
    const privKey = await Bun.file(options.keyFile).text();
    const Http3Server = webtransport.Http3Server;
    const server = new Http3Server({
      port: options.port,
      host: "0.0.0.0",
      secret: crypto.getRandomValues(new Uint8Array(16)),
      cert,
      privKey,
    });

    const stream = server.sessionStream("/wt");
    void consumeSessions(stream, room);
    await server.startServer();
    console.info(`WebTransport listening on https://127.0.0.1:${options.port}/wt`);
  } catch (error) {
    console.warn("WebTransport failed to start; WebSocket fallback remains available.");
    console.warn(error instanceof Error ? error.message : String(error));
  }
}

async function consumeSessions(stream: ReadableStream<any>, room: GameRoom): Promise<void> {
  const reader = stream.getReader();
  for (;;) {
    const { value: session, done } = await reader.read();
    if (done) {
      return;
    }
    void handleSession(session, room);
  }
}

async function handleSession(session: any, room: GameRoom): Promise<void> {
  const id = crypto.randomUUID();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const writer = session.datagrams.writable.getWriter();

  room.addConnection({
    id,
    transport: "webtransport",
    send: (message) => {
      void writer.write(encoder.encode(message));
    },
  });

  try {
    const reader = session.datagrams.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      room.handleRawMessage(id, decoder.decode(value));
    }
  } finally {
    room.removeConnection(id);
    writer.releaseLock();
  }
}
