import { describe, expect, test } from "bun:test";
import type {
  ServerSnapshotMessage,
  SnapshotPlayer,
  SnapshotProjectile,
} from "../src/shared/protocol";
import {
  decodeSnapshotDatagram,
  encodeSnapshotDatagram,
  isSnapshotDatagram,
} from "../src/shared/snapshotCodec";
import {
  SAFE_DATAGRAM_PAYLOAD_BYTES,
  SnapshotFragmentReassembler,
  fragmentSnapshotDatagram,
} from "../src/shared/wire";

describe("binary snapshot datagrams", () => {
  test("round-trips complete player and projectile state", () => {
    const snapshot = fixtureSnapshot(1, 1);
    snapshot.players[0].bodyAnimation = "punch";
    snapshot.players[0].bodyFrame = 11;
    const encoded = encodeSnapshotDatagram(snapshot);
    expect(isSnapshotDatagram(encoded)).toBe(true);
    expect(decodeSnapshotDatagram(encoded)).toEqual(snapshot);
  });

  test("round-trips native thrown-knife timeout and velocity", () => {
    const snapshot = fixtureSnapshot(1, 1);
    snapshot.projectiles[0] = {
      ...snapshot.projectiles[0],
      timeoutTicks: 347,
      vx: Math.fround(8.4375) * 60,
      vy: Math.fround(-2.375) * 60,
      weaponIndex: 14,
      weaponName: "Combat Knife",
      bulletStyle: 13,
    };

    const decoded = decodeSnapshotDatagram(encodeSnapshotDatagram(snapshot));
    expect(decoded).toEqual(snapshot);
    expect(decoded.projectiles[0]).toMatchObject({
      timeoutTicks: 347,
      vx: 506.25,
      vy: -142.5,
      bulletStyle: 13,
    });
  });

  test("round-trips a dropped knife's second skeleton point without changing generic pickups", () => {
    const snapshot = fixtureSnapshot(1, 0);
    snapshot.pickups = [
      {
        id: 80,
        weaponIndex: 14,
        weaponName: "Combat Knife",
        ammo: 1,
        x: 128.25,
        y: -32.5,
        vx: 7.5,
        vy: -3.25,
        ageTicks: 41,
        oldX: 127.875,
        oldY: -32.125,
        point2X: 132.75,
        point2Y: -26.875,
        point2OldX: 132.25,
        point2OldY: -26.5,
        staticType: false,
        ownerTeam: 2,
        flipped: true,
      },
      {
        id: 81,
        weaponIndex: 2,
        weaponName: "Ak-74",
        ammo: 21,
        x: 92.5,
        y: 18.25,
        vx: 0,
        vy: 1.5,
        ageTicks: 90,
      },
    ];

    const decoded = decodeSnapshotDatagram(encodeSnapshotDatagram(snapshot));
    expect(decoded.pickups).toEqual(snapshot.pickups);
  });

  test("rejects a dropped-knife snapshot without its second skeleton point", () => {
    const snapshot = fixtureSnapshot(1, 0);
    snapshot.pickups = [{
      id: 82,
      weaponIndex: 14,
      weaponName: "Combat Knife",
      ammo: 1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      ageTicks: 31,
    }];

    expect(() => encodeSnapshotDatagram(snapshot)).toThrow(/current\/old skeleton endpoints/);
  });

  test("keeps a representative four-player firefight below the safe MTU", () => {
    const snapshot = fixtureSnapshot(4, 8);
    const jsonBytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
    const encoded = encodeSnapshotDatagram(snapshot);
    expect(jsonBytes).toBeGreaterThan(SAFE_DATAGRAM_PAYLOAD_BYTES);
    expect(encoded.byteLength).toBeLessThanOrEqual(SAFE_DATAGRAM_PAYLOAD_BYTES);
  });

  test("reassembles a full 32-player snapshot without using the reliable stream", () => {
    const snapshot = fixtureSnapshot(32, 64);
    const encoded = encodeSnapshotDatagram(snapshot);
    const fragments = fragmentSnapshotDatagram(
      encoded,
      SAFE_DATAGRAM_PAYLOAD_BYTES,
    );
    const reassembler = new SnapshotFragmentReassembler();
    let complete: Uint8Array | undefined;
    for (const fragment of fragments) {
      complete = reassembler.push(fragment) ?? complete;
    }

    expect(fragments.length).toBeGreaterThan(1);
    expect(
      fragments.every(
        (fragment) => fragment.byteLength <= SAFE_DATAGRAM_PAYLOAD_BYTES,
      ),
    ).toBe(true);
    expect(complete).toBeDefined();
    expect(decodeSnapshotDatagram(complete!)).toEqual(snapshot);
  });

  test("rejects truncated and unknown snapshot formats", () => {
    const encoded = encodeSnapshotDatagram(fixtureSnapshot(1, 0));
    expect(() => decodeSnapshotDatagram(encoded.subarray(0, encoded.length - 1))).toThrow(
      /Truncated/,
    );
    const unknown = encoded.slice();
    unknown[3] = 0xff;
    expect(isSnapshotDatagram(unknown)).toBe(false);
    expect(() => decodeSnapshotDatagram(unknown)).toThrow(/Unknown/);
  });
});

function fixtureSnapshot(playerCount: number, projectileCount: number): ServerSnapshotMessage {
  const players = Array.from({ length: playerCount }, (_, index) => fixturePlayer(index));
  const projectiles = Array.from(
    { length: projectileCount },
    (_, index) => fixtureProjectile(index, players[index % players.length]?.id ?? "owner"),
  );
  return {
    type: "snapshot",
    tick: 1234,
    serverTime: 1_750_000_000_000,
    players,
    projectiles,
    pickups: [],
    round: {
      mode: "ctf",
      modeLabel: "Capture the Flag",
      round: 2,
      phase: "playing",
      ticksRemaining: 12_000,
      scoreLimit: 5,
      teamScores: [0, 2, 1, 0, 0],
      objectives: [],
    },
  };
}

function fixturePlayer(index: number): SnapshotPlayer {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    name: `Player ${index + 1}`,
    color: ["#d9534f", "#3aa2ff", "#7ac943", "#f5b942"][index % 4],
    team: index % 2 === 0 ? 1 : 2,
    x: 100.25 + index,
    y: -40.5 + index,
    // Web velocity is a unit conversion of native binary32 tick velocity.
    vx: Math.fround(0.118) * 60,
    vy: Math.fround(-0.25) * 60,
    aimX: 500,
    aimY: 120,
    health: 87,
    respawnCounter: 0,
    jetFuel: 119,
    onGround: index % 2 === 0,
    groundNormalX: 0.125,
    groundNormalY: -0.875,
    groundPolyType: 4,
    jetting: index % 2 !== 0,
    inputSeq: 900 + index,
    forceX: 0.125,
    forceY: -0.25,
    simulationAccumulator: 0,
    simulationTick: 1234,
    direction: index % 2 === 0 ? 1 : -1,
    wasJumping: index % 2 !== 0,
    wasRunningLeft: index % 2 === 0,
    proneDirection: index % 2 === 0 ? 1 : -1,
    grenadeCanThrow: index % 2 === 0,
    weaponIndex: 2,
    primaryWeaponIndex: 2,
    secondaryWeaponIndex: 11,
    weaponName: "Ak-74",
    ammoInClip: 27,
    reloading: false,
    reloadProgress: 0,
    kills: 3,
    deaths: 2,
    legsAnimation: "run",
    legsFrame: 16,
    legsFrameTick: 0,
    bodyAnimation: "stand",
    bodyFrame: 4,
    bodyFrameTick: 2,
    poseLegsFrame: 15,
    poseBodyFrame: 3,
    poseOffsetX: Math.fround(-1.75 + index),
    poseOffsetY: Math.fround(2.25 - index),
    retainedPoint15X: Math.fround(108.25 + index),
    retainedPoint15Y: Math.fround(-52.75 + index),
    retainedPoint16X: Math.fround(101.5 + index),
    retainedPoint16Y: Math.fround(-51.25 + index),
  };
}

function fixtureProjectile(index: number, ownerId: string): SnapshotProjectile {
  return {
    id: 50 + index,
    ownerId,
    fireId: 70 + index,
    pelletIndex: index % 6,
    x: 130.5 + index,
    y: -44.25,
    previousX: 122.25 + index,
    previousY: -44,
    timeoutTicks: 180,
    radius: 2,
    weaponIndex: 2,
    weaponName: "Ak-74",
    bulletStyle: 1,
    color: "#f8e29b",
  };
}
