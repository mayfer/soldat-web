import { effectiveWeaponIds, selectableWeapon, ROOM_WEAPON_IDS } from "../shared/weaponRules";
import type { Identity } from "./auth";
import type { StatsStore } from "./stats";
import { RoundStats } from "./roundStats";
import type {
  ClientMessage,
  ServerMessage,
  ServerGameEvent,
  SnapshotPlayer,
  SnapshotProjectile,
  SnapshotWeaponPickup,
  TransportName,
} from "../shared/protocol";
import { PROTOCOL_VERSION, parseClientMessage } from "../shared/protocol";
import type { PmsMap } from "../shared/pms";
import { deliveryForServerMessage } from "../shared/wire";
import { PlayerInputQueue } from "../shared/inputStream";
import { nextAuthoritativeFireId } from "../shared/projectileReconciliation";
import type { GostekAnimationLibrary } from "../shared/gostek";
import {
  ammoInClip,
  advanceRespawnCounter,
  beginManualReload,
  canBeginWeaponThrow,
  completeGrenadeThrow,
  createPlayer,
  damagePlayersFromExplosion,
  damagePlayersFromProjectile,
  initializeCombatKnifePickup,
  initializePlayerGostekSkeleton,
  projectileExplosionPosition,
  respawnPlayer,
  resolveConflictingActionInput,
  soldatSmallInt,
  spawnFragGrenade,
  spawnMeleeProjectile,
  spawnThrownKnife,
  reloadProgressForPlayer,
  SOLDAT_DEFAULT_HEALTH,
  spawnProjectile,
  startReload,
  stepPlayer,
  stepProjectile,
  stepThrownKnifeTick,
  stepWeaponPickup,
  type ThrownKnifeLaunchState,
  thrownWeaponPickupVelocity,
  weaponPickupPlayerDistance,
  switchWeapon,
  type InputState,
  type SimPlayer,
  type SimProjectile,
  type SimWeaponPickup,
} from "../shared/sim";
import {
  DEFAULT_WEAPON_INDEX,
  fireSoundForWeapon,
  isLoadoutPrimaryWeapon,
  parseWeaponsIni,
  reloadSoundForWeapon,
  usesPunchAttack,
  weaponByIndex,
  type WeaponDefinition,
} from "../shared/weapons";
import { BASE_ROOT, DEFAULT_MAP, loadMap } from "./maps";
import { loadGostekAnimations } from "./gostekAnimations";
import {
  controlBot,
  createBotBrain,
  loadBotProfiles,
  type BotBrain,
  type BotProfile,
} from "./bots";
import {
  DEFAULT_ROOM_CONFIG,
  MODE_LABELS,
  TEAM_ALPHA,
  TEAM_BRAVO,
  TEAM_NONE,
  chooseNext,
  chooseShuffled,
  defaultScoreLimit,
  inferredMapModes,
  isTeamMode,
  type GameMode,
  type ObjectiveState,
  type RoomConfig,
  type RoomSummary,
  type RoundState,
  type TeamId,
} from "../shared/gameModes";
import {
  MAP_KIT_SNAPSHOT_IDENTITY,
  applyNativeInitialKitScatter,
  selectNativeKitSpawn,
  type NativeMapKitKind,
} from "../shared/kitPickups";

export type RoomConnection = {
  /** Trusted server identity; never supplied by a gameplay packet. */
  identity?: Identity;
  roomId?: string;
  id: string;
  transport: TransportName;
  sendReliable: (message: string) => void;
  sendUnreliable: (message: string) => void;
};

const COLORS = [
  "#d9534f",
  "#3aa2ff",
  "#7ac943",
  "#f5b942",
  "#c178ff",
  "#ff7f50",
];
const TICK_SECONDS = 1 / 60;
const MAX_CLOCK_CATCHUP_SECONDS = 0.25;
const CLIENT_MESSAGE_LIMIT_BYTES = 4096;
const CLIENT_STOP_MOVE_TICKS = 90;
const FLAG_TIMEOUT_TICKS = 25 * 60;
const BASE_RADIUS = 75;
const TOUCHDOWN_RADIUS = 28;
const OBJECTIVE_TOUCH_RADIUS = 24;
const INTERMISSION_TICKS = 5 * 60;
/** Stock gun/kit resistance interval: SECOND * 20. */
const MAP_KIT_RESPAWN_TICKS = 20 * 60;

export type GameRoomOptions = {
  stats?: StatsStore;
  id?: string;
  config?: RoomConfig;
  permanent?: boolean;
};

type PendingThrowCommand = {
  throwId: number;
  chargeTicks: number;
  weaponIndex: number;
  aimX: number;
  aimY: number;
  releaseState?: ThrownKnifeLaunchState;
};

type MapKitPickup = {
  id: number;
  kind: NativeMapKitKind;
  x: number;
  y: number;
  ageTicks: number;
  respawnTicks: number;
  spawnIndex?: number;
};

export class GameRoom {
  readonly id: string;
  readonly config: RoomConfig;
  readonly permanent: boolean;
  private mapName = DEFAULT_MAP;
  private map: PmsMap;
  private readonly weapons: WeaponDefinition[];
  private readonly gostekAnimations: GostekAnimationLibrary;
  private readonly connections = new Map<string, RoomConnection>();
  private readonly players = new Map<string, SimPlayer>();
  private readonly bots = new Map<string, BotBrain>();
  private readonly botProfiles: BotProfile[];
  private readonly projectiles = new Map<number, SimProjectile>();
  private readonly weaponPickups = new Map<number, SimWeaponPickup>();
  private readonly mapKits = new Map<number, MapKitPickup>();
  private readonly grenadeAmmo = new Map<string, number>();
  private readonly lastMedicalPickupTick = new Map<string, number>();
  private readonly helloReceived = new Set<string>();
  private readonly lastInputTick = new Map<string, number>();
  private readonly inputQueues = new Map<string, PlayerInputQueue>();
  private readonly conflictingActionHistory = new Map<
    string,
    Pick<
      SimPlayer,
      "wasThrowingGrenade" | "wasThrowingWeapon" | "wasReloadingWeapon"
    >
  >();
  private readonly lastFiredClientId = new Map<string, number>();
  private readonly lastThrowId = new Map<string, number>();
  private readonly pendingThrowCommands = new Map<string, PendingThrowCommand>();
  private readonly pendingWeaponDrops = new Map<string, { ticks: number; weaponIndex: number }>();
  private tick = 0;
  private nextEventId = 1;
  private nextProjectileId = 1;
  private nextPickupId = 1;
  private nextBotId = 1;
  private snapshotAccumulator = 0;
  private clockAccumulator = 0;
  private lastClockAt = 0;
  private timer: Timer | undefined;
  private mode: GameMode;
  private readonly stats: RoundStats;
  private roundNumber = 1;
  private roundTicksRemaining: number;
  private intermissionTicks = 0;
  private teamScores: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private objectives: ObjectiveState[] = [];
  private readonly multiKill = new Map<string, { count: number; expiresAt: number }>();
  private readonly ramboWeapons = new Map<string, number>();

  private constructor(
    map: PmsMap,
    weapons: WeaponDefinition[],
    gostekAnimations: GostekAnimationLibrary,
    botProfiles: BotProfile[],
    options: GameRoomOptions,
  ) {
    this.stats = new RoundStats(options.stats);
    this.id = options.id ?? "general";
    this.config = options.config ?? { ...DEFAULT_ROOM_CONFIG, maps: [DEFAULT_MAP] };
    this.permanent = options.permanent ?? false;
    this.map = map;
    this.weapons = weapons;
    this.gostekAnimations = gostekAnimations;
    this.botProfiles = botProfiles;
    this.mode = this.config.modes[0] ?? "deathmatch";
    this.roundTicksRemaining = this.config.timeLimitMinutes * 60 * 60;
    this.resetObjectives();
    this.resetMapKits();
  }

  static async create(options: GameRoomOptions = {}): Promise<GameRoom> {
    const mapName = options.config?.maps[0] ?? DEFAULT_MAP;
    const [map, weapons, gostekAnimations, botProfiles] = await Promise.all([
      loadMap(mapName),
      loadWeapons(),
      loadGostekAnimations(),
      loadBotProfiles(),
    ]);
    const room = new GameRoom(map, weapons, gostekAnimations, botProfiles, options);
    room.mapName = mapName;
    room.resetObjectives();
    room.restoreConfiguredBots();
    return room;
  }

  get playerCount(): number { return this.players.size; }
  get botPlayerCount(): number { return this.bots.size; }
  get humanPlayerCount(): number { return this.playerCount - this.botPlayerCount; }

  summary(): RoomSummary {
    return {
      id: this.id,
      name: this.config.name,
      visibility: this.config.visibility,
      playerCount: this.playerCount,
      humanPlayerCount: this.humanPlayerCount,
      botPlayerCount: this.botPlayerCount,
      maxPlayers: this.config.maxPlayers,
      mode: this.mode,
      modeLabel: MODE_LABELS[this.mode],
      map: this.mapName,
      permanent: this.permanent,
      empty: this.humanPlayerCount === 0,
    };
  }

  getWeaponDefinitions(): WeaponDefinition[] {
    return this.weapons;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.lastClockAt = performance.now();
    // Timers are only wakeups. Elapsed time is accumulated into exact 60 Hz
    // simulation ticks so a late callback cannot slow the authoritative world.
    this.timer = setInterval(() => this.pumpClock(performance.now()), 4);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  addConnection(connection: RoomConnection): void {
    this.connections.set(connection.id, connection);
  }

  removeConnection(id: string): void {
    const departing = this.players.get(id);
    if (departing) this.stats.leave(departing);
    this.dropObjectiveForPlayer(id);
    this.connections.delete(id);
    this.players.delete(id);
    this.helloReceived.delete(id);
    this.lastInputTick.delete(id);
    this.inputQueues.delete(id);
    this.conflictingActionHistory.delete(id);
    this.lastFiredClientId.delete(id);
    this.lastThrowId.delete(id);
    this.pendingThrowCommands.delete(id);
    this.pendingWeaponDrops.delete(id);
    this.grenadeAmmo.delete(id);
    this.lastMedicalPickupTick.delete(id);
    this.restoreConfiguredBots();
  }

  /** Bots are soft occupants: evict one before testing human capacity. */
  prepareHumanSlot(): boolean {
    if (this.humanPlayerCount >= this.config.maxPlayers) return false;
    if (this.playerCount >= this.config.maxPlayers) {
      const botId = this.bots.keys().next().value as string | undefined;
      if (botId) this.removeBot(botId);
    }
    return this.playerCount < this.config.maxPlayers;
  }

  private addBot(): void {
    if (this.playerCount >= this.config.maxPlayers || this.botProfiles.length === 0) return;
    const ordinal = this.nextBotId++;
    const profile = this.botProfiles[(ordinal - 1) % this.botProfiles.length];
    const id = `bot:${this.id}:${ordinal}`;
    const team = this.assignTeam();
    const knife = this.weaponIndex("Combat Knife", DEFAULT_WEAPON_INDEX);
    const punch = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
    const favorite = this.weaponIndex(profile.favoriteWeapon, DEFAULT_WEAPON_INDEX);
    const primary = this.mode === "knifeDeathmatch" ? knife : favorite;
    const player = createPlayer(id, profile.name, colorForTeam(team, profile.color), this.map, primary, team);
    player.primaryWeaponIndex = primary;
    player.secondaryWeaponIndex = this.mode === "knifeDeathmatch" ? punch : knife;
    player.preferredPrimaryWeaponIndex = favorite;
    player.simulationTick = this.tick;
    initializePlayerGostekSkeleton(player, this.gostekAnimations);
    this.resetPlayerWeapons(player);
    this.players.set(id, player);
    this.stats.join(id, undefined, team);
    this.bots.set(id, createBotBrain(profile, ordinal * 0x9e3779b1));
    this.lastInputTick.set(id, this.tick);
    this.lastFiredClientId.set(id, 0);
    this.lastThrowId.set(id, 0);
    this.grenadeAmmo.set(id, this.canUseGrenades() ? 1 : 0);
  }

  private removeBot(id: string): void {
    const departing = this.players.get(id);
    if (departing) this.stats.leave(departing);
    this.dropObjectiveForPlayer(id);
    this.players.delete(id);
    this.bots.delete(id);
    this.lastInputTick.delete(id);
    this.conflictingActionHistory.delete(id);
    this.lastFiredClientId.delete(id);
    this.lastThrowId.delete(id);
    this.pendingThrowCommands.delete(id);
    this.pendingWeaponDrops.delete(id);
    this.grenadeAmmo.delete(id);
    this.lastMedicalPickupTick.delete(id);
  }

  private restoreConfiguredBots(): void {
    const desired = Math.max(0, Math.min(this.config.botCount, this.config.maxPlayers) - this.humanPlayerCount);
    while (this.bots.size < desired) {
      const before = this.bots.size;
      this.addBot();
      if (this.bots.size === before) break;
    }
    while (this.bots.size > desired) {
      const id = this.bots.keys().next().value as string | undefined;
      if (!id) break;
      this.removeBot(id);
    }
  }

  handleRawMessage(id: string, raw: string | Uint8Array): void {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    if (new TextEncoder().encode(text).byteLength > CLIENT_MESSAGE_LIMIT_BYTES) {
      this.send(id, { type: "notice", message: "Oversized packet ignored" });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.send(id, { type: "notice", message: "Malformed packet ignored" });
      return;
    }

    this.handleParsedMessage(id, parsed);
  }

  handleParsedMessage(id: string, parsed: unknown): void {
    const message = parseClientMessage(parsed);
    if (!message) {
      this.send(id, { type: "notice", message: "Invalid packet ignored" });
      return;
    }

    void this.handleMessage(id, message);
  }

  private async handleMessage(id: string, message: ClientMessage): Promise<void> {
    switch (message.type) {
      case "hello": {
        if (message.protocol !== PROTOCOL_VERSION) {
          this.send(id, {
            type: "notice",
            message: `Protocol mismatch (server ${PROTOCOL_VERSION}, client ${message.protocol})`,
          });
          return;
        }
        let player = this.players.get(id);
        const isFirstHello = !player;
        if (!player) {
          const team = this.assignTeam();
          const knifeIndex = this.weaponIndex("Combat Knife", DEFAULT_WEAPON_INDEX);
          const punchIndex = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
          const primaryIndex = this.mode === "knifeDeathmatch" ? knifeIndex : DEFAULT_WEAPON_INDEX;
          player = createPlayer(
            id,
            `Player ${this.players.size + 1}`,
            colorForTeam(team, COLORS[this.players.size % COLORS.length]),
            this.map,
            primaryIndex,
            team,
          );
          player.primaryWeaponIndex = primaryIndex;
          player.secondaryWeaponIndex = this.mode === "knifeDeathmatch" ? punchIndex : knifeIndex;
          player.preferredPrimaryWeaponIndex = DEFAULT_WEAPON_INDEX;
          // Air-jet recharge is phased by the global MainTickCounter.
          player.simulationTick = this.tick;
          initializePlayerGostekSkeleton(player, this.gostekAnimations);
          this.resetPlayerWeapons(player);
          this.players.set(id, player);
          this.lastInputTick.set(id, this.tick);
          this.lastFiredClientId.set(id, 0);
          this.lastThrowId.set(id, 0);
          this.grenadeAmmo.set(id, this.canUseGrenades() ? 1 : 0);
        }
        this.restoreConfiguredBots();
        this.stats.join(id, this.connections.get(id)?.identity, player.team);
        this.helloReceived.add(id);
        if (typeof message.name === "string" && message.name.trim()) {
          player.name = message.name.trim().slice(0, 22);
        }
        if (isFirstHello) {
          const connection = this.connections.get(id);
          if (!connection) {
            return;
          }
          this.send(id, {
            type: "welcome",
            protocol: PROTOCOL_VERSION,
            id,
            map: this.mapName,
            tick: this.tick,
            transport: connection.transport,
            roomId: this.id,
            allowedWeapons: this.config.allowedWeapons ?? [...ROOM_WEAPON_IDS],
          });
          this.send(id, {
            type: "mapChanged",
            map: this.mapName,
            bounds: this.map.bounds,
          });
          this.broadcastEvent({
            kind: "spawn",
            x: player.x,
            y: player.y,
            playerId: player.id,
            sound: "spawn.wav",
          });
        }
        break;
      }
      case "input": {
        const player = this.players.get(id);
        if (!player || !this.helloReceived.has(id)) return;
        let queue = this.inputQueues.get(id);
        if (!queue) {
          queue = new PlayerInputQueue();
          this.inputQueues.set(id, queue);
        }
        for (const sample of [...(message.previousInputs ?? []), message.input]) {
          if (queue.push(sample, player.input.seq)) this.lastInputTick.set(id, this.tick);
        }
        break;
      }
      case "respawn": {
        // Native servers own the RespawnCounter. A client packet must not
        // bypass the six-second death phase or act as a suicide command.
        break;
      }
      case "loadout": {
        const player = this.players.get(id);
        const weapon = this.weapons[message.primaryWeaponIndex];
        if (!player || !isLoadoutPrimaryWeapon(weapon) || !this.weaponAllowed(weapon.index)) {
          this.send(id, {
            type: "notice",
            message: "That primary weapon is not available in this mode",
          });
          break;
        }
        const previousWeapon = player.weaponIndex;
        const primaryChanged = player.primaryWeaponIndex !== weapon.index;
        const knife = this.weaponIndex("Combat Knife", DEFAULT_WEAPON_INDEX);
        player.preferredPrimaryWeaponIndex = weapon.index;
        player.primaryWeaponIndex = weapon.index;
        player.secondaryWeaponIndex = this.weaponAllowed(knife) ? knife : this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
        switchWeapon(player, weapon.index, this.weapons);
        if (primaryChanged) {
          // A live loadout replacement must earn its ammo through a reload,
          // even if this weapon was previously equipped with a full magazine.
          player.ammoByWeapon[weapon.index] = 0;
          startReload(player, weapon);
        }
        player.input.weaponIndex = weapon.index;
        this.broadcastEvent({
          kind: "weaponSwitch",
          x: player.x,
          y: player.y,
          playerId: player.id,
          weaponIndex: weapon.index,
          weaponName: weapon.name,
          sound: weaponSwitchSound(previousWeapon, weapon.index),
        });
        if (primaryChanged) {
          this.broadcastEvent({
            kind: "reload",
            x: player.x,
            y: player.y,
            playerId: player.id,
            weaponIndex: weapon.index,
            weaponName: weapon.name,
            sound: reloadSoundForWeapon(weapon),
          });
        }
        break;
      }
      case "team": {
        const player = this.players.get(id);
        if (!player) break;
        if (!isTeamMode(this.mode)) {
          player.team = message.team;
          player.color = colorForTeam(message.team, player.color);
          break;
        }
        const allowed = this.mode === "teammatch"
          ? message.team >= 1 && message.team <= 4
          : message.team === TEAM_ALPHA || message.team === TEAM_BRAVO;
        if (!allowed) {
          this.send(id, { type: "notice", message: "That team is not available in this mode" });
          break;
        }
        this.dropObjectiveForPlayer(id);
        this.dropHeldWeapon(player);
        this.lastThrowId.set(id, player.input.throwId);
        this.pendingThrowCommands.delete(id);
        player.team = message.team;
        player.color = colorForTeam(message.team, player.color);
        respawnPlayer(player, this.map, message.team);
        this.resetPlayerWeapons(player);
        initializePlayerGostekSkeleton(player, this.gostekAnimations);
        break;
      }
    }
  }

  private async changeMap(mapName: string): Promise<void> {
    this.map = await loadMap(mapName);
    this.mapName = mapName;
    this.projectiles.clear();
    this.weaponPickups.clear();
    this.pendingThrowCommands.clear();
    this.pendingWeaponDrops.clear();
    for (const player of this.players.values()) {
      this.lastThrowId.set(player.id, player.input.throwId);
      respawnPlayer(player, this.map);
      this.resetPlayerWeapons(player);
      initializePlayerGostekSkeleton(player, this.gostekAnimations);
    }
    this.broadcast({
      type: "mapChanged",
      map: this.mapName,
      bounds: this.map.bounds,
    });
    this.resetObjectives();
    this.resetMapKits();
  }

  private assignTeam(): TeamId {
    if (!isTeamMode(this.mode)) return TEAM_NONE;
    if (this.mode === "teammatch") {
      const counts = [0, 0, 0, 0, 0];
      for (const player of this.players.values()) counts[player.team ?? TEAM_NONE] += 1;
      let selected: TeamId = TEAM_ALPHA;
      for (const team of [1, 2, 3, 4] as TeamId[]) if (counts[team] < counts[selected]) selected = team;
      return selected;
    }
    let alpha = 0;
    let bravo = 0;
    for (const player of this.players.values()) {
      if (player.team === TEAM_ALPHA) alpha += 1;
      if (player.team === TEAM_BRAVO) bravo += 1;
    }
    return alpha <= bravo ? TEAM_ALPHA : TEAM_BRAVO;
  }

  private weaponIndex(name: string, fallback: number): number {
    return this.weapons.find((weapon) => weapon.name === name)?.index ?? fallback;
  }

  private weaponAllowed(index: number): boolean {
    const weapon = this.weapons[index];
    if (!weapon) return false;
    const allowed = effectiveWeaponIds(this.mode, this.config.allowedWeapons);
    if (allowed.includes(weapon.id)) return true;
    const unrestricted = ROOM_WEAPON_IDS.every(id => allowed.includes(id));
    return unrestricted && ["Punch", "Rambo Bow", "Flamed Arrows"].includes(weapon.name);
  }

  private canUseGrenades(): boolean {
    return effectiveWeaponIds(this.mode, this.config.allowedWeapons).includes("grenade");
  }

  private resetPlayerWeapons(player: SimPlayer): void {
    const knife = this.weaponIndex("Combat Knife", DEFAULT_WEAPON_INDEX);
    const punch = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
    const profile = this.bots.get(player.id)?.profile;
    const preferred = profile
      ? this.weaponIndex(profile.favoriteWeapon, DEFAULT_WEAPON_INDEX)
      : player.preferredPrimaryWeaponIndex ?? DEFAULT_WEAPON_INDEX;
    const available = this.weapons.filter(weapon => selectableWeapon(weapon) && this.weaponAllowed(weapon.index));
    const primary = available.find(weapon => weapon.index === preferred)?.index ?? available[0]?.index ?? punch;
    player.preferredPrimaryWeaponIndex = preferred;
    player.primaryWeaponIndex = primary;
    player.secondaryWeaponIndex = primary !== knife && this.weaponAllowed(knife) ? knife : punch;
    player.weaponIndex = primary;
    player.input.weaponIndex = primary;
    player.ammoByWeapon[primary] = weaponByIndex(this.weapons, primary).ammo;
    player.ammoByWeapon[knife] = weaponByIndex(this.weapons, knife).ammo;
    player.ammoByWeapon[punch] = weaponByIndex(this.weapons, punch).ammo;
    // Default sv_maxgrenades is two; native players enter a life carrying one.
    this.grenadeAmmo.set(player.id, this.canUseGrenades() ? 1 : 0);
  }

  private beginWeaponThrow(
    player: SimPlayer,
    throwId: number,
    chargeTicks: number,
    aimX = player.input.aimX,
    aimY = player.input.aimY,
    releaseState?: ThrownKnifeLaunchState,
  ): void {
    if (player.health <= 0 || this.pendingWeaponDrops.has(player.id)) return;
    const weapon = weaponByIndex(this.weapons, player.weaponIndex);
    if (!canBeginWeaponThrow(player, weapon.name)) return;
    player.bodyAnimation = "throwWeapon";
    player.bodyFrame = 1;
    player.bodyFrameTick = 0;
    player.bodyAnimationSpeed = weapon.name === "Combat Knife" ? 2 : 1;
    if (weapon.name === "Combat Knife") {
      // Control.pas adjusts the mouse aim by the current SpriteParts velocity
      // before the release branch normalizes point 15 -> cursor. Preserve the
      // raw release aim from the pending command, but apply that same native
      // tick-velocity adjustment after this tick's authoritative player step.
      const adjustedAimX = soldatSmallInt(
        aimX + (player.fireVelocityX ?? player.vx) / 60,
      );
      const adjustedAimY = soldatSmallInt(
        aimY + (player.fireVelocityY ?? player.vy) / 60,
      );
      const projectile = spawnThrownKnife(
        this.nextProjectileId++,
        {
          ...player,
          input: {
            ...player.input,
            aimX: adjustedAimX,
            aimY: adjustedAimY,
          },
        },
        weapon,
        throwId,
        chargeTicks,
        releaseState,
      );
      this.projectiles.set(projectile.id, projectile);
      this.replaceCurrentWeapon(player, this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX));
      player.bodyAnimation = "stand";
      player.bodyFrame = 1;
      player.bodyFrameTick = 0;
      // This transition occurs after stepPlayer captured the visible pose.
      // Keep the sampled animation/frame pair atomic for knife hit tracing.
      player.poseBodyFrame = 1;
      player.bodyAnimationSpeed = undefined;
      this.broadcastEvent({
        kind: "weaponDrop", x: projectile.x, y: projectile.y, playerId: player.id,
        weaponIndex: weapon.index, weaponName: weapon.name, bulletStyle: 13,
      });
      return;
    }
    this.pendingWeaponDrops.set(player.id, { ticks: 19, weaponIndex: weapon.index });
  }

  private replaceCurrentWeapon(player: SimPlayer, replacement: number): void {
    if (player.weaponIndex === player.secondaryWeaponIndex) player.secondaryWeaponIndex = replacement;
    else player.primaryWeaponIndex = replacement;
    player.weaponIndex = replacement;
    player.reloadTimer = 0;
    player.reloadDuration = 0;
    player.reloadWeaponIndex = undefined;
    player.reloadAmmo = 0;
    player.reloadShellByShell = false;
  }

  private createWeaponPickup(
    weaponIndex: number,
    x: number,
    y: number,
    vx = 0,
    vy = 0,
    ammo = weaponByIndex(this.weapons, weaponIndex).ammo,
    owner?: SimPlayer,
  ): void {
    const weapon = weaponByIndex(this.weapons, weaponIndex);
    if (weapon.name === "Punch" || weapon.name === "Rambo Bow" || weapon.name === "Flamed Arrows") return;
    const pickup: SimWeaponPickup = {
      id: this.nextPickupId++, weaponIndex, weaponName: weapon.name, ammo,
      x, y, vx, vy, ageTicks: 0, ttlTicks: 20 * 60,
    };
    if (weapon.name === "Combat Knife") {
      initializeCombatKnifePickup(pickup, owner);
    }
    this.weaponPickups.set(pickup.id, pickup);
  }

  private dropHeldWeapon(player: SimPlayer, vx = player.vx, vy = player.vy): void {
    const weapon = weaponByIndex(this.weapons, player.weaponIndex);
    if (weapon.name === "Punch") return;
    const x = player.retainedPoint16X ?? player.x;
    const y = player.retainedPoint16Y ?? player.y - 10;
    const ammo = player.ammoByWeapon[weapon.index] ?? weapon.ammo;
    this.createWeaponPickup(weapon.index, x, y, vx, vy, ammo, player);
    this.replaceCurrentWeapon(player, this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX));
    this.broadcastEvent({
      kind: "weaponDrop", x, y, playerId: player.id, weaponIndex: weapon.index,
      weaponName: weapon.name,
    });
  }

  private stepPendingWeaponDrops(): void {
    for (const [playerId, pending] of this.pendingWeaponDrops) {
      pending.ticks -= 1;
      const player = this.players.get(playerId);
      if (!player || player.health <= 0) {
        this.pendingWeaponDrops.delete(playerId);
        continue;
      }
      if (pending.ticks <= 0) {
        if (player.weaponIndex === pending.weaponIndex) {
          const velocity = thrownWeaponPickupVelocity(player);
          this.dropHeldWeapon(player, velocity.x, velocity.y);
        }
        this.pendingWeaponDrops.delete(playerId);
        player.bodyAnimation = "stand";
        player.bodyFrame = 1;
        player.bodyFrameTick = 0;
        player.poseBodyFrame = 1;
        player.bodyAnimationSpeed = undefined;
      } else {
        player.bodyAnimation = "throwWeapon";
        player.bodyFrame = 20 - pending.ticks;
        player.bodyFrameTick = 0;
        player.poseBodyFrame = player.bodyFrame;
        player.bodyAnimationSpeed = 1;
      }
    }
  }

  private stepWeaponPickups(): void {
    const punch = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
    for (const pickup of [...this.weaponPickups.values()]) {
      if (!this.weaponAllowed(pickup.weaponIndex)) { this.weaponPickups.delete(pickup.id); continue; }
      if (!stepWeaponPickup(pickup, this.map)) {
        this.weaponPickups.delete(pickup.id);
        continue;
      }
      // Native checks TimeOut < GUNRESISTTIME - 30 before decrementing it.
      if (pickup.ageTicks <= 31) continue;
      let player: SimPlayer | undefined;
      let closestDistance = Number.POSITIVE_INFINITY;
      for (const candidate of this.players.values()) {
        if (candidate.health <= 0 || candidate.weaponIndex !== punch) continue;
        const distance = weaponPickupPlayerDistance(pickup, candidate);
        if (distance === undefined || distance >= closestDistance) continue;
        closestDistance = distance;
        player = candidate;
      }
      if (!player) continue;
      this.replaceCurrentWeapon(player, pickup.weaponIndex);
      player.ammoByWeapon[pickup.weaponIndex] = pickup.ammo;
      this.weaponPickups.delete(pickup.id);
      this.broadcastEvent({
        kind: "weaponPickup", x: pickup.x, y: pickup.y, playerId: player.id,
        weaponIndex: pickup.weaponIndex, weaponName: pickup.weaponName, sound: "takegun.wav",
      });
    }
  }

  private resetMapKits(): void {
    this.mapKits.clear();
    if (this.config.kitsEnabled === false) return;
    const spawnInitial = (kind: NativeMapKitKind, count: number) => {
      for (let index = 0; index < count; index += 1) {
        const selection = selectNativeKitSpawn(this.map.spawnpoints, kind);
        if (!selection) continue;
        const position = applyNativeInitialKitScatter(selection.position);
        const kit: MapKitPickup = {
          id: this.nextPickupId++,
          kind,
          x: position.x,
          y: position.y,
          ageTicks: 0,
          respawnTicks: 0,
          spawnIndex: selection.spawnIndex,
        };
        this.mapKits.set(kit.id, kit);
      }
    };
    spawnInitial("medical", this.map.medikits);
    spawnInitial("grenade", this.map.grenades);
  }

  private respawnMapKit(kit: MapKitPickup): void {
    const selection = selectNativeKitSpawn(this.map.spawnpoints, kit.kind, {
      previousSpawnIndex: kit.spawnIndex,
    });
    if (!selection) {
      this.mapKits.delete(kit.id);
      return;
    }
    kit.x = selection.position.x;
    kit.y = selection.position.y;
    kit.ageTicks = 0;
    kit.respawnTicks = 0;
    kit.spawnIndex = selection.spawnIndex;
  }

  private stepMapKits(): void {
    if (this.config.kitsEnabled === false) return;
    for (const kit of this.mapKits.values()) {
      if (kit.respawnTicks > 0) {
        kit.respawnTicks -= 1;
        if (kit.respawnTicks === 0) {
          this.respawnMapKit(kit);
        }
        continue;
      }
      kit.ageTicks += 1;
      let collector: SimPlayer | undefined;
      let closest = Number.POSITIVE_INFINITY;
      for (const player of this.players.values()) {
        if (player.health <= 0) continue;
        const distance = Math.hypot(player.x - kit.x, player.y - 12 - kit.y);
        if (distance > player.radius + 10 || distance >= closest) continue;
        if (kit.kind === "medical") {
          const lastPickup = this.lastMedicalPickupTick.get(player.id) ?? -Infinity;
          if (
            player.health >= SOLDAT_DEFAULT_HEALTH ||
            this.tick - lastPickup < 2 * 60
          ) continue;
        } else if ((this.grenadeAmmo.get(player.id) ?? 1) >= 2) {
          continue;
        }
        closest = distance;
        collector = player;
      }
      if (!collector) continue;

      if (kit.kind === "medical") {
        collector.health = SOLDAT_DEFAULT_HEALTH;
        this.lastMedicalPickupTick.set(collector.id, this.tick);
      } else {
        this.grenadeAmmo.set(collector.id, this.canUseGrenades() ? 2 : 0);
      }
      const identity = MAP_KIT_SNAPSHOT_IDENTITY[kit.kind];
      this.broadcastEvent({
        kind: "kitPickup",
        x: kit.x,
        y: kit.y,
        playerId: collector.id,
        playerName: collector.name,
        playerTeam: collector.team,
        weaponIndex: identity.weaponIndex,
        weaponName: identity.weaponName,
        message: kit.kind === "medical" ? "Health restored" : "Grenades refilled",
        sound: kit.kind === "medical" ? "takemedikit.wav" : "pickupgun.wav",
      });
      // Keep the picked-up kit absent for the stock 20-second resistance
      // interval before selecting its next map-authored spawn.
      kit.respawnTicks = MAP_KIT_RESPAWN_TICKS;
      kit.ageTicks = 0;
    }
  }

  private stepWeaponDropsAndPickups(): void {
    this.stepPendingWeaponDrops();
    this.stepWeaponPickups();
  }

  private roundState(): RoundState {
    return {
      mode: this.mode,
      modeLabel: MODE_LABELS[this.mode],
      round: this.roundNumber,
      phase: this.intermissionTicks > 0 ? "intermission" : "playing",
      ticksRemaining: this.intermissionTicks > 0 ? this.intermissionTicks : this.roundTicksRemaining,
      scoreLimit: this.config.scoreLimit || defaultScoreLimit(this.mode),
      teamScores: [...this.teamScores],
      objectives: this.objectives.map((objective) => ({ ...objective })),
    };
  }

  private resetObjectives(): void {
    const objective = (kind: ObjectiveState["kind"], team: TeamId, spawnTeam: number): ObjectiveState => {
      const spawn = this.map.spawnpoints.find((candidate) => candidate.active && candidate.team === spawnTeam);
      const x = spawn?.x ?? (this.map.bounds.minX + this.map.bounds.maxX) / 2;
      const y = spawn?.y ?? (this.map.bounds.minY + this.map.bounds.maxY) / 2;
      return { kind, team, x, y, baseX: x, baseY: y, status: "base", returnTicks: FLAG_TIMEOUT_TICKS };
    };
    switch (this.mode) {
      case "ctf":
        this.objectives = [objective("alpha", TEAM_ALPHA, 5), objective("bravo", TEAM_BRAVO, 6)];
        break;
      case "infiltration":
        this.objectives = [objective("alpha", TEAM_ALPHA, 5), objective("bravo", TEAM_BRAVO, 6)];
        break;
      case "pointmatch":
      case "htf":
        this.objectives = [objective("yellow", TEAM_NONE, 14)];
        break;
      case "rambomatch":
        this.objectives = [objective("bow", TEAM_NONE, 15)];
        break;
      default:
        this.objectives = [];
    }
  }

  private stepRoundAndObjectives(): void {
    if (this.intermissionTicks > 0) {
      this.intermissionTicks -= 1;
      if (this.intermissionTicks === 0) void this.startNextRound();
      return;
    }
    this.roundTicksRemaining = Math.max(0, this.roundTicksRemaining - 1);
    for (const objective of this.objectives) {
      if (objective.status === "carried") {
        const carrier = objective.carrierId ? this.players.get(objective.carrierId) : undefined;
        if (!carrier || carrier.health <= 0) {
          if (objective.carrierId) this.dropObjectiveForPlayer(objective.carrierId);
        } else {
          objective.x = carrier.x;
          objective.y = carrier.y - 18;
          if (this.mode === "ctf" || this.mode === "infiltration") {
            const own = this.objectives.find((item) => item.team === carrier.team);
            if (own?.status === "base" && Math.hypot(carrier.x - own.baseX, carrier.y - own.baseY) < TOUCHDOWN_RADIUS) {
              this.captureObjective(carrier, objective);
            }
          }
        }
      } else if (objective.status === "dropped") {
        objective.returnTicks -= 1;
        if (objective.returnTicks <= 0) {
          this.returnObjective(objective);
          this.broadcastEvent({
            kind: "objectiveReturn",
            x: objective.baseX,
            y: objective.baseY,
            objectiveKind: objective.kind,
            team: objective.team,
            message: objective.kind === "bow"
              ? "Rambo Bow returned"
              : `${objective.kind === "yellow" ? "Yellow" : objective.kind === "bravo" ? "Bravo" : "Alpha"} Flag returned`,
            sound: "capture.wav",
          });
        }
      }
    }

    for (const player of this.players.values()) {
      if (player.health <= 0) continue;
      for (const objective of this.objectives) this.tryTouchObjective(player, objective);
    }

    if (this.mode === "htf" && this.tick % (5 * 60) === 0) {
      const carrier = this.objectives[0]?.carrierId;
      const team = carrier ? this.players.get(carrier)?.team : undefined;
      if (team === TEAM_ALPHA || team === TEAM_BRAVO) this.teamScores[team] += 1;
    }
    if (this.mode === "infiltration" && this.tick % (5 * 60) === 0) {
      const objective = this.objectives.find((item) => item.kind === "bravo");
      const hasAlpha = [...this.players.values()].some((player) => player.team === TEAM_ALPHA);
      const hasBravo = [...this.players.values()].some((player) => player.team === TEAM_BRAVO);
      if (objective?.status === "base" && hasAlpha && hasBravo) this.teamScores[TEAM_BRAVO] += 1;
    }

    const scoreLimit = this.config.scoreLimit || defaultScoreLimit(this.mode);
    const reachedLimit = isTeamMode(this.mode)
      ? Math.max(...this.teamScores) >= scoreLimit
      : [...this.players.values()].some((player) => player.kills >= scoreLimit);
    if (this.roundTicksRemaining === 0 || reachedLimit) {
      this.stats.finish(this.mode, this.players.values(), this.teamScores);
      this.intermissionTicks = INTERMISSION_TICKS;
    }
  }

  private tryTouchObjective(player: SimPlayer, objective: ObjectiveState): void {
    if (objective.status === "carried") return;
    if (Math.hypot(player.x - objective.x, player.y - objective.y) > OBJECTIVE_TOUCH_RADIUS) return;

    if (this.mode === "ctf") {
      if (objective.team === player.team) {
        if (objective.status === "dropped") {
          this.returnObjective(objective);
          this.broadcastEvent({
            kind: "objectiveReturn",
            x: objective.baseX,
            y: objective.baseY,
            playerId: player.id,
            playerName: player.name,
            playerTeam: player.team,
            objectiveKind: objective.kind,
            team: objective.team,
            message: `${objective.kind === "bravo" ? "Bravo" : "Alpha"} Flag returned`,
            sound: "capture.wav",
          });
        }
        return;
      }
      this.carryObjective(player, objective);
      return;
    }
    if (this.mode === "infiltration") {
      if (objective.kind === "alpha") return;
      if (player.team === TEAM_BRAVO) {
        if (objective.status === "dropped") {
          this.returnObjective(objective);
          this.broadcastEvent({
            kind: "objectiveReturn",
            x: objective.baseX,
            y: objective.baseY,
            playerId: player.id,
            playerName: player.name,
            playerTeam: player.team,
            objectiveKind: objective.kind,
            team: objective.team,
            message: `${objective.kind === "bravo" ? "Bravo" : "Alpha"} Flag returned`,
            sound: "capture.wav",
          });
        }
      } else if (player.team === TEAM_ALPHA) {
        this.carryObjective(player, objective);
      }
      return;
    }
    this.carryObjective(player, objective);
  }

  private carryObjective(player: SimPlayer, objective: ObjectiveState): void {
    if (this.objectives.some((item) => item.carrierId === player.id)) return;
    objective.status = "carried";
    objective.carrierId = player.id;
    objective.returnTicks = FLAG_TIMEOUT_TICKS;
    if (objective.kind === "bow") {
      this.ramboWeapons.set(player.id, player.weaponIndex);
      const bow = this.weapons.find((weapon) => weapon.name === "Rambo Bow");
      if (bow && this.weaponAllowed(bow.index)) player.weaponIndex = bow.index;
    }
    this.broadcast({ type: "notice", message: `${player.name} took the ${objective.kind === "yellow" ? "Yellow Flag" : objective.kind === "bow" ? "Rambo Bow" : `${objective.kind} flag`}` });
    this.broadcastEvent({
      kind: "objectivePickup",
      x: objective.x,
      y: objective.y,
      playerId: player.id,
      playerName: player.name,
      playerTeam: player.team,
      objectiveKind: objective.kind,
      team: player.team,
      message: `${player.name} got the ${objective.kind === "yellow" ? "Yellow Flag" : objective.kind === "bow" ? "Rambo Bow" : `${objective.kind === "bravo" ? "Bravo" : "Alpha"} Flag`}`,
      sound: objective.kind === "bow" ? "takebow.wav" : "capture.wav",
    });

    if (this.mode === "ctf" || this.mode === "infiltration") {
      const own = this.objectives.find((item) => item.team === player.team);
      if (own?.status === "base" && Math.hypot(player.x - own.baseX, player.y - own.baseY) <= BASE_RADIUS) {
        this.captureObjective(player, objective);
      }
    }
  }

  private captureObjective(player: SimPlayer, objective: ObjectiveState): void {
    if (this.mode === "ctf") this.teamScores[player.team ?? TEAM_NONE] += 1;
    if (this.mode === "infiltration" && player.team === TEAM_ALPHA) this.teamScores[TEAM_ALPHA] += 30;
    this.returnObjective(objective);
    this.broadcast({ type: "notice", message: `${player.name} scores for ${player.team === TEAM_ALPHA ? "Alpha" : "Bravo"}!` });
    this.broadcastEvent({
      kind: "objectiveCapture",
      x: player.x,
      y: player.y,
      playerId: player.id,
      playerName: player.name,
      playerTeam: player.team,
      objectiveKind: objective.kind,
      team: player.team,
      message: `${player.team === TEAM_ALPHA ? "Alpha" : "Bravo"} Team Scores!`,
      sound: this.mode === "infiltration" && player.team === TEAM_ALPHA
        ? "infiltmus.wav"
        : "ctf.wav",
      soundGlobal: true,
    });
  }

  private dropObjectiveForPlayer(playerId: string): void {
    const player = this.players.get(playerId);
    for (const objective of this.objectives) {
      if (objective.carrierId !== playerId) continue;
      if (objective.kind === "bow" && player) {
        player.weaponIndex = this.ramboWeapons.get(playerId) ?? DEFAULT_WEAPON_INDEX;
        this.ramboWeapons.delete(playerId);
      }
      objective.status = "dropped";
      objective.carrierId = undefined;
      objective.returnTicks = FLAG_TIMEOUT_TICKS;
      if (player) {
        objective.x = player.x;
        objective.y = player.y;
      }
    }
  }

  private returnObjective(objective: ObjectiveState): void {
    objective.status = "base";
    objective.carrierId = undefined;
    objective.returnTicks = FLAG_TIMEOUT_TICKS;
    objective.x = objective.baseX;
    objective.y = objective.baseY;
  }

  private scoreKill(killer: SimPlayer, victim: SimPlayer | undefined): void {
    // Native self-kills enter the death console but never award a frag.
    if (victim?.id === killer.id) return;
    if (victim && isTeamMode(this.mode) && victim.team === killer.team) return;
    const previousScore = killer.kills;
    switch (this.mode) {
      case "pointmatch":
        {
          const previous = this.multiKill.get(killer.id);
          const count = previous && previous.expiresAt >= this.tick ? previous.count + 1 : 1;
          this.multiKill.set(killer.id, { count, expiresAt: this.tick + 180 });
          const multiplier = count <= 1 ? 1 : count === 2 ? 2 : count === 3 ? 4 : count === 4 ? 8 : count === 5 ? 16 : 32;
          const flagMultiplier = this.objectives.some((objective) => objective.carrierId === killer.id) ? 2 : 1;
          killer.kills += multiplier * flagMultiplier;
        }
        break;
      case "teammatch":
        killer.kills += 1;
        if (killer.team) this.teamScores[killer.team] += 1;
        break;
      case "rambomatch": {
        const rambo = this.objectives[0]?.carrierId;
        if (rambo === killer.id || rambo === victim?.id) killer.kills += 1;
        else if (killer.kills > 0 && rambo) killer.kills -= 1;
        break;
      }
      default:
        killer.kills += 1;
    }
    this.stats.record(killer.id, { kills: 1, points: killer.kills - previousScore });
  }

  private async startNextRound(): Promise<void> {
    this.stats.reset();
    this.roundNumber += 1;
    const nextMode = this.config.modePolicy === "shuffle"
      ? chooseShuffled(this.config.modes, this.mode)
      : this.config.modes[0];
    const compatibleMaps = this.config.maps.filter((map) => inferredMapModes(map).includes(nextMode));
    const nextMap = this.config.mapPolicy === "rotate"
      ? chooseNext(compatibleMaps.length ? compatibleMaps : this.config.maps, this.mapName)
      : this.config.maps[0];
    this.mode = nextMode;
    this.teamScores = [0, 0, 0, 0, 0];
    this.roundTicksRemaining = this.config.timeLimitMinutes * 60 * 60;
    for (const player of this.players.values()) player.team = TEAM_NONE;
    for (const player of this.players.values()) {
      player.kills = 0;
      player.deaths = 0;
      player.team = this.assignTeam();
      player.color = colorForTeam(player.team, player.color);
      this.stats.join(player.id, this.connections.get(player.id)?.identity, player.team);
    }
    if (nextMap && nextMap !== this.mapName) await this.changeMap(nextMap);
    else {
      this.projectiles.clear();
      this.weaponPickups.clear();
      this.pendingThrowCommands.clear();
      this.pendingWeaponDrops.clear();
      this.resetObjectives();
      this.resetMapKits();
      for (const player of this.players.values()) {
        this.lastThrowId.set(player.id, player.input.throwId);
        respawnPlayer(player, this.map);
        this.resetPlayerWeapons(player);
        initializePlayerGostekSkeleton(player, this.gostekAnimations);
      }
    }
  }

  private applyPlayerInput(player: SimPlayer, input: InputState): void {
    const id = player.id;
    const resolvedInput = this.resolveActionInput(id, input);
    const previousWeapon = player.weaponIndex;
    const lastThrowId = this.lastThrowId.get(id) ?? 0;
    if (
      resolvedInput.throwId > lastThrowId &&
      !this.pendingThrowCommands.has(id)
    ) {
      // Keep the weapon and event aim that existed when this cumulative
      // command was first observed. If its release datagram was dropped,
      // a newer sample may already advertise Punch after local prediction.
      this.pendingThrowCommands.set(id, {
        throwId: resolvedInput.throwId,
        chargeTicks: resolvedInput.throwChargeTicks,
        weaponIndex: player.weaponIndex,
        aimX: resolvedInput.aimX,
        aimY: resolvedInput.aimY,
        releaseState: inputThrownKnifeReleaseState(resolvedInput),
      });
    }
    const pendingThrow = this.pendingThrowCommands.get(id);
    const requestedOwned = resolvedInput.weaponIndex === player.primaryWeaponIndex ||
      resolvedInput.weaponIndex === player.secondaryWeaponIndex;
    const retainThrowWeapon = pendingThrow?.weaponIndex === player.weaponIndex;
    const requestedWeapon =
      requestedOwned &&
      !this.pendingWeaponDrops.has(id) &&
      !retainThrowWeapon
        ? resolvedInput.weaponIndex
        : player.weaponIndex;
    const switched = switchWeapon(player, requestedWeapon, this.weapons);
    player.input = { ...resolvedInput, weaponIndex: requestedWeapon };
    if (switched) {
      const weapon = weaponByIndex(this.weapons, player.weaponIndex);
      this.broadcastEvent({
        kind: "weaponSwitch",
        x: player.x,
        y: player.y,
        playerId: player.id,
        weaponIndex: player.weaponIndex,
        weaponName: weapon.name,
        sound: weaponSwitchSound(previousWeapon, player.weaponIndex),
      });
    }
    const inputWeapon = weaponByIndex(this.weapons, player.weaponIndex);
    if (
      player.input.throwWeapon &&
      inputWeapon.name === "Combat Knife" &&
      player.bodyAnimation !== "throwWeapon" &&
      canBeginWeaponThrow(player, inputWeapon.name)
    ) {
      player.bodyAnimation = "throwWeapon";
      player.bodyFrame = 1;
      player.bodyFrameTick = 0;
      player.bodyAnimationSpeed = 2;
    }
  }

  private pumpClock(now: number): void {
    if (this.humanPlayerCount === 0) {
      this.lastClockAt = now;
      this.clockAccumulator = 0;
      return;
    }
    const elapsed = Math.min(
      MAX_CLOCK_CATCHUP_SECONDS,
      Math.max(0, (now - this.lastClockAt) / 1000),
    );
    this.lastClockAt = now;
    this.clockAccumulator += elapsed;
    while (this.clockAccumulator >= TICK_SECONDS) {
      this.step(TICK_SECONDS);
      this.clockAccumulator -= TICK_SECONDS;
    }
  }

  private step(dt: number): void {
    this.tick += 1;
    for (const [id, queue] of this.inputQueues) {
      const player = this.players.get(id);
      const sample = queue.shift();
      if (player && sample) this.applyPlayerInput(player, sample);
    }
    for (const [id, brain] of this.bots) {
      const player = this.players.get(id);
      if (!player) continue;
      const previousInput = player.input;
      player.input = this.resolveActionInput(
        id,
        controlBot(player, brain, {
          mode: this.mode,
          map: this.map,
          weapons: this.weapons,
          players: this.players.values(),
          objectives: this.objectives,
          pickups: this.weaponPickups.values(),
        }),
      );
      this.lastInputTick.set(id, this.tick);
      if (
        player.input.throwWeapon &&
        !previousInput.throwWeapon &&
        weaponByIndex(this.weapons, player.weaponIndex).name === "Combat Knife"
      ) {
        player.bodyAnimation = "throwWeapon";
        player.bodyFrame = 1;
        player.bodyFrameTick = 0;
        player.bodyAnimationSpeed = 2;
      }
      const lastThrowId = this.lastThrowId.get(id) ?? 0;
      if (player.input.throwId > lastThrowId && !this.pendingThrowCommands.has(id)) {
        this.pendingThrowCommands.set(id, {
          throwId: player.input.throwId,
          chargeTicks: player.input.throwChargeTicks,
          weaponIndex: player.weaponIndex,
          aimX: player.input.aimX,
          aimY: player.input.aimY,
          releaseState: inputThrownKnifeReleaseState(player.input),
        });
      }
    }
    for (const player of this.players.values()) {
      if (!this.canUseGrenades()) { player.input.grenade = false; this.grenadeAmmo.set(player.id, 0); }
      if (!this.weaponAllowed(player.weaponIndex)) player.input.fire = false;
      if (player.health <= 0) {
        // Cancel any shot identities that arrived too late to be legal before
        // death; they must not leak into the next life.
        this.lastFiredClientId.set(player.id, player.input.fireId);
        this.lastThrowId.set(player.id, player.input.throwId);
        this.pendingThrowCommands.delete(player.id);
        if (advanceRespawnCounter(player, this.map)) {
          this.resetPlayerWeapons(player);
          initializePlayerGostekSkeleton(player, this.gostekAnimations);
          this.broadcastEvent({
            kind: "spawn",
            x: player.x,
            y: player.y,
            playerId: player.id,
            sound: "spawn.wav",
          });
        }
        player.wasFiring = false;
        continue;
      }
      const controlsEnabled =
        this.tick - (this.lastInputTick.get(player.id) ?? this.tick) <
        CLIENT_STOP_MOVE_TICKS;
      const stepWeapon = weaponByIndex(this.weapons, player.weaponIndex);
      const wasGroundedBeforeStep = player.onGround;
      const wasJumpingBeforeStep =
        player.legsAnimation === "jump" || player.legsAnimation === "jumpSide";
      const hadGroundRollInput =
        player.input.down && (player.input.left || player.input.right);
      const wasRollingBeforeStep =
        player.bodyAnimation === "roll" ||
        player.bodyAnimation === "rollBack" ||
        player.legsAnimation === "roll" ||
        player.legsAnimation === "rollBack";
      const pullsGrenadePin =
        player.bodyAnimation === "throw" &&
        player.bodyFrame === 15 &&
        (this.grenadeAmmo.get(player.id) ?? 1) > 0;
      const grenadePinX = player.retainedPoint15X ?? player.x;
      const grenadePinY = (player.retainedPoint15Y ?? player.y) - 2;
      if (
        player.bodyAnimation === "throwWeapon" &&
        player.bodyFrame === 2 &&
        player.bodyFrameTick === 0
      ) {
        const throwingWeapon = weaponByIndex(this.weapons, player.weaponIndex);
        this.broadcastEvent({
          kind: "weaponThrow",
          x: player.x,
          y: player.y,
          playerId: player.id,
          weaponIndex: throwingWeapon.index,
          weaponName: throwingWeapon.name,
          sound: "throwgun.wav",
        });
      }
      const respawned = stepPlayer(player, this.map, dt, {
        controlsEnabled,
        gostekAnimations: this.gostekAnimations,
        usesPunchAnimation: usesPunchAttack(stepWeapon),
      });
      if (pullsGrenadePin && player.health > 0) {
        const grenadeWeapon = this.weapons.find((weapon) => weapon.name === "Grenade");
        this.broadcastEvent({
          kind: "grenadePin",
          x: grenadePinX,
          y: grenadePinY,
          playerId: player.id,
          playerName: player.name,
          playerTeam: player.team,
          weaponIndex: grenadeWeapon?.index,
          weaponName: grenadeWeapon?.name,
          bulletStyle: grenadeWeapon?.bulletStyle,
          sound: "grenade-pullout.wav",
        });
      }
      const regeneratedOnPolygon =
        player.lastRegenerationTick === player.simulationTick;
      if (regeneratedOnPolygon) {
        this.broadcastEvent({
          kind: "regenerate",
          x: player.x,
          y: player.y,
          playerId: player.id,
          playerName: player.name,
          sound: "regenerate.wav",
        });
      }
      if (
        this.tick % 3 === 0 &&
        player.health > 0 &&
        player.health < SOLDAT_DEFAULT_HEALTH &&
        (stepWeapon.name === "Rambo Bow" || stepWeapon.name === "Flamed Arrows")
      ) {
        player.health = Math.min(SOLDAT_DEFAULT_HEALTH, player.health + 1);
      }
      if (
        wasGroundedBeforeStep &&
        !wasJumpingBeforeStep &&
        (player.legsAnimation === "jump" || player.legsAnimation === "jumpSide")
      ) {
        this.broadcastEvent({
          kind: "jump",
          x: player.x,
          y: player.y,
          playerId: player.id,
          sound: "jump.wav",
        });
      }
      if (
        wasGroundedBeforeStep &&
        hadGroundRollInput &&
        !wasRollingBeforeStep &&
        (player.bodyAnimation === "roll" || player.bodyAnimation === "rollBack")
      ) {
        this.broadcastEvent({
          kind: "roll",
          x: player.x,
          y: player.y,
          playerId: player.id,
          sound: "roll.wav",
        });
      }
      if (respawned) {
        this.broadcastEvent({
          kind: "spawn",
          x: player.x,
          y: player.y,
          playerId: player.id,
          sound: "spawn.wav",
        });
      }
      if (player.health <= 0) {
        // Native deadly/bloody-deadly map polygons are self-kills: they enter
        // the ordinary death countdown, drop carried state, and award nobody.
        this.lastFiredClientId.set(player.id, player.input.fireId);
        this.lastThrowId.set(player.id, player.input.throwId);
        this.pendingThrowCommands.delete(player.id);
        this.dropHeldWeapon(player);
        this.dropObjectiveForPlayer(player.id);
        this.broadcastEvent({
          kind: "death",
          x: player.x,
          y: player.y,
          playerId: player.id,
          targetId: player.id,
          playerName: player.name,
          targetName: player.name,
          playerTeam: player.team,
          targetTeam: player.team,
          playerScore: player.kills,
          impactVX: player.vx,
          impactVY: player.vy,
          sound: "death.wav",
        });
        player.wasFiring = false;
        continue;
      }
      if (
        controlsEnabled &&
        player.grenadeThrowTick === player.simulationTick &&
        (this.grenadeAmmo.get(player.id) ?? 1) > 0
      ) {
        const grenadeWeapon = this.weapons.find((weapon) => weapon.name === "Grenade");
        if (grenadeWeapon) {
          const grenade = spawnFragGrenade(
            this.nextProjectileId,
            player,
            grenadeWeapon,
            this.map,
          );
          if (grenade) {
            this.nextProjectileId += 1;
            this.projectiles.set(grenade.id, grenade);
            this.grenadeAmmo.set(
              player.id,
              Math.max(0, (this.grenadeAmmo.get(player.id) ?? 1) - 1),
            );
            completeGrenadeThrow(player);
            this.broadcastEvent({
              kind: "grenadeThrow",
              x: grenade.x,
              y: grenade.y,
              playerId: player.id,
              playerName: player.name,
              playerTeam: player.team,
              weaponIndex: grenadeWeapon.index,
              weaponName: grenadeWeapon.name,
              bulletStyle: grenadeWeapon.bulletStyle,
              sound: "grenade-throw.wav",
            });
          }
        }
      }
      const pendingThrow = this.pendingThrowCommands.get(player.id);
      if (pendingThrow) {
        this.pendingThrowCommands.delete(player.id);
        this.lastThrowId.set(player.id, pendingThrow.throwId);
        if (player.weaponIndex === pendingThrow.weaponIndex) {
          this.beginWeaponThrow(
            player,
            pendingThrow.throwId,
            pendingThrow.chargeTicks,
            pendingThrow.aimX,
            pendingThrow.aimY,
            pendingThrow.releaseState,
          );
        }
      }
      const equippedWeapon = weaponByIndex(this.weapons, player.weaponIndex);
      if (
        controlsEnabled &&
        player.input.reload &&
        beginManualReload(player, equippedWeapon)
      ) {
        this.broadcastEvent({
          kind: "reload",
          x: player.x,
          y: player.y,
          playerId: player.id,
          weaponIndex: equippedWeapon.index,
          weaponName: equippedWeapon.name,
          sound: reloadSoundForWeapon(equippedWeapon),
        });
      }
      const requestedFireId = player.input.fireId;
      const lastFiredClientId = this.lastFiredClientId.get(player.id) ?? 0;
      const authoritativeFireId = nextAuthoritativeFireId(
        requestedFireId,
        lastFiredClientId,
      );
      const meleeStrike =
        usesPunchAttack(equippedWeapon) &&
        player.meleeStrikeTick === player.simulationTick;
      if (
        controlsEnabled &&
        this.weaponAllowed(equippedWeapon.index) &&
        (meleeStrike ||
          (authoritativeFireId !== undefined && player.fireCooldown <= 0))
      ) {
        // Cumulative IDs survive dropped/superseded datagrams. Consume them in
        // order so a jump from N to N+2 still acknowledges both predicted
        // shots instead of leaving N+1 as a client-only phantom.
        const weapon = equippedWeapon;
        const hadReloadTimer = player.reloadTimer > 0;
        const fireId = meleeStrike
          ? authoritativeFireId ?? lastFiredClientId + 1
          : authoritativeFireId;
        if (fireId === undefined) {
          continue;
        }
        const projectiles = meleeStrike
          ? spawnMeleeProjectile(this.nextProjectileId, player, weapon, fireId)
          : spawnProjectile(
            this.nextProjectileId,
            player,
            weapon,
            this.gostekAnimations,
            this.map,
            fireId,
          );
        // Consume the command even when ammo/reload validation rejects it, so
        // an invalid client shot cannot remain queued forever.
        this.lastFiredClientId.set(player.id, fireId);
        this.nextProjectileId += projectiles.length;
        for (const projectile of projectiles) {
          this.projectiles.set(projectile.id, projectile);
        }
        if (projectiles.length > 0) {
          const origin = projectiles[0];
          this.broadcastEvent({
            kind: "fire",
            x: origin.x,
            y: origin.y,
            playerId: player.id,
            weaponIndex: player.weaponIndex,
            weaponName: weapon.name,
            bulletStyle: weapon.bulletStyle,
            fireId,
            weaponPoint15X: player.retainedPoint15X,
            weaponPoint15Y: player.retainedPoint15Y,
            weaponPoint16X: player.retainedPoint16X,
            weaponPoint16Y: player.retainedPoint16Y,
            direction: player.direction,
            ...(weapon.name === "Punch"
              ? {}
              : { sound: fireSoundForWeapon(weapon) }),
          });
          if (!meleeStrike && player.reloadTimer > 0) {
            this.broadcastEvent({
              kind: "reload",
              x: player.x,
              y: player.y,
              playerId: player.id,
              weaponIndex: player.weaponIndex,
              weaponName: weapon.name,
              sound: reloadSoundForWeapon(weapon),
            });
          }
        } else if (!meleeStrike && !hadReloadTimer && player.reloadTimer > 0) {
          this.broadcastEvent({
            kind: "reload",
            x: player.x,
            y: player.y,
            playerId: player.id,
            weaponIndex: player.weaponIndex,
            weaponName: weapon.name,
            sound: reloadSoundForWeapon(weapon),
          });
        }
      }
      player.wasFiring = controlsEnabled && player.input.fire;
    }

    this.stepPendingWeaponDrops();
    this.stepRoundAndObjectives();

    for (const projectile of [...this.projectiles.values()]) {
      const owner = this.players.get(projectile.ownerId);
      const canDamage = (target: SimPlayer) =>
        !owner || !isTeamMode(this.mode) || owner.team !== target.team;
      const knifeOutcome = projectile.bulletStyle === 13
        ? stepThrownKnifeTick(
          projectile,
          this.map,
          this.players.values(),
          this.gostekAnimations,
          {
            ownerTeam: owner?.team,
            canDamage,
            weaponPush: weaponByIndex(this.weapons, projectile.weaponIndex).push,
          },
        )
        : undefined;
      const alive = knifeOutcome?.alive ?? stepProjectile(projectile, this.map, dt);
      const hit = knifeOutcome?.hit ?? (projectile.bulletStyle === 13
        ? undefined
        : damagePlayersFromProjectile(
          projectile,
          this.players.values(),
          this.map,
          canDamage,
        ));
      if (!alive || hit) {
        if (projectile.bulletStyle === 13) {
          // Native owners keep their locally-created bullet instead of
          // rendering server echoes. A reliable identity event covers the
          // case where a close sprite hit occurs before the first snapshot.
          this.broadcastEvent({
            kind: "projectileTerminate",
            x: hit?.x ?? knifeOutcome?.pickupPosition?.x ?? projectile.x,
            y: hit?.y ?? knifeOutcome?.pickupPosition?.y ?? projectile.y,
            playerId: projectile.ownerId,
            fireId: projectile.fireId,
            bulletStyle: projectile.bulletStyle,
          });
        }
        if (knifeOutcome?.pickupPosition) {
          this.createWeaponPickup(
            this.weaponIndex("Combat Knife", projectile.weaponIndex),
            knifeOutcome.pickupPosition.x,
            knifeOutcome.pickupPosition.y,
            0,
            0,
            1,
            owner,
          );
        }
        const explosionPosition = projectile.explosionKind
          ? projectileExplosionPosition(projectile)
          : undefined;
        const splashHits = projectile.explosionKind
          ? damagePlayersFromExplosion(
            projectile,
            this.players.values(),
            canDamage,
          )
          : [];
        const combatHits = [
          ...(hit?.damaged ? [hit] : []),
          ...splashHits.filter((splashHit) => splashHit.damaged),
        ];
        for (const combatHit of combatHits) {
          const victim = this.players.get(combatHit.playerId);
          const directKnifeHit = combatHit === hit && knifeOutcome !== undefined;
          const impactVX = directKnifeHit
            ? knifeOutcome.impactVelocityTick.x * 60
            : projectile.vx;
          const impactVY = directKnifeHit
            ? knifeOutcome.impactVelocityTick.y * 60
            : projectile.vy;
          if (combatHit.killed && victim) {
            this.dropHeldWeapon(victim, impactVX / 12, impactVY / 12);
            this.dropObjectiveForPlayer(combatHit.playerId);
          }
          if (owner && combatHit.killed) {
            this.scoreKill(owner, victim);
          }
          this.broadcastEvent({
            kind: combatHit.killed ? "death" : "hit",
            x: combatHit.x,
            y: combatHit.y,
            playerId: projectile.ownerId,
            targetId: combatHit.playerId,
            playerName: owner?.name,
            targetName: victim?.name,
            playerTeam: owner?.team,
            targetTeam: victim?.team,
            playerScore: owner?.kills,
            weaponIndex: projectile.weaponIndex,
            weaponName: projectile.weaponName,
            bulletStyle: projectile.bulletStyle,
            impactVX,
            impactVY,
            sound: combatHit.killed ? "death.wav" : "hit-arg.wav",
          });
        }
        if (projectile.explosionKind) {
          this.broadcastEvent({
            kind: "explosion",
            x: explosionPosition!.x,
            y: explosionPosition!.y,
            playerId: projectile.ownerId,
            weaponIndex: projectile.weaponIndex,
            weaponName: projectile.weaponName,
            bulletStyle: projectile.bulletStyle,
            sound: projectile.explosionKind === "frag" || projectile.explosionKind === "cluster"
              ? "grenade-explosion.wav"
              : "m79-explosion.wav",
          });
        }
        this.projectiles.delete(projectile.id);
      }
    }

    // Native server order is Sprites, Bullets, then Things. A knife Thing
    // created by this tick's projectile impact therefore receives its first
    // map/Verlet update immediately after the bullet terminates.
    this.stepWeaponPickups();
    this.stepMapKits();

    this.snapshotAccumulator += dt;
    if (this.snapshotAccumulator >= 1 / 20) {
      this.snapshotAccumulator = 0;
      this.broadcast(this.snapshot());
    }
  }

  private snapshot(): ServerMessage {
    return {
      type: "snapshot",
      tick: this.tick,
      serverTime: Date.now(),
      players: [...this.players.values()].map(snapshotPlayer),
      projectiles: [...this.projectiles.values()].map(snapshotProjectile),
      pickups: [
        ...[...this.weaponPickups.values()].map(snapshotWeaponPickup),
        ...[...this.mapKits.values()]
          .filter((kit) => kit.respawnTicks === 0)
          .map(snapshotMapKitPickup),
      ],
      round: this.roundState(),
    };
  }

  private send(id: string, message: ServerMessage): void {
    const connection = this.connections.get(id);
    if (!connection) {
      return;
    }
    try {
      sendToConnection(connection, JSON.stringify(message), deliveryForServerMessage(message));
    } catch {
      this.removeConnection(id);
    }
  }

  private broadcast(message: ServerMessage): void {
    const payload = JSON.stringify(message);
    const delivery = deliveryForServerMessage(message);
    for (const connection of this.connections.values()) {
      if (!this.helloReceived.has(connection.id)) {
        continue;
      }
      try {
        sendToConnection(connection, payload, delivery);
      } catch {
        this.removeConnection(connection.id);
      }
    }
  }

  private broadcastEvent(event: Omit<ServerGameEvent, "id">): void {
    if (event.kind === "death" && event.targetId) this.stats.record(event.targetId, { deaths: 1 });
    if (event.kind === "objectiveCapture" && event.playerId) this.stats.record(event.playerId, { flags: 1 });
    this.broadcast({
      type: "event",
      event: {
        id: this.nextEventId++,
        ...event,
      },
    });
  }

  private resolveActionInput(id: string, input: InputState): InputState {
    let history = this.conflictingActionHistory.get(id);
    if (!history) {
      history = {
        wasThrowingGrenade: false,
        wasThrowingWeapon: false,
        wasReloadingWeapon: false,
      };
      this.conflictingActionHistory.set(id, history);
    }
    return resolveConflictingActionInput(history, input);
  }
}

function sendToConnection(
  connection: RoomConnection,
  payload: string,
  delivery: "reliable" | "unreliable",
): void {
  if (delivery === "unreliable") {
    connection.sendUnreliable(payload);
  } else {
    connection.sendReliable(payload);
  }
}

function inputThrownKnifeReleaseState(
  input: InputState,
): ThrownKnifeLaunchState | undefined {
  if (
    typeof input.throwLaunchX !== "number" ||
    typeof input.throwLaunchY !== "number" ||
    typeof input.throwVelocityX !== "number" ||
    typeof input.throwVelocityY !== "number" ||
    !Number.isFinite(input.throwLaunchX) ||
    !Number.isFinite(input.throwLaunchY) ||
    !Number.isFinite(input.throwVelocityX) ||
    !Number.isFinite(input.throwVelocityY)
  ) {
    return undefined;
  }
  return {
    x: Math.fround(input.throwLaunchX),
    y: Math.fround(input.throwLaunchY),
    velocityX: Math.fround(input.throwVelocityX),
    velocityY: Math.fround(input.throwVelocityY),
  };
}

function snapshotPlayer(player: SimPlayer): SnapshotPlayer {
  const weapon = weaponByIndex(roomWeapons, player.weaponIndex);
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    team: player.team ?? TEAM_NONE,
    x: player.x,
    y: player.y,
    vx: player.vx,
    vy: player.vy,
    aimX: player.input.aimX,
    aimY: player.input.aimY,
    health: Math.max(0, Math.round(player.health)),
    respawnCounter: player.respawnCounter ?? 0,
    jetFuel: player.jetFuel,
    onGround: player.onGround,
    groundNormalX: player.groundNormalX,
    groundNormalY: player.groundNormalY,
    groundPolyType: player.groundPolyType,
    jetting: player.input.jet && player.jetFuel > 0,
    inputSeq: player.input.seq,
    forceX: player.forceX ?? 0,
    forceY: player.forceY ?? 0,
    simulationAccumulator: player.simulationAccumulator ?? 0,
    simulationTick: player.simulationTick ?? 0,
    direction: player.direction ?? 1,
    wasJumping: player.wasJumping,
    wasRunningLeft: player.wasRunningLeft,
    proneDirection: player.proneDirection,
    grenadeCanThrow: player.grenadeCanThrow ?? true,
    weaponIndex: player.weaponIndex,
    primaryWeaponIndex: player.primaryWeaponIndex ?? player.weaponIndex,
    secondaryWeaponIndex: player.secondaryWeaponIndex ?? player.weaponIndex,
    weaponName: weapon.name,
    ammoInClip: ammoInClip(player, weapon),
    reloading: player.reloadTimer > 0,
    reloadProgress: round(reloadProgressForPlayer(player)),
    kills: player.kills,
    deaths: player.deaths,
    legsAnimation: player.legsAnimation,
    legsFrame: player.legsFrame,
    legsFrameTick: player.legsFrameTick,
    bodyAnimation: player.bodyAnimation,
    bodyFrame: player.bodyFrame,
    bodyFrameTick: player.bodyFrameTick,
    poseLegsFrame: player.poseLegsFrame,
    poseBodyFrame: player.poseBodyFrame,
    poseOffsetX: player.poseOffsetX,
    poseOffsetY: player.poseOffsetY,
    retainedPoint15X: player.retainedPoint15X ?? player.x,
    retainedPoint15Y: player.retainedPoint15Y ?? player.y,
    retainedPoint16X: player.retainedPoint16X ?? player.x,
    retainedPoint16Y: player.retainedPoint16Y ?? player.y,
  };
}

function snapshotWeaponPickup(pickup: SimWeaponPickup): SnapshotWeaponPickup {
  return {
    id: pickup.id,
    weaponIndex: pickup.weaponIndex,
    weaponName: pickup.weaponName,
    ammo: pickup.ammo,
    // Knife Thing endpoints are native Single state. Decimal rounding makes
    // its constrained angle visibly orbit and snap at 20 Hz.
    x: pickup.x,
    y: pickup.y,
    vx: pickup.vx,
    vy: pickup.vy,
    ageTicks: pickup.ageTicks,
    ...(
      pickup.oldX !== undefined && pickup.oldY !== undefined &&
      pickup.point2X !== undefined && pickup.point2Y !== undefined &&
      pickup.point2OldX !== undefined && pickup.point2OldY !== undefined
      ? {
        oldX: pickup.oldX,
        oldY: pickup.oldY,
        point2X: pickup.point2X,
        point2Y: pickup.point2Y,
        point2OldX: pickup.point2OldX,
        point2OldY: pickup.point2OldY,
        staticType: pickup.staticType === true,
        ownerTeam: pickup.ownerTeam ?? TEAM_NONE,
        flipped: pickup.flipped === true,
      }
      : {}),
  };
}

function snapshotMapKitPickup(kit: MapKitPickup): SnapshotWeaponPickup {
  const identity = MAP_KIT_SNAPSHOT_IDENTITY[kit.kind];
  return {
    id: kit.id,
    weaponIndex: identity.weaponIndex,
    weaponName: identity.weaponName,
    ammo: 0,
    x: kit.x,
    y: kit.y,
    vx: 0,
    vy: 0,
    ageTicks: kit.ageTicks,
  };
}

function snapshotProjectile(projectile: SimProjectile): SnapshotProjectile {
  return {
    id: projectile.id,
    ownerId: projectile.ownerId,
    fireId: projectile.fireId,
    pelletIndex: projectile.pelletIndex,
    // Projectile state remains native-float precise. Decimal rounding made the
    // 20 Hz snapshot path subtly alter knife direction, lead, and spin phase.
    x: projectile.x,
    y: projectile.y,
    previousX: projectile.previousX,
    previousY: projectile.previousY,
    timeoutTicks: projectile.timeoutTicks ??
      Math.max(0, Math.round(projectile.ttl * 60)),
    ...(projectile.bulletStyle === 13
      ? { vx: projectile.vx, vy: projectile.vy }
      : {}),
    radius: projectile.radius,
    weaponIndex: projectile.weaponIndex,
    weaponName: projectile.weaponName,
    bulletStyle: projectile.bulletStyle,
    color: projectile.color,
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

let roomWeapons: WeaponDefinition[] = [];

async function loadWeapons(): Promise<WeaponDefinition[]> {
  const text = await Bun.file(`${BASE_ROOT}/shared/weapons.ini`).text();
  roomWeapons = parseWeaponsIni(text);
  return roomWeapons;
}

function weaponSwitchSound(previous: number, next: number): string {
  return previous === next ? "menuclick.wav" : "changeweapon.wav";
}

function colorForTeam(team: TeamId, fallback: string): string {
  return team === 1 ? "#d9534f" : team === 2 ? "#3aa2ff" : team === 3 ? "#f5b942" : team === 4 ? "#7ac943" : fallback;
}
