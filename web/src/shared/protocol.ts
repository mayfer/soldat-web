import type { Bounds, PmsMap } from "./pms";
import {
  soldatSmallInt,
  type InputState,
  type SoldatAnimationName,
} from "./sim";
import type { WeaponListResponse } from "./weapons";

// v6 adds stable fire/pellet identities for predicted projectile reconciliation.
export const PROTOCOL_VERSION = 6;

export type TransportName = "websocket" | "webtransport";

export type ClientHelloMessage = {
  type: "hello";
  protocol: number;
  name?: string;
  map?: string;
};

export type ClientInputMessage = {
  type: "input";
  input: InputState;
};

export type ClientRespawnMessage = {
  type: "respawn";
};

export type ClientMessage =
  | ClientHelloMessage
  | ClientInputMessage
  | ClientRespawnMessage;

export type SnapshotPlayer = {
  id: string;
  name: string;
  color: string;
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
  weaponIndex: number;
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
  radius: number;
  weaponIndex: number;
  weaponName: string;
  bulletStyle: number;
  color: string;
};

export type GameEventKind =
  | "fire"
  | "reload"
  | "weaponSwitch"
  | "hit"
  | "death"
  | "explosion"
  | "spawn";

export type ServerGameEvent = {
  id: number;
  kind: GameEventKind;
  x: number;
  y: number;
  playerId?: string;
  targetId?: string;
  weaponIndex?: number;
  weaponName?: string;
  bulletStyle?: number;
  impactVX?: number;
  impactVY?: number;
  /** Current native Gostek weapon pose for a one-tick Primary_*_Fire overlay. */
  weaponPoint15X?: number;
  weaponPoint15Y?: number;
  weaponPoint16X?: number;
  weaponPoint16Y?: number;
  direction?: -1 | 1;
  sound: string;
};

export type ServerWelcomeMessage = {
  type: "welcome";
  protocol: number;
  id: string;
  map: string;
  tick: number;
  transport: TransportName;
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
        (value.map !== undefined && typeof value.map !== "string")
      ) {
        return undefined;
      }
      return {
        type: "hello",
        protocol: value.protocol as number,
        ...(value.name === undefined ? {} : { name: value.name as string }),
        ...(value.map === undefined ? {} : { map: value.map as string }),
      };
    case "input": {
      const input = parseInputState(value.input);
      return input ? { type: "input", input } : undefined;
    }
    case "respawn":
      return { type: "respawn" };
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
  ] as const;
  if (booleans.some((field) => typeof value[field] !== "boolean")) {
    return undefined;
  }
  if (
    !Number.isSafeInteger(value.seq) ||
    (value.seq as number) < 0 ||
    !Number.isSafeInteger(value.fireId) ||
    (value.fireId as number) < 0 ||
    !Number.isSafeInteger(value.weaponIndex) ||
    !Number.isFinite(value.aimX) ||
    !Number.isFinite(value.aimY)
  ) {
    return undefined;
  }

  return {
    seq: value.seq as number,
    fireId: value.fireId as number,
    left: value.left as boolean,
    right: value.right as boolean,
    up: value.up as boolean,
    down: value.down as boolean,
    jump: value.jump as boolean,
    prone: value.prone as boolean,
    jet: value.jet as boolean,
    fire: value.fire as boolean,
    weaponIndex: value.weaponIndex as number,
    aimX: soldatSmallInt(value.aimX as number),
    aimY: soldatSmallInt(value.aimY as number),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
