export const CLASSIC_GAME_MODES = [
  "deathmatch",
  "pointmatch",
  "teammatch",
  "ctf",
  "rambomatch",
  "infiltration",
  "htf",
] as const;

export const GAME_MODES = [...CLASSIC_GAME_MODES, "knifeDeathmatch"] as const;

export type GameMode = (typeof GAME_MODES)[number];
export type TeamId = 0 | 1 | 2 | 3 | 4;
export type RoomVisibility = "public" | "private";
export type SelectionPolicy = "fixed" | "rotate" | "shuffle";

export const TEAM_NONE: TeamId = 0;
export const TEAM_ALPHA: TeamId = 1;
export const TEAM_BRAVO: TeamId = 2;

export const MODE_LABELS: Record<GameMode, string> = {
  deathmatch: "Deathmatch",
  pointmatch: "Pointmatch",
  teammatch: "Teammatch",
  ctf: "Capture the Flag",
  rambomatch: "Rambomatch",
  infiltration: "Infiltration",
  htf: "Hold the Flag",
  knifeDeathmatch: "Knife-Only Deathmatch",
};

export const TEAM_MODES = new Set<GameMode>([
  "teammatch",
  "ctf",
  "infiltration",
  "htf",
]);

export type RoomConfig = {
  name: string;
  visibility: RoomVisibility;
  modePolicy: "fixed" | "shuffle";
  modes: GameMode[];
  mapPolicy: "fixed" | "rotate";
  maps: string[];
  scoreLimit: number;
  timeLimitMinutes: number;
  maxPlayers: number;
  /** Desired bot population. Bots yield their slots to joining humans. */
  botCount: number;
  /** Spawn the map-authored medikit and grenade-kit crates. Defaults to native on. */
  kitsEnabled?: boolean;
};

export type RoomSummary = {
  id: string;
  name: string;
  visibility: RoomVisibility;
  playerCount: number;
  humanPlayerCount: number;
  botPlayerCount: number;
  maxPlayers: number;
  mode: GameMode;
  modeLabel: string;
  map: string;
  permanent: boolean;
  empty: boolean;
};

export type FlagKind = "alpha" | "bravo" | "yellow" | "bow";
export type FlagStatus = "base" | "carried" | "dropped";

export type ObjectiveState = {
  kind: FlagKind;
  team: TeamId;
  x: number;
  y: number;
  baseX: number;
  baseY: number;
  status: FlagStatus;
  carrierId?: string;
  returnTicks: number;
};

export function objectivePresentationPosition(
  objective: ObjectiveState,
  carrier: { id: string; x: number; y: number } | undefined,
  attachmentOffset: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  if (objective.status !== "carried" || !objective.carrierId || carrier?.id !== objective.carrierId) {
    return { x: objective.x, y: objective.y };
  }
  return {
    x: carrier.x + attachmentOffset.x,
    y: carrier.y + attachmentOffset.y,
  };
}

export type RoundState = {
  mode: GameMode;
  modeLabel: string;
  round: number;
  phase: "playing" | "intermission";
  ticksRemaining: number;
  scoreLimit: number;
  teamScores: [number, number, number, number, number];
  objectives: ObjectiveState[];
};

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  name: "General Admission",
  visibility: "public",
  modePolicy: "shuffle",
  modes: [...CLASSIC_GAME_MODES],
  mapPolicy: "rotate",
  maps: [],
  scoreLimit: 0,
  timeLimitMinutes: 10,
  maxPlayers: 16,
  botCount: 0,
  kitsEnabled: true,
};

export function isGameMode(value: unknown): value is GameMode {
  return typeof value === "string" && GAME_MODES.includes(value as GameMode);
}

export function isTeamMode(mode: GameMode): boolean {
  return TEAM_MODES.has(mode);
}

export function inferredMapModes(name: string): GameMode[] {
  const lower = name.toLowerCase();
  if (lower.startsWith("ctf_")) return ["ctf"];
  if (lower.startsWith("inf_")) return ["infiltration"];
  if (lower.startsWith("htf_")) return ["htf"];
  return ["deathmatch", "pointmatch", "teammatch", "rambomatch", "knifeDeathmatch"];
}

export function defaultScoreLimit(mode: GameMode): number {
  switch (mode) {
    case "ctf": return 10;
    case "infiltration": return 90;
    case "htf": return 80;
    default: return 30;
  }
}

export function chooseNext<T>(values: readonly T[], current: T | undefined): T {
  if (values.length === 0) throw new Error("Cannot choose from an empty rotation");
  if (values.length === 1) return values[0];
  const index = current === undefined ? -1 : values.indexOf(current);
  return values[(index + 1 + values.length) % values.length];
}

export function chooseShuffled<T>(values: readonly T[], current: T | undefined): T {
  if (values.length === 0) throw new Error("Cannot choose from an empty shuffle");
  if (values.length === 1) return values[0];
  const candidates = values.filter((value) => value !== current);
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function sanitizeRoomConfig(value: unknown, availableMaps: readonly string[]): RoomConfig {
  const input = isRecord(value) ? value : {};
  const modes = Array.isArray(input.modes)
    ? [...new Set(input.modes.filter(isGameMode))]
    : [];
  const mapSet = new Set(availableMaps);
  const maps = Array.isArray(input.maps)
    ? [...new Set(input.maps.filter((map): map is string => typeof map === "string" && mapSet.has(map)))]
    : [];
  const modePolicy = input.modePolicy === "shuffle" ? "shuffle" : "fixed";
  const mapPolicy = input.mapPolicy === "rotate" ? "rotate" : "fixed";
  const maxPlayers = boundedInteger(input.maxPlayers, 2, 32, 16);
  return {
    name: typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 40)
      : "Soldat Room",
    visibility: input.visibility === "private" ? "private" : "public",
    modePolicy,
    modes: modePolicy === "fixed" ? [modes[0] ?? "deathmatch"] : (modes.length ? modes : [...GAME_MODES]),
    mapPolicy,
    maps: mapPolicy === "fixed" ? [maps[0] ?? availableMaps[0]].filter(Boolean) : (maps.length ? maps : [...availableMaps]),
    scoreLimit: boundedInteger(input.scoreLimit, 1, 500, 30),
    timeLimitMinutes: boundedInteger(input.timeLimitMinutes, 1, 60, 10),
    maxPlayers,
    botCount: boundedInteger(input.botCount, 0, maxPlayers, 0),
    kitsEnabled: input.kitsEnabled !== false,
  };
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number): number {
  return Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value as number)) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
