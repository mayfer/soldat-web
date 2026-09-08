import type { ClientMessage, ServerMessage } from "./protocol";

export type Delivery = "reliable" | "unreliable";

const FRAME_HEADER_BYTES = 4;
const MAX_RELIABLE_FRAME_BYTES = 1024 * 1024;
export const MAX_CLIENT_RELIABLE_FRAME_BYTES = 4096;
// QUIC peers can negotiate a larger limit, but 1,150 bytes stays below the
// common 1,200-byte path MTU after WebTransport/QUIC framing.
export const SAFE_DATAGRAM_PAYLOAD_BYTES = 1150;
const SNAPSHOT_FRAGMENT_MAGIC = new Uint8Array([0x53, 0x4e, 0x46, 0x01]); // "SNF" + v1
const SNAPSHOT_MAGIC = new Uint8Array([0x53, 0x4e, 0x50]); // "SNP"
const SNAPSHOT_TICK_OFFSET = 4;
const SNAPSHOT_FRAGMENT_HEADER_BYTES = 16;
const MAX_SNAPSHOT_FRAGMENT_COUNT = 4096;
const MAX_REASSEMBLED_SNAPSHOT_BYTES = 4 * 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Snapshots and inputs use QUIC datagrams. Input packets repeat recent samples
 * to retain short key transitions through brief loss; accepted samples are
 * consumed in order. Gameplay events use a reliable stream.
 */
export function deliveryForClientMessage(message: ClientMessage): Delivery {
  return message.type === "input" ? "unreliable" : "reliable";
}

export function deliveryForServerMessage(message: ServerMessage): Delivery {
  return message.type === "snapshot" ? "unreliable" : "reliable";
}

export function encodeDatagramMessage(message: ClientMessage | ServerMessage): Uint8Array {
  return encoder.encode(JSON.stringify(message));
}

export function decodeDatagramMessage<T>(data: Uint8Array): T {
  return JSON.parse(decoder.decode(data)) as T;
}

/**
 * WebTransport streams are byte streams, not message streams. Prefix each JSON
 * message with an unsigned 32-bit byte length so split and coalesced reads are
 * reconstructed without relying on write boundaries.
 */
export function encodeReliableMessage(message: ClientMessage | ServerMessage): Uint8Array {
  return encodeReliableJson(JSON.stringify(message));
}

export function encodeReliableJson(json: string): Uint8Array {
  const body = encoder.encode(json);
  if (body.byteLength > MAX_RELIABLE_FRAME_BYTES) {
    throw new Error(`Reliable message is too large (${body.byteLength} bytes)`);
  }
  const frame = new Uint8Array(FRAME_HEADER_BYTES + body.byteLength);
  new DataView(frame.buffer).setUint32(0, body.byteLength, false);
  frame.set(body, FRAME_HEADER_BYTES);
  return frame;
}

export class ReliableMessageDecoder<T> {
  private buffered = new Uint8Array(0);

  constructor(private readonly maxFrameBytes = MAX_RELIABLE_FRAME_BYTES) {
    if (!Number.isSafeInteger(maxFrameBytes) || maxFrameBytes < 0) {
      throw new Error("Reliable frame limit must be a non-negative safe integer");
    }
  }

  push(chunk: Uint8Array): T[] {
    if (chunk.byteLength === 0) {
      return [];
    }
    const combined = new Uint8Array(this.buffered.byteLength + chunk.byteLength);
    combined.set(this.buffered);
    combined.set(chunk, this.buffered.byteLength);
    this.buffered = combined;

    const messages: T[] = [];
    let offset = 0;
    while (this.buffered.byteLength - offset >= FRAME_HEADER_BYTES) {
      const byteLength = new DataView(
        this.buffered.buffer,
        this.buffered.byteOffset + offset,
        FRAME_HEADER_BYTES,
      ).getUint32(0, false);
      if (byteLength > this.maxFrameBytes) {
        this.buffered = new Uint8Array(0);
        throw new Error(`Reliable frame is too large (${byteLength} bytes)`);
      }
      const frameEnd = offset + FRAME_HEADER_BYTES + byteLength;
      if (frameEnd > this.buffered.byteLength) {
        break;
      }
      messages.push(
        decodeDatagramMessage<T>(
          this.buffered.subarray(offset + FRAME_HEADER_BYTES, frameEnd),
        ),
      );
      offset = frameEnd;
    }

    this.buffered = this.buffered.slice(offset);
    return messages;
  }

  reset(): void {
    this.buffered = new Uint8Array(0);
  }
}

/**
 * Respect a peer's negotiated QUIC datagram ceiling when it is smaller than
 * our conservative path-MTU budget. A missing or implausible value falls back
 * to the conservative budget.
 */
export function effectiveDatagramPayloadBytes(negotiatedMaxDatagramSize: unknown): number {
  const negotiated = Number(negotiatedMaxDatagramSize);
  if (!Number.isFinite(negotiated) || negotiated <= 0) {
    return SAFE_DATAGRAM_PAYLOAD_BYTES;
  }
  const wholeBytes = Math.floor(negotiated);
  if (wholeBytes <= SNAPSHOT_FRAGMENT_HEADER_BYTES) {
    // The peer did advertise a real limit, so never exceed it. Zero tells the
    // caller to route this payload over the reliable stream instead.
    return 0;
  }
  return Math.min(SAFE_DATAGRAM_PAYLOAD_BYTES, wholeBytes);
}

/**
 * Split a binary snapshot over independent QUIC datagrams. Each fragment is
 * tagged with the simulation tick so an incomplete old snapshot can be
 * abandoned as soon as any fragment from a newer tick arrives.
 */
export function fragmentSnapshotDatagram(
  snapshot: Uint8Array,
  maxDatagramBytes = SAFE_DATAGRAM_PAYLOAD_BYTES,
): Uint8Array[] {
  const tick = snapshotTick(snapshot);
  if (snapshot.byteLength <= maxDatagramBytes) {
    return [snapshot];
  }
  if (!Number.isSafeInteger(maxDatagramBytes) || maxDatagramBytes <= SNAPSHOT_FRAGMENT_HEADER_BYTES) {
    throw new Error("Snapshot datagram limit is too small for fragmentation");
  }
  if (snapshot.byteLength > MAX_REASSEMBLED_SNAPSHOT_BYTES) {
    throw new Error(`Snapshot is too large (${snapshot.byteLength} bytes)`);
  }
  const fragmentPayloadBytes = maxDatagramBytes - SNAPSHOT_FRAGMENT_HEADER_BYTES;
  const fragmentCount = Math.ceil(snapshot.byteLength / fragmentPayloadBytes);
  if (fragmentCount > MAX_SNAPSHOT_FRAGMENT_COUNT) {
    throw new Error(`Snapshot needs too many fragments (${fragmentCount})`);
  }

  return Array.from({ length: fragmentCount }, (_, index) => {
    const start = index * fragmentPayloadBytes;
    const body = snapshot.subarray(start, start + fragmentPayloadBytes);
    const fragment = new Uint8Array(SNAPSHOT_FRAGMENT_HEADER_BYTES + body.byteLength);
    fragment.set(SNAPSHOT_FRAGMENT_MAGIC);
    const view = new DataView(fragment.buffer);
    view.setUint32(4, tick, false);
    view.setUint16(8, index, false);
    view.setUint16(10, fragmentCount, false);
    view.setUint32(12, snapshot.byteLength, false);
    fragment.set(body, SNAPSHOT_FRAGMENT_HEADER_BYTES);
    return fragment;
  });
}

export function isSnapshotFragmentDatagram(data: Uint8Array): boolean {
  return (
    data.byteLength >= SNAPSHOT_FRAGMENT_HEADER_BYTES &&
    SNAPSHOT_FRAGMENT_MAGIC.every((byte, index) => data[index] === byte)
  );
}

/** Reassembles only the newest in-progress snapshot, bounding stale state and memory. */
export class SnapshotFragmentReassembler {
  private latestTick: number | undefined;
  private pending:
    | {
        tick: number;
        fragmentCount: number;
        totalBytes: number;
        fragments: Array<Uint8Array | undefined>;
        received: number;
      }
    | undefined;

  push(datagram: Uint8Array): Uint8Array | undefined {
    if (isCompleteSnapshotDatagram(datagram)) {
      const tick = snapshotTick(datagram);
      if (!this.acceptTick(tick)) {
        return undefined;
      }
      this.latestTick = tick;
      this.pending = undefined;
      return datagram;
    }
    if (!isSnapshotFragmentDatagram(datagram)) {
      return undefined;
    }

    const view = new DataView(
      datagram.buffer,
      datagram.byteOffset,
      SNAPSHOT_FRAGMENT_HEADER_BYTES,
    );
    const tick = view.getUint32(4, false);
    const fragmentIndex = view.getUint16(8, false);
    const fragmentCount = view.getUint16(10, false);
    const totalBytes = view.getUint32(12, false);
    if (
      fragmentCount === 0 ||
      fragmentCount > MAX_SNAPSHOT_FRAGMENT_COUNT ||
      fragmentIndex >= fragmentCount ||
      totalBytes === 0 ||
      totalBytes > MAX_REASSEMBLED_SNAPSHOT_BYTES ||
      datagram.byteLength === SNAPSHOT_FRAGMENT_HEADER_BYTES
    ) {
      return undefined;
    }

    if (this.pending?.tick !== tick) {
      if (!this.acceptTick(tick)) {
        return undefined;
      }
      this.latestTick = tick;
      this.pending = {
        tick,
        fragmentCount,
        totalBytes,
        fragments: new Array(fragmentCount),
        received: 0,
      };
    }
    const pending = this.pending;
    if (
      !pending ||
      pending.fragmentCount !== fragmentCount ||
      pending.totalBytes !== totalBytes ||
      pending.fragments[fragmentIndex]
    ) {
      return undefined;
    }

    pending.fragments[fragmentIndex] = datagram.slice(SNAPSHOT_FRAGMENT_HEADER_BYTES);
    pending.received += 1;
    if (pending.received !== pending.fragmentCount) {
      return undefined;
    }

    const result = new Uint8Array(pending.totalBytes);
    let offset = 0;
    for (const fragment of pending.fragments) {
      if (!fragment || offset + fragment.byteLength > result.byteLength) {
        this.pending = undefined;
        return undefined;
      }
      result.set(fragment, offset);
      offset += fragment.byteLength;
    }
    this.pending = undefined;
    if (offset !== result.byteLength || !isCompleteSnapshotDatagram(result)) {
      return undefined;
    }
    try {
      return snapshotTick(result) === tick ? result : undefined;
    } catch {
      return undefined;
    }
  }

  reset(): void {
    this.latestTick = undefined;
    this.pending = undefined;
  }

  private acceptTick(tick: number): boolean {
    if (this.latestTick === undefined) {
      return true;
    }
    const delta = (tick - this.latestTick) >>> 0;
    return delta !== 0 && delta < 0x80000000;
  }
}

function isCompleteSnapshotDatagram(data: Uint8Array): boolean {
  return (
    data.byteLength >= SNAPSHOT_TICK_OFFSET + 4 &&
    SNAPSHOT_MAGIC.every((byte, index) => data[index] === byte)
  );
}

function snapshotTick(snapshot: Uint8Array): number {
  if (!isCompleteSnapshotDatagram(snapshot)) {
    throw new Error("Expected a binary snapshot datagram");
  }
  return new DataView(snapshot.buffer, snapshot.byteOffset + SNAPSHOT_TICK_OFFSET, 4).getUint32(
    0,
    false,
  );
}
