import type { Bounds, PmsMap } from "./pms";
import type { InputState } from "./sim";
import type { WeaponListResponse } from "./weapons";

export const PROTOCOL_VERSION = 1;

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
  jetFuel: number;
  onGround: boolean;
  jetting: boolean;
  inputSeq: number;
  weaponIndex: number;
  weaponName: string;
  ammoInClip: number;
  reloading: boolean;
  reloadProgress: number;
  kills: number;
  deaths: number;
};

export type SnapshotProjectile = {
  id: number;
  ownerId: string;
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

export type { WeaponListResponse };
