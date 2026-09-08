import type { Bounds, PmsMap } from "./pms";
import {
  soldatSmallInt,
  type InputState,
  type SoldatAnimationName,
} from "./sim";
import type { WeaponListResponse } from "./weapons";
import type { FlagKind, RoundState, RoomConfig, RoomSummary, TeamId } from "./gameModes";

// v17 consumes inputs in tick order and repeats recent samples in datagrams.
// Snapshot layout is unchanged; inputSeq now acknowledges applied inputs.
export const PROTOCOL_VERSION = 17;
export const MAX_INPUT_HISTORY = 2;

export type TransportName = "websocket" | "webtransport";

export type ClientHelloMessage = {
  type: "hello";
  protocol: number;
  name?: string;
  roomId?: string;
  roomToken?: string;
  authTicket?: string;
};

export type ClientInputMessage = {
  type: "input";
  input: InputState;
  /** Older samples in ascending sequence order, repeated for datagram loss. */
  previousInputs?: InputState[];
};

export type ClientRespawnMessage = {
  type: "respawn";
};

export type ClientTeamMessage = { type: "team"; team: TeamId };
export type ClientLoadoutMessage = { type: "loadout"; primaryWeaponIndex: number };

export type ClientMessage =
  | ClientHelloMessage
  | ClientInputMessage
  | ClientRespawnMessage
  | ClientTeamMessage
  | ClientLoadoutMessage;

export type SnapshotPlayer = {
  id: string;
  name: string;
  color: string;
  team: TeamId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  health: number;
  /** Native server countdown in 60 Hz ticks; zero while alive. */
  respawnCounter: number;
  jetFuel: number;
  onGround: boolean;
  groundNormalX: number;
  groundNormalY: number;
  groundPolyType: number;
  jetting: boolean;
  inputSeq: number;
  forceX: number;
  forceY: number;
  simulationAccumulator: number;
  simulationTick: number;
  direction: -1 | 1;
  wasJumping: boolean;
  wasRunningLeft: boolean;
  proneDirection: -1 | 1;
  /** Native GrenadeCanThrow latch, retained while E remains held. */
  grenadeCanThrow: boolean;
  weaponIndex: number;
  primaryWeaponIndex: number;
  secondaryWeaponIndex: number;
  weaponName: string;
  ammoInClip: number;
  reloading: boolean;
  reloadProgress: number;
  kills: number;
  deaths: number;
  legsAnimation: SoldatAnimationName;
  legsFrame: number;
  legsFrameTick: number;
  bodyAnimation: SoldatAnimationName;
  bodyFrame: number;
  bodyFrameTick: number;
  /** Native pose frames sampled before DoAnimation advances either track. */
  poseLegsFrame: number;
  poseBodyFrame: number;
  /** Native Roll/RollBack skeleton origin correction for this sampled pose. */
  poseOffsetX: number;
  poseOffsetY: number;
  /** Pre-DoAnimation skeleton weapon anchors retained for the next Fire tick. */
  retainedPoint15X: number;
  retainedPoint15Y: number;
  retainedPoint16X: number;
  retainedPoint16Y: number;
};

export type SnapshotProjectile = {
  id: number;
  ownerId: string;
  fireId: number;
  pelletIndex: number;
  x: number;
  y: number;
  previousX: number;
  previousY: number;
  /** Native remaining lifetime in 60 Hz ticks; fractional while rendered. */
  timeoutTicks: number;
  /** Authoritative velocity in web pixels/second (present for thrown knives). */
  vx?: number;
  vy?: number;
  radius: number;
  weaponIndex: number;
  weaponName: string;
  bulletStyle: number;
  color: string;
};

export type SnapshotWeaponPickup = {
  id: number;
  weaponIndex: number;
  weaponName: string;
  ammo: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageTicks: number;
  /** Native Things.pas Skeleton.Pos[2] for two-point dropped weapons. */
  point2X?: number;
  point2Y?: number;
  /** Native Verlet history required to advance both knife endpoints locally. */
  oldX?: number;
  oldY?: number;
  point2OldX?: number;
  point2OldY?: number;
  staticType?: boolean;
  ownerTeam?: TeamId;
  /** knife2.png when the native owner faced left at Thing creation. */
  flipped?: boolean;
};

export type GameEventKind =
  | "fire"
  | "projectileTerminate"
  | "jump"
  | "roll"
  | "reload"
  | "weaponSwitch"
  | "hit"
  | "death"
  | "explosion"
  | "spawn"
  | "grenadePin"
  | "grenadeThrow"
  | "weaponThrow"
  | "weaponDrop"
  | "weaponPickup"
  | "objectivePickup"
  | "objectiveReturn"
  | "objectiveCapture"
  | "kitPickup"
  | "regenerate";

export type ServerGameEvent = {
  id: number;
  kind: GameEventKind;
  x: number;
  y: number;
  playerId?: string;
  targetId?: string;
  playerName?: string;
  targetName?: string;
  playerTeam?: TeamId;
  targetTeam?: TeamId;
  /** Post-event score, used by Soldat's kill console. */
  playerScore?: number;
  objectiveKind?: FlagKind;
  team?: TeamId;
  message?: string;
  weaponIndex?: number;
  weaponName?: string;
  bulletStyle?: number;
  /** Cumulative owner-local identity for reliable projectile retirement. */
  fireId?: number;
  impactVX?: number;
  impactVY?: number;
  /** Current native Gostek weapon pose for a one-tick Primary_*_Fire overlay. */
  weaponPoint15X?: number;
  weaponPoint15Y?: number;
  weaponPoint16X?: number;
  weaponPoint16Y?: number;
  direction?: -1 | 1;
  sound?: string;
  /** Native UI stings (for example ctf.wav) ignore world attenuation. */
  soundGlobal?: boolean;
};

export type ServerWelcomeMessage = {
  type: "welcome";
  protocol: number;
  id: string;
  map: string;
  tick: number;
  transport: TransportName;
  roomId: string;
  allowedWeapons?: string[];
};

export type ServerMapChangedMessage = {
  type: "mapChanged";
  map: string;
  bounds: Bounds;
};

export type ServerSnapshotMessage = {
  type: "snapshot";
  tick: number;
  serverTime: number;
  players: SnapshotPlayer[];
  projectiles: SnapshotProjectile[];
  pickups: SnapshotWeaponPickup[];
  round: RoundState;
};

export type ServerNoticeMessage = {
  type: "notice";
  message: string;
};

export type ServerEventMessage = {
  type: "event";
  event: ServerGameEvent;
};

export type ServerMessage =
  | ServerWelcomeMessage
  | ServerMapChangedMessage
  | ServerSnapshotMessage
  | ServerEventMessage
  | ServerNoticeMessage;

export type MapListResponse = {
  maps: string[];
  defaultMap: string;
};

export type MapResponse = {
  map: PmsMap;
};

export type WebTransportConfigResponse = {
  enabled: boolean;
  port?: number;
  path?: string;
  url?: string;
  certificateHash?: string;
};

export type RoomListResponse = { rooms: RoomSummary[] };
export type RoomCreateRequest = Partial<RoomConfig>;
export type RoomCreateResponse = { room: RoomSummary; url: string };
export type RememberedRoomCredential = { id: string };

export type { WeaponListResponse };

export function parseClientMessage(value: unknown): ClientMessage | undefined {
  if (!isRecord(value) || typeof value.type !== "string") {
    return undefined;
  }

  switch (value.type) {
    case "hello":
      if (
        !Number.isSafeInteger(value.protocol) ||
        (value.name !== undefined && typeof value.name !== "string") ||
        (value.roomId !== undefined && typeof value.roomId !== "string") ||
        (value.roomToken !== undefined && typeof value.roomToken !== "string") ||
        (value.authTicket !== undefined && (typeof value.authTicket !== "string" || value.authTicket.length > 128))
      ) {
        return undefined;
      }
      return {
        type: "hello",
        protocol: value.protocol as number,
        ...(value.name === undefined ? {} : { name: value.name as string }),
        ...(value.roomId === undefined ? {} : { roomId: value.roomId as string }),
        ...(value.roomToken === undefined ? {} : { roomToken: value.roomToken as string }),
        ...(value.authTicket === undefined ? {} : { authTicket: value.authTicket as string }),
      };
    case "input": {
      const input = parseInputState(value.input);
      if (!input) return undefined;
      if (value.previousInputs === undefined) return { type: "input", input };
      if (!Array.isArray(value.previousInputs) || value.previousInputs.length > MAX_INPUT_HISTORY) {
        return undefined;
      }
      const previousInputs: InputState[] = [];
      let previousSequence = -1;
      for (const raw of value.previousInputs) {
        const sample = parseInputState(raw);
        if (!sample || sample.seq <= previousSequence || sample.seq >= input.seq) return undefined;
        previousInputs.push(sample);
        previousSequence = sample.seq;
      }
      return { type: "input", input, previousInputs };
    }
    case "respawn":
      return { type: "respawn" };
    case "team":
      return Number.isSafeInteger(value.team) && (value.team as number) >= 0 && (value.team as number) <= 4
        ? { type: "team", team: value.team as TeamId }
        : undefined;
    case "loadout":
      return Number.isSafeInteger(value.primaryWeaponIndex) &&
        (value.primaryWeaponIndex as number) >= 0
        ? {
            type: "loadout",
            primaryWeaponIndex: value.primaryWeaponIndex as number,
          }
        : undefined;
    default:
      return undefined;
  }
}

function parseInputState(value: unknown): InputState | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const booleans = [
    "left",
    "right",
    "up",
    "down",
    "jump",
    "prone",
    "jet",
    "fire",
    "grenade",
    "reload",
    "throwWeapon",
  ] as const;
  if (booleans.some((field) => typeof value[field] !== "boolean")) {
    return undefined;
  }
  const throwLaunchFields = [
    "throwLaunchX",
    "throwLaunchY",
    "throwVelocityX",
    "throwVelocityY",
  ] as const;
  const hasThrowLaunch = throwLaunchFields.some(
    (field) => value[field] !== undefined,
  );
  const hasCompleteThrowLaunch = throwLaunchFields.every(
    (field) => typeof value[field] === "number" && Number.isFinite(value[field]),
  );
  if (
    !Number.isSafeInteger(value.seq) ||
    (value.seq as number) < 0 ||
    !Number.isSafeInteger(value.fireId) ||
    (value.fireId as number) < 0 ||
    !Number.isSafeInteger(value.throwId) ||
    (value.throwId as number) < 0 ||
    (value.throwId as number) > 0x7fff_ffff ||
    !Number.isSafeInteger(value.throwChargeTicks) ||
    (value.throwChargeTicks as number) < 0 ||
    (value.throwChargeTicks as number) > 30 ||
    !Number.isSafeInteger(value.weaponIndex) ||
    !Number.isFinite(value.aimX) ||
    !Number.isFinite(value.aimY) ||
    (hasThrowLaunch && !hasCompleteThrowLaunch)
  ) {
    return undefined;
  }

  return {
    seq: value.seq as number,
    fireId: value.fireId as number,
    throwId: value.throwId as number,
    throwChargeTicks: value.throwChargeTicks as number,
    ...(hasCompleteThrowLaunch
      ? {
          throwLaunchX: Math.fround(value.throwLaunchX as number),
          throwLaunchY: Math.fround(value.throwLaunchY as number),
          throwVelocityX: Math.fround(value.throwVelocityX as number),
          throwVelocityY: Math.fround(value.throwVelocityY as number),
        }
      : {}),
    throwWeapon: value.throwWeapon as boolean,
    left: value.left as boolean,
    right: value.right as boolean,
    up: value.up as boolean,
    down: value.down as boolean,
    jump: value.jump as boolean,
    prone: value.prone as boolean,
    jet: value.jet as boolean,
    fire: value.fire as boolean,
    grenade: value.grenade as boolean,
    reload: value.reload as boolean,
    weaponIndex: value.weaponIndex as number,
    aimX: soldatSmallInt(value.aimX as number),
    aimY: soldatSmallInt(value.aimY as number),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
