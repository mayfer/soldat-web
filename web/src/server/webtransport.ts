import type { RoomConnection } from "./room";
import type { ClientMessage } from "../shared/protocol";
import type { WebTransportConfigResponse } from "../shared/protocol";
import { encodeSnapshotDatagram } from "../shared/snapshotCodec";
import {
  MAX_CLIENT_RELIABLE_FRAME_BYTES,
  ReliableMessageDecoder,
  effectiveDatagramPayloadBytes,
  encodeReliableJson,
  fragmentSnapshotDatagram,
} from "../shared/wire";
import { X509Certificate, createHash } from "node:crypto";

const DEFAULT_STARTUP_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_CONNECTIONS = 64;

type WebTransportOptions = {
  port: number;
  path?: string;
  certFile?: string;
  keyFile?: string;
  publicUrl?: string;
  startupTimeoutMs?: number;
  maxConnections?: number;
};

export type RoomEndpoint = {
  addConnection(connection: RoomConnection): void;
  removeConnection(id: string): void;
  handleRawMessage(id: string, raw: string | Uint8Array): void;
  handleParsedMessage(id: string, parsed: unknown): void;
};

export async function maybeStartWebTransport(
  room: RoomEndpoint,
  options: WebTransportOptions,
): Promise<WebTransportConfigResponse> {
  if (!options.certFile || !options.keyFile) {
    console.info("WebTransport disabled: set WT_CERT_FILE and WT_KEY_FILE to enable it.");
    return { enabled: false };
  }

  let server: any;
  try {
    // Certificate/key reads and both optional modules are deliberately inside
    // the fallback boundary: WebTransport is an acceleration path, never a
    // reason for the HTTP/WebSocket server to fail to boot.
    const [cert, privKey] = await Promise.all([
      Bun.file(options.certFile).text(),
      Bun.file(options.keyFile).text(),
    ]);
    const webtransport = await import("@fails-components/webtransport");
    await import("@fails-components/webtransport-transport-http3-quiche");
    const Http3Server = webtransport.Http3Server;
    const maxConnections = webTransportConnectionLimit(options.maxConnections);
    server = new Http3Server({
      port: options.port,
      host: "0.0.0.0",
      secret: crypto.getRandomValues(new Uint8Array(16)),
      cert,
      privKey,
      maxConnections,
    });

    const stream = server.sessionStream(options.path ?? "/wt");
    server.startServer();
    await withWebTransportTimeout(
      Promise.resolve(server.ready),
      options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      "WebTransport startup",
    );
    void consumeSessions(stream, room, maxConnections).catch((error) => {
      console.warn(
        "WebTransport session listener stopped.",
        error instanceof Error ? error.message : String(error),
      );
    });
    console.info(
      `WebTransport listening on https://127.0.0.1:${options.port}${options.path ?? "/wt"}`,
    );
    return webTransportConfig(cert, options);
  } catch (error) {
    console.warn("WebTransport failed to start; WebSocket fallback remains available.");
    console.warn(error instanceof Error ? error.message : String(error));
    try {
      server?.stopServer();
    } catch {
      // A partially initialized native adapter may not have a server to stop.
    }
    return { enabled: false };
  }
}

export function webTransportConnectionLimit(configured: number | undefined): number {
  const limit = configured ?? DEFAULT_MAX_CONNECTIONS;
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 10_000) {
    throw new Error("WebTransport maxConnections must be an integer from 1 to 10000");
  }
  return limit;
}

export async function withWebTransportTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operation: string,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("WebTransport timeout must be positive");
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${operation} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

function webTransportConfig(
  cert: string,
  options: WebTransportOptions,
): WebTransportConfigResponse {
  const config: WebTransportConfigResponse = {
    enabled: true,
    port: options.port,
    path: options.path ?? "/wt",
    ...(options.publicUrl ? { url: options.publicUrl } : {}),
  };
  try {
    const certificate = new X509Certificate(cert);
    const validity = Date.parse(certificate.validTo) - Date.parse(certificate.validFrom);
    const details = certificate.publicKey.asymmetricKeyDetails as
      | { namedCurve?: string }
      | undefined;
    const isShortLived = validity > 0 && validity <= 14 * 24 * 60 * 60 * 1000;
    const isP256 =
      certificate.publicKey.asymmetricKeyType === "ec" &&
      (details?.namedCurve === "prime256v1" || details?.namedCurve === "P-256");
    if (isShortLived && isP256) {
      config.certificateHash = createHash("sha256").update(certificate.raw).digest("base64");
    }
  } catch (error) {
    console.warn("Could not inspect the WebTransport certificate.");
    console.warn(error instanceof Error ? error.message : String(error));
  }
  return config;
}

async function consumeSessions(
  stream: ReadableStream<any>,
  room: RoomEndpoint,
  maxConnections: number,
): Promise<void> {
  const reader = stream.getReader();
  let activeConnections = 0;
  for (;;) {
    const { value: session, done } = await reader.read();
    if (done) {
      return;
    }
    if (activeConnections >= maxConnections) {
      try {
        session.close({ closeCode: 2, reason: "Server connection limit reached" });
      } catch {
        // A peer can disappear before its over-capacity session is rejected.
      }
      continue;
    }
    activeConnections += 1;
    void handleSession(session, room)
      .catch((error) => {
        console.warn(
          "WebTransport session failed.",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        activeConnections -= 1;
      });
  }
}

async function handleSession(session: any, room: RoomEndpoint): Promise<void> {
  const id = crypto.randomUUID();
  const encoder = new TextEncoder();
  try {
    await withWebTransportTimeout(
      Promise.resolve(session.ready),
      DEFAULT_STARTUP_TIMEOUT_MS,
      "WebTransport session setup",
    );
  } catch (error) {
    try {
      session.close({ closeCode: 1, reason: "Session setup timed out" });
    } catch {
      // The peer may already have closed the session.
    }
    throw error;
  }

  const incomingStreams = session.incomingBidirectionalStreams.getReader();
  let reliableStream: any;
  let done = false;
  try {
    ({ value: reliableStream, done } = await withWebTransportTimeout<{
      value: any;
      done: boolean;
    }>(
      incomingStreams.read(),
      DEFAULT_STARTUP_TIMEOUT_MS,
      "WebTransport reliable stream setup",
    ));
  } catch (error) {
    try {
      session.close({ closeCode: 1, reason: "Reliable stream setup timed out" });
    } catch {
      // The peer may already have closed the session.
    }
    await incomingStreams.cancel().catch(() => undefined);
    throw error;
  } finally {
    incomingStreams.releaseLock();
  }
  if (done || !reliableStream) {
    try {
      session.close({ closeCode: 1, reason: "Reliable stream required" });
    } catch {
      // The peer may already have closed the session.
    }
    return;
  }

  const reliableReader = reliableStream.readable.getReader();
  const reliableWriter = reliableStream.writable.getWriter();
  const datagramReader = session.datagrams.readable.getReader();
  const datagramWritable =
    typeof session.datagrams.createWritable === "function"
      ? session.datagrams.createWritable()
      : session.datagrams.writable;
  const datagramWriter = datagramWritable.getWriter();
  const datagramPayloadBytes = effectiveDatagramPayloadBytes(
    session.datagrams.maxDatagramSize,
  );
  let reliableWrite = Promise.resolve();
  let pendingDatagramBatch: Uint8Array[] | undefined;
  let datagramPump: Promise<void> = Promise.resolve();
  let datagramPumpRunning = false;
  let datagramFailed = false;
  let reliableFailed = false;
  let stopped = false;
  let rejectReliableFailure: (error: unknown) => void = () => undefined;
  const reliableFailure = new Promise<never>((_, reject) => {
    rejectReliableFailure = reject;
  });

  const failReliable = (error: unknown): void => {
    if (stopped || reliableFailed) {
      return;
    }
    reliableFailed = true;
    rejectReliableFailure(
      error instanceof Error ? error : new Error(`Reliable stream failed: ${String(error)}`),
    );
  };

  const queueReliable = (message: string): void => {
    let frame: Uint8Array;
    try {
      frame = encodeReliableJson(message);
    } catch (error) {
      failReliable(error);
      return;
    }
    reliableWrite = reliableWrite
      .then(() => (stopped || reliableFailed ? undefined : reliableWriter.write(frame)))
      .then(() => undefined)
      .catch((error) => failReliable(error));
  };
  const pumpLatestDatagram = (): void => {
    if (stopped || datagramFailed || datagramPumpRunning) {
      return;
    }
    datagramPumpRunning = true;
    datagramPump = (async () => {
      while (!stopped && pendingDatagramBatch) {
        const batch = pendingDatagramBatch;
        pendingDatagramBatch = undefined;
        for (const payload of batch) {
          await datagramWriter.write(payload);
          // A newer snapshot supersedes the unfinished fragment tail. The
          // receiver will discard this now-incomplete older tick.
          if (pendingDatagramBatch || stopped) {
            break;
          }
        }
      }
    })()
      .catch(() => {
        datagramFailed = true;
        pendingDatagramBatch = undefined;
      })
      .finally(() => {
        datagramPumpRunning = false;
        if (pendingDatagramBatch && !stopped && !datagramFailed) {
          pumpLatestDatagram();
        }
      });
  };
  const queueLatestDatagrams = (payloads: Uint8Array[]): void => {
    // Current snapshots supersede queued snapshots. Keep at most one packet
    // batch waiting behind the write already in flight so congestion cannot
    // build a stale-state tail.
    pendingDatagramBatch = payloads;
    pumpLatestDatagram();
  };

  room.addConnection({
    id,
    transport: "webtransport",
    sendReliable: queueReliable,
    sendUnreliable: (message) => {
      let payload: Uint8Array;
      try {
        const parsed = JSON.parse(message) as unknown;
        if (
          typeof parsed === "object" &&
          parsed !== null &&
          (parsed as { type?: unknown }).type === "snapshot"
        ) {
          payload = encodeSnapshotDatagram(
            parsed as import("../shared/protocol").ServerSnapshotMessage,
          );
          queueLatestDatagrams(fragmentSnapshotDatagram(payload, datagramPayloadBytes));
          return;
        }
        payload = encoder.encode(message);
      } catch {
        queueReliable(message);
        return;
      }
      if (payload.byteLength > datagramPayloadBytes) {
        // Snapshot traffic is fragmented above. Keep the generic guard for any
        // future unreliable message type that cannot fit a QUIC datagram.
        queueReliable(message);
      } else {
        queueLatestDatagrams([payload]);
      }
    },
  });

  const reliableTask = consumeReliableMessages(reliableReader, id, room);
  const datagramTask = consumeDatagrams(datagramReader, id, room);
  try {
    await Promise.race([
      reliableTask,
      datagramTask,
      session.closed,
      reliableFailure,
    ]);
  } finally {
    stopped = true;
    pendingDatagramBatch = undefined;
    room.removeConnection(id);
    try {
      session.close({ closeCode: 0, reason: "Session ended" });
    } catch {
      // Closing an already-closed WebTransport session is harmless.
    }
    await Promise.allSettled([
      reliableReader.cancel(),
      datagramReader.cancel(),
      reliableWriter.abort(),
      datagramWriter.abort(),
    ]);
    await Promise.allSettled([
      reliableTask,
      datagramTask,
      reliableWrite,
      datagramPump,
    ]);
    reliableReader.releaseLock();
    datagramReader.releaseLock();
    reliableWriter.releaseLock();
    datagramWriter.releaseLock();
  }
}

async function consumeReliableMessages(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  id: string,
  room: RoomEndpoint,
): Promise<void> {
  const decoder = new ReliableMessageDecoder<ClientMessage>(MAX_CLIENT_RELIABLE_FRAME_BYTES);
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      return;
    }
    for (const message of decoder.push(value)) {
      room.handleParsedMessage(id, message);
    }
  }
}

async function consumeDatagrams(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  id: string,
  room: RoomEndpoint,
): Promise<void> {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      return;
    }
    room.handleRawMessage(id, value);
  }
}
