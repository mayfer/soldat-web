import { describe, expect, test } from "bun:test";
import type { ClientMessage, ServerMessage } from "../src/shared/protocol";
import {
  MAX_CLIENT_RELIABLE_FRAME_BYTES,
  ReliableMessageDecoder,
  SAFE_DATAGRAM_PAYLOAD_BYTES,
  SnapshotFragmentReassembler,
  deliveryForClientMessage,
  deliveryForServerMessage,
  effectiveDatagramPayloadBytes,
  encodeReliableMessage,
  fragmentSnapshotDatagram,
  isSnapshotFragmentDatagram,
} from "../src/shared/wire";

describe("WebTransport wire protocol", () => {
  test("uses datagrams only for supersedable realtime state", () => {
    expect(
      deliveryForClientMessage({
        type: "input",
        input: {
          seq: 1,
          fireId: 0,
          throwId: 0,
          throwChargeTicks: 0,
          throwWeapon: false,
          left: false,
          right: true,
          up: false,
          down: false,
          jump: false,
          prone: false,
          jet: false,
          fire: false,
          grenade: false,
          reload: false,
          weaponIndex: 2,
          aimX: 100,
          aimY: 50,
        },
      }),
    ).toBe("unreliable");
    expect(deliveryForClientMessage({ type: "respawn" })).toBe("reliable");
    expect(deliveryForClientMessage({ type: "team", team: 1 })).toBe("reliable");
    expect(
      deliveryForClientMessage({ type: "loadout", primaryWeaponIndex: 6 }),
    ).toBe("reliable");
    expect(
      deliveryForClientMessage({ type: "hello", protocol: 1, name: "Tester" }),
    ).toBe("reliable");

    expect(
      deliveryForServerMessage({
        type: "snapshot",
        tick: 1,
        serverTime: 1,
        players: [],
        projectiles: [],
        pickups: [],
        round: {
          mode: "deathmatch",
          modeLabel: "Deathmatch", round: 1, phase: "playing", ticksRemaining: 60,
          scoreLimit: 30, teamScores: [0, 0, 0, 0, 0], objectives: [],
        },
      }),
    ).toBe("unreliable");
    expect(deliveryForServerMessage({ type: "notice", message: "hello" })).toBe("reliable");
  });

  test("reassembles fragmented reliable messages", () => {
    const message: ClientMessage = {
      type: "hello",
      protocol: 1,
      name: "Fragmented player",
      roomId: "general",
    };
    const frame = encodeReliableMessage(message);
    const decoder = new ReliableMessageDecoder<ClientMessage>();

    expect(decoder.push(frame.subarray(0, 2))).toEqual([]);
    expect(decoder.push(frame.subarray(2, 9))).toEqual([]);
    expect(decoder.push(frame.subarray(9))).toEqual([message]);
  });

  test("separates messages coalesced into one stream read", () => {
    const first: ServerMessage = { type: "notice", message: "one" };
    const second: ServerMessage = { type: "notice", message: "two" };
    const firstFrame = encodeReliableMessage(first);
    const secondFrame = encodeReliableMessage(second);
    const chunk = new Uint8Array(firstFrame.byteLength + secondFrame.byteLength);
    chunk.set(firstFrame);
    chunk.set(secondFrame, firstFrame.byteLength);

    const decoder = new ReliableMessageDecoder<ServerMessage>();
    expect(decoder.push(chunk)).toEqual([first, second]);
  });

  test("rejects an oversized frame before buffering its body", () => {
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, 1024 * 1024 + 1, false);
    const decoder = new ReliableMessageDecoder<ServerMessage>();
    expect(() => decoder.push(header)).toThrow("Reliable frame is too large");
  });

  test("supports a strict per-peer reliable frame limit", () => {
    const accepted = new Uint8Array(4);
    new DataView(accepted.buffer).setUint32(0, MAX_CLIENT_RELIABLE_FRAME_BYTES, false);
    const rejected = accepted.slice();
    new DataView(rejected.buffer).setUint32(
      0,
      MAX_CLIENT_RELIABLE_FRAME_BYTES + 1,
      false,
    );

    const decoder = new ReliableMessageDecoder<ClientMessage>(
      MAX_CLIENT_RELIABLE_FRAME_BYTES,
    );
    expect(decoder.push(accepted)).toEqual([]);
    decoder.reset();
    expect(() => decoder.push(rejected)).toThrow(
      `Reliable frame is too large (${MAX_CLIENT_RELIABLE_FRAME_BYTES + 1} bytes)`,
    );
    expect(() => new ReliableMessageDecoder(-1)).toThrow(/non-negative/);
  });

  test("uses a smaller negotiated datagram ceiling and retains the safe cap", () => {
    expect(effectiveDatagramPayloadBytes(900)).toBe(900);
    expect(effectiveDatagramPayloadBytes(16)).toBe(0);
    expect(effectiveDatagramPayloadBytes(16.9)).toBe(0);
    expect(effectiveDatagramPayloadBytes(64_000)).toBe(SAFE_DATAGRAM_PAYLOAD_BYTES);
    expect(effectiveDatagramPayloadBytes(undefined)).toBe(SAFE_DATAGRAM_PAYLOAD_BYTES);
    expect(() => fragmentSnapshotDatagram(fakeSnapshot(1, 100), 0)).toThrow(
      /too small/,
    );
  });

  test("fragments and reassembles an oversized snapshot out of order", () => {
    const snapshot = fakeSnapshot(42, 4_000);
    const fragments = fragmentSnapshotDatagram(snapshot, 300);
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.every((fragment) => fragment.byteLength <= 300)).toBe(true);
    expect(fragments.every(isSnapshotFragmentDatagram)).toBe(true);

    const reassembler = new SnapshotFragmentReassembler();
    let result: Uint8Array | undefined;
    for (const fragment of [...fragments].reverse()) {
      result = reassembler.push(fragment) ?? result;
    }
    expect(result).toEqual(snapshot);
  });

  test("abandons an incomplete old snapshot when a newer tick arrives", () => {
    const oldFragments = fragmentSnapshotDatagram(fakeSnapshot(10, 900), 200);
    const newSnapshot = fakeSnapshot(11, 1_100);
    const newFragments = fragmentSnapshotDatagram(newSnapshot, 200);
    const reassembler = new SnapshotFragmentReassembler();

    expect(reassembler.push(oldFragments[0]!)).toBeUndefined();
    let result: Uint8Array | undefined;
    for (const fragment of newFragments) {
      result = reassembler.push(fragment) ?? result;
    }
    expect(result).toEqual(newSnapshot);
    for (const fragment of oldFragments.slice(1)) {
      expect(reassembler.push(fragment)).toBeUndefined();
    }
  });
});

function fakeSnapshot(tick: number, byteLength: number): Uint8Array {
  const snapshot = new Uint8Array(byteLength);
  snapshot.set([0x53, 0x4e, 0x50, 0x04]);
  new DataView(snapshot.buffer).setUint32(4, tick, false);
  for (let index = 8; index < snapshot.byteLength; index += 1) {
    snapshot[index] = (index * 17) & 0xff;
  }
  return snapshot;
}
