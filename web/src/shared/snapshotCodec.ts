import type {
  ServerSnapshotMessage,
  SnapshotPlayer,
  SnapshotProjectile,
  SnapshotWeaponPickup,
} from "./protocol";
import type { SoldatAnimationName } from "./sim";
import { GAME_MODES, MODE_LABELS, type FlagKind, type FlagStatus, type RoundState } from "./gameModes";

const MAGIC = new Uint8Array([0x53, 0x4e, 0x50, 0x0d]); // "SNP" + codec version 13
const MAX_ITEMS = 0xffff;
const MAX_STRINGS = 0xffff;
const SOLDAT_TICKS_PER_SECOND = 60;

const ANIMATIONS: SoldatAnimationName[] = [
  "stand",
  "run",
  "runBack",
  "jump",
  "jumpSide",
  "fall",
  "crouch",
  "crouchRun",
  "crouchRunBack",
  "roll",
  "rollBack",
  "prone",
  "proneMove",
  "getUp",
  "throwWeapon",
  // Append new animation IDs so recorded v7 values retain their numbering.
  "punch",
  "throw",
];
const ANIMATION_IDS = new Map(ANIMATIONS.map((animation, index) => [animation, index]));
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const FLAG_KINDS: FlagKind[] = ["alpha", "bravo", "yellow", "bow"];
const FLAG_STATUSES: FlagStatus[] = ["base", "carried", "dropped"];

export function isSnapshotDatagram(data: Uint8Array): boolean {
  return MAGIC.every((byte, index) => data[index] === byte);
}

export function encodeSnapshotDatagram(snapshot: ServerSnapshotMessage): Uint8Array {
  if (snapshot.players.length > MAX_ITEMS || snapshot.projectiles.length > MAX_ITEMS || snapshot.pickups.length > MAX_ITEMS) {
    throw new Error("Snapshot contains too many entities");
  }

  const strings = snapshotStrings(snapshot);
  if (strings.length > MAX_STRINGS) {
    throw new Error("Snapshot contains too many strings");
  }
  const stringIds = new Map(strings.map((value, index) => [value, index]));
  const writer = new ByteWriter();
  writer.bytes(MAGIC);
  writer.u32(snapshot.tick);
  writer.f64(snapshot.serverTime);
  writer.u16(strings.length);
  writer.u16(snapshot.players.length);
  writer.u16(snapshot.projectiles.length);
  writer.u16(snapshot.pickups.length);
  for (const value of strings) {
    const encoded = textEncoder.encode(value);
    if (encoded.byteLength > MAX_ITEMS) {
      throw new Error("Snapshot string is too long");
    }
    writer.u16(encoded.byteLength);
    writer.bytes(encoded);
  }
  writeRound(writer, snapshot.round, stringIds);
  for (const player of snapshot.players) {
    writePlayer(writer, player, stringIds);
  }
  for (const projectile of snapshot.projectiles) {
    writeProjectile(writer, projectile, stringIds);
  }
  for (const pickup of snapshot.pickups) writePickup(writer, pickup, stringIds);
  return writer.finish();
}

export function decodeSnapshotDatagram(data: Uint8Array): ServerSnapshotMessage {
  const reader = new ByteReader(data);
  for (const expected of MAGIC) {
    if (reader.u8() !== expected) {
      throw new Error("Unknown snapshot datagram format");
    }
  }
  const tick = reader.u32();
  const serverTime = reader.f64();
  const stringCount = reader.u16();
  const playerCount = reader.u16();
  const projectileCount = reader.u16();
  const pickupCount = reader.u16();
  const strings: string[] = [];
  for (let index = 0; index < stringCount; index += 1) {
    strings.push(textDecoder.decode(reader.bytes(reader.u16())));
  }
  const round = readRound(reader, strings);

  const players = Array.from({ length: playerCount }, () => readPlayer(reader, strings));
  const projectiles = Array.from(
    { length: projectileCount },
    () => readProjectile(reader, strings),
  );
  const pickups = Array.from({ length: pickupCount }, () => readPickup(reader, strings));
  reader.finish();
  return { type: "snapshot", tick, serverTime, players, projectiles, pickups, round };
}

function snapshotStrings(snapshot: ServerSnapshotMessage): string[] {
  const strings = new Set<string>();
  for (const player of snapshot.players) {
    strings.add(player.id);
    strings.add(player.name);
    strings.add(player.color);
    strings.add(player.weaponName);
  }
  for (const projectile of snapshot.projectiles) {
    strings.add(projectile.ownerId);
    strings.add(projectile.weaponName);
    strings.add(projectile.color);
  }
  for (const pickup of snapshot.pickups) strings.add(pickup.weaponName);
  for (const objective of snapshot.round.objectives) {
    if (objective.carrierId) strings.add(objective.carrierId);
  }
  return [...strings];
}

function writeRound(writer: ByteWriter, round: RoundState, strings: Map<string, number>): void {
  writer.u8(GAME_MODES.indexOf(round.mode));
  writer.u16(round.round);
  writer.u8(round.phase === "intermission" ? 1 : 0);
  writer.u32(round.ticksRemaining);
  writer.u16(round.scoreLimit);
  for (const score of round.teamScores) writer.i32(score);
  writer.u8(round.objectives.length);
  for (const objective of round.objectives) {
    writer.u8(FLAG_KINDS.indexOf(objective.kind));
    writer.u8(objective.team);
    writer.f32(objective.x); writer.f32(objective.y);
    writer.f32(objective.baseX); writer.f32(objective.baseY);
    writer.u8(FLAG_STATUSES.indexOf(objective.status));
    writer.u16(objective.carrierId ? stringId(strings, objective.carrierId) : 0xffff);
    writer.u16(objective.returnTicks);
  }
}

function readRound(reader: ByteReader, strings: string[]): RoundState {
  const mode = GAME_MODES[reader.u8()];
  if (!mode) throw new Error("Unknown game mode in snapshot");
  const round = reader.u16();
  const phase = reader.u8() === 1 ? "intermission" : "playing";
  const ticksRemaining = reader.u32();
  const scoreLimit = reader.u16();
  const teamScores = [reader.i32(), reader.i32(), reader.i32(), reader.i32(), reader.i32()] as RoundState["teamScores"];
  const objectives: RoundState["objectives"] = [];
  const count = reader.u8();
  for (let index = 0; index < count; index += 1) {
    const kind = FLAG_KINDS[reader.u8()];
    const team = reader.u8() as RoundState["objectives"][number]["team"];
    const x = reader.f32(); const y = reader.f32();
    const baseX = reader.f32(); const baseY = reader.f32();
    const status = FLAG_STATUSES[reader.u8()];
    const carrierStringId = reader.u16();
    const returnTicks = reader.u16();
    if (!kind || !status) throw new Error("Unknown objective in snapshot");
    objectives.push({ kind, team, x, y, baseX, baseY, status, returnTicks,
      ...(carrierStringId === 0xffff ? {} : { carrierId: strings[carrierStringId] }) });
  }
  return { mode, modeLabel: MODE_LABELS[mode], round, phase, ticksRemaining, scoreLimit, teamScores, objectives };
}

function writePlayer(
  writer: ByteWriter,
  player: SnapshotPlayer,
  strings: Map<string, number>,
): void {
  writer.u16(stringId(strings, player.id));
  writer.u16(stringId(strings, player.name));
  writer.u16(stringId(strings, player.color));
  writer.u8(player.team);
  writer.f32(player.x);
  writer.f32(player.y);
  // SimPlayer exposes pixels/second, but native SpriteParts stores binary32
  // velocity per tick. Rounding the scaled px/s value would add a non-native
  // assignment boundary and create continual prediction drift after snapshots.
  writer.f32(player.vx / SOLDAT_TICKS_PER_SECOND);
  writer.f32(player.vy / SOLDAT_TICKS_PER_SECOND);
  writer.f32(player.aimX);
  writer.f32(player.aimY);
  writer.f32(player.health);
  writer.u16(player.respawnCounter);
  writer.f32(player.jetFuel);
  writer.f32(player.groundNormalX);
  writer.f32(player.groundNormalY);
  writer.u16(player.groundPolyType);
  writer.u8(
    Number(player.onGround) |
      (Number(player.jetting) << 1) |
      (Number(player.reloading) << 2) |
      (Number(player.direction < 0) << 3) |
      (Number(player.wasJumping) << 4) |
      (Number(player.wasRunningLeft) << 5) |
      (Number(player.proneDirection < 0) << 6) |
      (Number(player.grenadeCanThrow) << 7),
  );
  writer.u32(player.inputSeq);
  writer.f32(player.forceX);
  writer.f32(player.forceY);
  writer.f32(player.simulationAccumulator);
  writer.u32(player.simulationTick);
  writer.u8(player.weaponIndex);
  writer.u8(player.primaryWeaponIndex);
  writer.u8(player.secondaryWeaponIndex);
  writer.u16(stringId(strings, player.weaponName));
  writer.u16(player.ammoInClip);
  writer.f32(player.reloadProgress);
  writer.i32(player.kills);
  writer.i32(player.deaths);
  writer.u8(animationId(player.legsAnimation));
  writer.u16(player.legsFrame);
  writer.u16(player.legsFrameTick);
  writer.u8(animationId(player.bodyAnimation));
  writer.u16(player.bodyFrame);
  writer.u16(player.bodyFrameTick);
  writer.u16(player.poseLegsFrame);
  writer.u16(player.poseBodyFrame);
  writer.f32(player.poseOffsetX);
  writer.f32(player.poseOffsetY);
  writer.f32(player.retainedPoint15X);
  writer.f32(player.retainedPoint15Y);
  writer.f32(player.retainedPoint16X);
  writer.f32(player.retainedPoint16Y);
}

function readPlayer(reader: ByteReader, strings: string[]): SnapshotPlayer {
  const id = readString(reader, strings);
  const name = readString(reader, strings);
  const color = readString(reader, strings);
  const team = reader.u8() as SnapshotPlayer["team"];
  const x = reader.f32();
  const y = reader.f32();
  const vx = reader.f32() * SOLDAT_TICKS_PER_SECOND;
  const vy = reader.f32() * SOLDAT_TICKS_PER_SECOND;
  const aimX = reader.f32();
  const aimY = reader.f32();
  const health = reader.f32();
  const respawnCounter = reader.u16();
  const jetFuel = reader.f32();
  const groundNormalX = reader.f32();
  const groundNormalY = reader.f32();
  const groundPolyType = reader.u16();
  const flags = reader.u8();
  const inputSeq = reader.u32();
  const forceX = reader.f32();
  const forceY = reader.f32();
  const simulationAccumulator = reader.f32();
  const simulationTick = reader.u32();
  const weaponIndex = reader.u8();
  const primaryWeaponIndex = reader.u8();
  const secondaryWeaponIndex = reader.u8();
  const weaponName = readString(reader, strings);
  const ammoInClip = reader.u16();
  const reloadProgress = reader.f32();
  const kills = reader.i32();
  const deaths = reader.i32();
  const legsAnimation = readAnimation(reader);
  const legsFrame = reader.u16();
  const legsFrameTick = reader.u16();
  const bodyAnimation = readAnimation(reader);
  const bodyFrame = reader.u16();
  const bodyFrameTick = reader.u16();
  const poseLegsFrame = reader.u16();
  const poseBodyFrame = reader.u16();
  const poseOffsetX = reader.f32();
  const poseOffsetY = reader.f32();
  const retainedPoint15X = reader.f32();
  const retainedPoint15Y = reader.f32();
  const retainedPoint16X = reader.f32();
  const retainedPoint16Y = reader.f32();
  return {
    id,
    name,
    color,
    team,
    x,
    y,
    vx,
    vy,
    aimX,
    aimY,
    health,
    respawnCounter,
    jetFuel,
    onGround: (flags & 1) !== 0,
    groundNormalX,
    groundNormalY,
    groundPolyType,
    jetting: (flags & 2) !== 0,
    reloading: (flags & 4) !== 0,
    inputSeq,
    forceX,
    forceY,
    simulationAccumulator,
    simulationTick,
    direction: (flags & 8) !== 0 ? -1 : 1,
    wasJumping: (flags & 16) !== 0,
    wasRunningLeft: (flags & 32) !== 0,
    proneDirection: (flags & 64) !== 0 ? -1 : 1,
    grenadeCanThrow: (flags & 128) !== 0,
    weaponIndex,
    primaryWeaponIndex,
    secondaryWeaponIndex,
    weaponName,
    ammoInClip,
    reloadProgress,
    kills,
    deaths,
    legsAnimation,
    legsFrame,
    legsFrameTick,
    bodyAnimation,
    bodyFrame,
    bodyFrameTick,
    poseLegsFrame,
    poseBodyFrame,
    poseOffsetX,
    poseOffsetY,
    retainedPoint15X,
    retainedPoint15Y,
    retainedPoint16X,
    retainedPoint16Y,
  };
}

function writeProjectile(
  writer: ByteWriter,
  projectile: SnapshotProjectile,
  strings: Map<string, number>,
): void {
  writer.u32(projectile.id);
  writer.u16(stringId(strings, projectile.ownerId));
  writer.u32(projectile.fireId);
  writer.u8(projectile.pelletIndex);
  writer.f32(projectile.x);
  writer.f32(projectile.y);
  writer.f32(projectile.previousX);
  writer.f32(projectile.previousY);
  writer.u16(projectile.timeoutTicks);
  writer.f32(projectile.radius);
  writer.u16(projectile.weaponIndex);
  writer.u16(stringId(strings, projectile.weaponName));
  writer.u8(projectile.bulletStyle);
  if (projectile.bulletStyle === 13) {
    if (projectile.vx === undefined || projectile.vy === undefined) {
      throw new Error("Thrown-knife snapshots require authoritative velocity");
    }
    // As with players, preserve native binary32 velocity per tick over the
    // wire; converting the rounded px/s value directly would add drift.
    writer.f32(projectile.vx / SOLDAT_TICKS_PER_SECOND);
    writer.f32(projectile.vy / SOLDAT_TICKS_PER_SECOND);
  }
  writer.u16(stringId(strings, projectile.color));
}

function readProjectile(reader: ByteReader, strings: string[]): SnapshotProjectile {
  const id = reader.u32();
  const ownerId = readString(reader, strings);
  const fireId = reader.u32();
  const pelletIndex = reader.u8();
  const x = reader.f32();
  const y = reader.f32();
  const previousX = reader.f32();
  const previousY = reader.f32();
  const timeoutTicks = reader.u16();
  const radius = reader.f32();
  const weaponIndex = reader.u16();
  const weaponName = readString(reader, strings);
  const bulletStyle = reader.u8();
  const velocity = bulletStyle === 13
    ? {
        vx: reader.f32() * SOLDAT_TICKS_PER_SECOND,
        vy: reader.f32() * SOLDAT_TICKS_PER_SECOND,
      }
    : {};
  const color = readString(reader, strings);
  return {
    id,
    ownerId,
    fireId,
    pelletIndex,
    x,
    y,
    previousX,
    previousY,
    timeoutTicks,
    ...velocity,
    radius,
    weaponIndex,
    weaponName,
    bulletStyle,
    color,
  };
}

function writePickup(writer: ByteWriter, pickup: SnapshotWeaponPickup, strings: Map<string, number>): void {
  writer.u32(pickup.id);
  writer.u16(pickup.weaponIndex);
  writer.u16(stringId(strings, pickup.weaponName));
  writer.u16(pickup.ammo);
  writer.f32(pickup.x); writer.f32(pickup.y);
  writer.f32(pickup.vx); writer.f32(pickup.vy);
  writer.u16(pickup.ageTicks);
  if (pickup.weaponName === "Combat Knife") {
    if (
      pickup.oldX === undefined || pickup.oldY === undefined ||
      pickup.point2X === undefined || pickup.point2Y === undefined ||
      pickup.point2OldX === undefined || pickup.point2OldY === undefined
    ) {
      throw new Error("Combat Knife pickup snapshots require current/old skeleton endpoints");
    }
    writer.f32(pickup.oldX);
    writer.f32(pickup.oldY);
    writer.f32(pickup.point2X);
    writer.f32(pickup.point2Y);
    writer.f32(pickup.point2OldX);
    writer.f32(pickup.point2OldY);
    writer.u8((pickup.flipped ? 1 : 0) | (pickup.staticType ? 2 : 0));
    writer.u8(pickup.ownerTeam ?? 0);
  }
}

function readPickup(reader: ByteReader, strings: string[]): SnapshotWeaponPickup {
  const id = reader.u32();
  const weaponIndex = reader.u16();
  const weaponName = readString(reader, strings);
  const ammo = reader.u16();
  const x = reader.f32();
  const y = reader.f32();
  const vx = reader.f32();
  const vy = reader.f32();
  const ageTicks = reader.u16();
  const point2 = weaponName === "Combat Knife"
    ? {
        oldX: reader.f32(),
        oldY: reader.f32(),
        point2X: reader.f32(),
        point2Y: reader.f32(),
        point2OldX: reader.f32(),
        point2OldY: reader.f32(),
        ...readKnifePickupFlags(reader),
      }
    : {};
  return {
    id,
    weaponIndex,
    weaponName,
    ammo,
    x,
    y,
    vx,
    vy,
    ageTicks,
    ...point2,
  };
}

function readKnifePickupFlags(reader: ByteReader): Pick<
  SnapshotWeaponPickup,
  "flipped" | "staticType" | "ownerTeam"
> {
  const flags = reader.u8();
  return {
    flipped: (flags & 1) !== 0,
    staticType: (flags & 2) !== 0,
    ownerTeam: reader.u8() as SnapshotWeaponPickup["ownerTeam"],
  };
}

function stringId(strings: Map<string, number>, value: string): number {
  const id = strings.get(value);
  if (id === undefined) {
    throw new Error("Snapshot string table is incomplete");
  }
  return id;
}

function readString(reader: ByteReader, strings: string[]): string {
  const id = reader.u16();
  const value = strings[id];
  if (value === undefined) {
    throw new Error(`Snapshot references missing string ${id}`);
  }
  return value;
}

function animationId(animation: SoldatAnimationName): number {
  const id = ANIMATION_IDS.get(animation);
  if (id === undefined) {
    throw new Error(`Unknown Soldat animation: ${animation}`);
  }
  return id;
}

function readAnimation(reader: ByteReader): SoldatAnimationName {
  const id = reader.u8();
  const animation = ANIMATIONS[id];
  if (!animation) {
    throw new Error(`Snapshot references unknown animation ${id}`);
  }
  return animation;
}

class ByteWriter {
  private buffer = new Uint8Array(512);
  private view = new DataView(this.buffer.buffer);
  private offset = 0;

  u8(value: number): void {
    this.ensure(1);
    this.view.setUint8(this.offset, value);
    this.offset += 1;
  }

  u16(value: number): void {
    this.ensure(2);
    this.view.setUint16(this.offset, value, false);
    this.offset += 2;
  }

  u32(value: number): void {
    this.ensure(4);
    this.view.setUint32(this.offset, value, false);
    this.offset += 4;
  }

  i32(value: number): void {
    this.ensure(4);
    this.view.setInt32(this.offset, value, false);
    this.offset += 4;
  }

  f32(value: number): void {
    this.ensure(4);
    this.view.setFloat32(this.offset, value, false);
    this.offset += 4;
  }

  f64(value: number): void {
    this.ensure(8);
    this.view.setFloat64(this.offset, value, false);
    this.offset += 8;
  }

  bytes(value: Uint8Array): void {
    this.ensure(value.byteLength);
    this.buffer.set(value, this.offset);
    this.offset += value.byteLength;
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.offset);
  }

  private ensure(bytes: number): void {
    if (this.offset + bytes <= this.buffer.byteLength) {
      return;
    }
    let size = this.buffer.byteLength;
    while (size < this.offset + bytes) {
      size *= 2;
    }
    const next = new Uint8Array(size);
    next.set(this.buffer);
    this.buffer = next;
    this.view = new DataView(next.buffer);
  }
}

class ByteReader {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  u8(): number {
    this.ensure(1);
    return this.view.getUint8(this.offset++);
  }

  u16(): number {
    this.ensure(2);
    const value = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return value;
  }

  u32(): number {
    this.ensure(4);
    const value = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return value;
  }

  i32(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return value;
  }

  f32(): number {
    this.ensure(4);
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }

  f64(): number {
    this.ensure(8);
    const value = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return value;
  }

  bytes(length: number): Uint8Array {
    this.ensure(length);
    const value = this.data.subarray(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }

  finish(): void {
    if (this.offset !== this.data.byteLength) {
      throw new Error(`Snapshot datagram has ${this.data.byteLength - this.offset} trailing bytes`);
    }
  }

  private ensure(bytes: number): void {
    if (this.offset + bytes > this.data.byteLength) {
      throw new Error("Truncated snapshot datagram");
    }
  }
}
