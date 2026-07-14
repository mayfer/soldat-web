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
import { nextAuthoritativeFireId } from "../shared/projectileReconciliation";
import type { GostekAnimationLibrary } from "../shared/gostek";
import {
  ammoInClip,
  advanceRespawnCounter,
  createPlayer,
  damagePlayersFromProjectile,
  initializePlayerGostekSkeleton,
  respawnPlayer,
  spawnThrownKnife,
  reloadProgressForPlayer,
  spawnProjectile,
  stepPlayer,
  stepProjectile,
  stepWeaponPickup,
  thrownWeaponPickupVelocity,
  switchWeapon,
  type SimPlayer,
  type SimProjectile,
  type SimWeaponPickup,
} from "../shared/sim";
import {
  DEFAULT_WEAPON_INDEX,
  fireSoundForWeapon,
  parseWeaponsIni,
  reloadSoundForWeapon,
  weaponByIndex,
  type WeaponDefinition,
} from "../shared/weapons";
import { BASE_ROOT, DEFAULT_MAP, loadMap, normalizeMapName } from "./maps";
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

export type RoomConnection = {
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

export type GameRoomOptions = {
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
  private readonly helloReceived = new Set<string>();
  private readonly lastInputTick = new Map<string, number>();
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
    this.dropObjectiveForPlayer(id);
    this.connections.delete(id);
    this.players.delete(id);
    this.helloReceived.delete(id);
    this.lastInputTick.delete(id);
    this.lastFiredClientId.delete(id);
    this.lastThrowId.delete(id);
    this.pendingThrowCommands.delete(id);
    this.pendingWeaponDrops.delete(id);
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
    player.simulationTick = this.tick;
    initializePlayerGostekSkeleton(player, this.gostekAnimations);
    this.players.set(id, player);
    this.bots.set(id, createBotBrain(profile, ordinal * 0x9e3779b1));
    this.lastInputTick.set(id, this.tick);
    this.lastFiredClientId.set(id, 0);
    this.lastThrowId.set(id, 0);
  }

  private removeBot(id: string): void {
    this.dropObjectiveForPlayer(id);
    this.players.delete(id);
    this.bots.delete(id);
    this.lastInputTick.delete(id);
    this.lastFiredClientId.delete(id);
    this.lastThrowId.delete(id);
    this.pendingThrowCommands.delete(id);
    this.pendingWeaponDrops.delete(id);
  }

  private restoreConfiguredBots(): void {
    const desired = Math.min(this.config.botCount, Math.max(0, this.config.maxPlayers - this.humanPlayerCount));
    while (this.bots.size < desired) this.addBot();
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
          // Air-jet recharge is phased by the global MainTickCounter.
          player.simulationTick = this.tick;
          initializePlayerGostekSkeleton(player, this.gostekAnimations);
          this.players.set(id, player);
          this.lastInputTick.set(id, this.tick);
          this.lastFiredClientId.set(id, 0);
          this.lastThrowId.set(id, 0);
        }
        this.helloReceived.add(id);
        if (typeof message.name === "string" && message.name.trim()) {
          player.name = message.name.trim().slice(0, 22);
        }
        const requestedMap = message.map === undefined ? this.mapName : await normalizeMapName(message.map);
        if (message.map !== undefined && requestedMap !== this.mapName) {
          this.send(id, { type: "notice", message: "This room's map is controlled by its round policy" });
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
        if (!player) {
          return;
        }
        if (!this.helloReceived.has(id) || message.input.seq <= player.input.seq) {
          return;
        }
        const previousInput = player.input;
        const previousWeapon = player.weaponIndex;
        const lastThrowId = this.lastThrowId.get(id) ?? 0;
        if (
          message.input.throwId > lastThrowId &&
          !this.pendingThrowCommands.has(id)
        ) {
          // Keep the weapon and event aim that existed when this cumulative
          // command was first observed. If its release datagram was dropped,
          // a newer sample may already advertise Punch after local prediction.
          this.pendingThrowCommands.set(id, {
            throwId: message.input.throwId,
            chargeTicks: message.input.throwChargeTicks,
            weaponIndex: player.weaponIndex,
            aimX: message.input.aimX,
            aimY: message.input.aimY,
          });
        }
        const pendingThrow = this.pendingThrowCommands.get(id);
        const requestedOwned = message.input.weaponIndex === player.primaryWeaponIndex ||
          message.input.weaponIndex === player.secondaryWeaponIndex;
        const retainThrowWeapon = pendingThrow?.weaponIndex === player.weaponIndex;
        const requestedWeapon =
          requestedOwned &&
          !this.pendingWeaponDrops.has(id) &&
          !retainThrowWeapon
            ? message.input.weaponIndex
            : player.weaponIndex;
        const switched = switchWeapon(player, requestedWeapon, this.weapons);
        player.input = { ...message.input, weaponIndex: requestedWeapon };
        this.lastInputTick.set(id, this.tick);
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
        if (player.input.throwWeapon && !previousInput.throwWeapon && weaponByIndex(this.weapons, player.weaponIndex).name === "Combat Knife") {
          player.bodyAnimation = "throwWeapon";
          player.bodyFrame = 1;
          player.bodyFrameTick = 0;
          player.bodyAnimationSpeed = 2;
        }
        break;
      }
      case "respawn": {
        // Native servers own the RespawnCounter. A client packet must not
        // bypass the six-second death phase or act as a suicide command.
        break;
      }
      case "team": {
        const player = this.players.get(id);
        if (!player || !isTeamMode(this.mode)) break;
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

  private resetPlayerWeapons(player: SimPlayer): void {
    const knife = this.weaponIndex("Combat Knife", DEFAULT_WEAPON_INDEX);
    const punch = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
    const profile = this.bots.get(player.id)?.profile;
    const primary = this.mode === "knifeDeathmatch"
      ? knife
      : profile ? this.weaponIndex(profile.favoriteWeapon, DEFAULT_WEAPON_INDEX) : DEFAULT_WEAPON_INDEX;
    player.primaryWeaponIndex = primary;
    player.secondaryWeaponIndex = this.mode === "knifeDeathmatch" ? punch : knife;
    player.weaponIndex = primary;
    player.ammoByWeapon[primary] = weaponByIndex(this.weapons, primary).ammo;
    player.ammoByWeapon[knife] = weaponByIndex(this.weapons, knife).ammo;
    player.ammoByWeapon[punch] = weaponByIndex(this.weapons, punch).ammo;
  }

  private beginWeaponThrow(
    player: SimPlayer,
    throwId: number,
    chargeTicks: number,
    aimX = player.input.aimX,
    aimY = player.input.aimY,
  ): void {
    if (player.health <= 0 || this.pendingWeaponDrops.has(player.id)) return;
    const weapon = weaponByIndex(this.weapons, player.weaponIndex);
    if (weapon.name === "Punch" || weapon.name === "Rambo Bow" || weapon.name === "Flamed Arrows") return;
    player.bodyAnimation = "throwWeapon";
    player.bodyFrame = 1;
    player.bodyFrameTick = 0;
    player.bodyAnimationSpeed = weapon.name === "Combat Knife" ? 2 : 1;
    if (weapon.name === "Combat Knife") {
      const projectile = spawnThrownKnife(
        this.nextProjectileId++,
        { ...player, input: { ...player.input, aimX, aimY } },
        weapon,
        throwId,
        chargeTicks,
      );
      this.projectiles.set(projectile.id, projectile);
      this.replaceCurrentWeapon(player, this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX));
      player.bodyAnimation = "stand";
      player.bodyFrame = 1;
      player.bodyFrameTick = 0;
      player.bodyAnimationSpeed = undefined;
      this.broadcastEvent({
        kind: "weaponDrop", x: projectile.x, y: projectile.y, playerId: player.id,
        weaponIndex: weapon.index, weaponName: weapon.name, bulletStyle: 13, sound: "throwgun.wav",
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
  }

  private createWeaponPickup(
    weaponIndex: number,
    x: number,
    y: number,
    vx = 0,
    vy = 0,
    ammo = weaponByIndex(this.weapons, weaponIndex).ammo,
  ): void {
    const weapon = weaponByIndex(this.weapons, weaponIndex);
    if (weapon.name === "Punch" || weapon.name === "Rambo Bow" || weapon.name === "Flamed Arrows") return;
    const pickup: SimWeaponPickup = {
      id: this.nextPickupId++, weaponIndex, weaponName: weapon.name, ammo,
      x, y, vx, vy, ageTicks: 0, ttlTicks: 20 * 60,
    };
    this.weaponPickups.set(pickup.id, pickup);
  }

  private dropHeldWeapon(player: SimPlayer, vx = player.vx, vy = player.vy): void {
    const weapon = weaponByIndex(this.weapons, player.weaponIndex);
    if (weapon.name === "Punch") return;
    const x = player.retainedPoint16X ?? player.x;
    const y = player.retainedPoint16Y ?? player.y - 10;
    const ammo = player.ammoByWeapon[weapon.index] ?? weapon.ammo;
    this.createWeaponPickup(weapon.index, x, y, vx, vy, ammo);
    this.replaceCurrentWeapon(player, this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX));
    this.broadcastEvent({
      kind: "weaponDrop", x, y, playerId: player.id, weaponIndex: weapon.index,
      weaponName: weapon.name, sound: "throwgun.wav",
    });
  }

  private stepWeaponDropsAndPickups(): void {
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
        player.bodyAnimationSpeed = undefined;
      } else {
        player.bodyAnimation = "throwWeapon";
        player.bodyFrame = 20 - pending.ticks;
        player.bodyFrameTick = 0;
        player.bodyAnimationSpeed = 1;
      }
    }
    const punch = this.weaponIndex("Punch", DEFAULT_WEAPON_INDEX);
    for (const pickup of [...this.weaponPickups.values()]) {
      if (!stepWeaponPickup(pickup, this.map)) {
        this.weaponPickups.delete(pickup.id);
        continue;
      }
      if (pickup.ageTicks <= 30) continue;
      const player = [...this.players.values()].find((candidate) =>
        candidate.health > 0 && candidate.weaponIndex === punch &&
        Math.hypot(candidate.x - pickup.x, candidate.y - pickup.y) <= candidate.radius + 15,
      );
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
        if (objective.returnTicks <= 0) this.returnObjective(objective);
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
    if (this.roundTicksRemaining === 0 || reachedLimit) this.intermissionTicks = INTERMISSION_TICKS;
  }

  private tryTouchObjective(player: SimPlayer, objective: ObjectiveState): void {
    if (objective.status === "carried") return;
    if (Math.hypot(player.x - objective.x, player.y - objective.y) > OBJECTIVE_TOUCH_RADIUS) return;

    if (this.mode === "ctf") {
      if (objective.team === player.team) {
        if (objective.status === "dropped") this.returnObjective(objective);
        return;
      }
      this.carryObjective(player, objective);
      return;
    }
    if (this.mode === "infiltration") {
      if (objective.kind === "alpha") return;
      if (player.team === TEAM_BRAVO) {
        if (objective.status === "dropped") this.returnObjective(objective);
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
      if (bow) player.weaponIndex = bow.index;
    }
    this.broadcast({ type: "notice", message: `${player.name} took the ${objective.kind === "yellow" ? "Yellow Flag" : objective.kind === "bow" ? "Rambo Bow" : `${objective.kind} flag`}` });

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
    if (victim && isTeamMode(this.mode) && victim.team === killer.team) return;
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
  }

  private async startNextRound(): Promise<void> {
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
    }
    if (nextMap && nextMap !== this.mapName) await this.changeMap(nextMap);
    else {
      this.projectiles.clear();
      this.weaponPickups.clear();
      this.pendingThrowCommands.clear();
      this.pendingWeaponDrops.clear();
      this.resetObjectives();
      for (const player of this.players.values()) {
        this.lastThrowId.set(player.id, player.input.throwId);
        respawnPlayer(player, this.map);
        this.resetPlayerWeapons(player);
        initializePlayerGostekSkeleton(player, this.gostekAnimations);
      }
    }
  }

  private pumpClock(now: number): void {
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
    for (const [id, brain] of this.bots) {
      const player = this.players.get(id);
      if (!player) continue;
      const previousInput = player.input;
      player.input = controlBot(player, brain, {
        mode: this.mode,
        map: this.map,
        weapons: this.weapons,
        players: this.players.values(),
        objectives: this.objectives,
        pickups: this.weaponPickups.values(),
      });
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
        });
      }
    }
    for (const player of this.players.values()) {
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
      const respawned = stepPlayer(player, this.map, dt, {
        controlsEnabled,
        gostekAnimations: this.gostekAnimations,
        usesPunchAnimation:
          stepWeapon.name === "Combat Knife" || stepWeapon.name === "Punch",
      });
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
          impactVX: player.vx,
          impactVY: player.vy,
          sound: "death.wav",
        });
        player.wasFiring = false;
        continue;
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
          );
        }
      }
      const equippedWeapon = weaponByIndex(this.weapons, player.weaponIndex);
      const requestedFireId = player.input.fireId;
      const lastFiredClientId = this.lastFiredClientId.get(player.id) ?? 0;
      const authoritativeFireId = nextAuthoritativeFireId(
        requestedFireId,
        lastFiredClientId,
      );
      if (
        controlsEnabled &&
        authoritativeFireId !== undefined &&
        player.fireCooldown <= 0
      ) {
        // Cumulative IDs survive dropped/superseded datagrams. Consume them in
        // order so a jump from N to N+2 still acknowledges both predicted
        // shots instead of leaving N+1 as a client-only phantom.
        const weapon = equippedWeapon;
        const hadReloadTimer = player.reloadTimer > 0;
        const projectiles = spawnProjectile(
          this.nextProjectileId,
          player,
          weapon,
          this.gostekAnimations,
          this.map,
          authoritativeFireId,
        );
        // Consume the command even when ammo/reload validation rejects it, so
        // an invalid client shot cannot remain queued forever.
        this.lastFiredClientId.set(player.id, authoritativeFireId);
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
            weaponPoint15X: player.retainedPoint15X,
            weaponPoint15Y: player.retainedPoint15Y,
            weaponPoint16X: player.retainedPoint16X,
            weaponPoint16Y: player.retainedPoint16Y,
            direction: player.direction,
            sound: fireSoundForWeapon(weapon),
          });
          if (player.reloadTimer > 0) {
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
        } else if (!hadReloadTimer && player.reloadTimer > 0) {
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

    this.stepWeaponDropsAndPickups();
    this.stepRoundAndObjectives();

    for (const projectile of [...this.projectiles.values()]) {
      const alive = stepProjectile(projectile, this.map, dt);
      const owner = this.players.get(projectile.ownerId);
      const hit = damagePlayersFromProjectile(
        projectile,
        this.players.values(),
        this.map,
        (target) => !owner || !isTeamMode(this.mode) || owner.team !== target.team,
      );
      if (!alive || hit) {
        if (projectile.bulletStyle === 13 && (hit || projectile.ttl > 0)) {
          const pickupVelocity = owner
            ? thrownWeaponPickupVelocity(owner)
            : { x: 0, y: 0 };
          this.createWeaponPickup(
            this.weaponIndex("Combat Knife", projectile.weaponIndex),
            projectile.previousX,
            projectile.previousY,
            pickupVelocity.x,
            pickupVelocity.y,
            1,
          );
        }
        if (hit?.damaged) {
          const victim = this.players.get(hit.playerId);
          if (hit.killed && victim) {
            this.dropHeldWeapon(victim, projectile.vx / 12, projectile.vy / 12);
            this.dropObjectiveForPlayer(hit.playerId);
          }
          if (owner && hit.killed) {
            this.scoreKill(owner, victim);
          }
          this.broadcastEvent({
            kind: hit.killed ? "death" : "hit",
            x: hit.x,
            y: hit.y,
            playerId: projectile.ownerId,
            targetId: hit.playerId,
            bulletStyle: projectile.bulletStyle,
            impactVX: projectile.vx,
            impactVY: projectile.vy,
            sound: hit.killed ? "death.wav" : "hit-arg.wav",
          });
        }
        if (projectile.explosionRadius > 0) {
          this.broadcastEvent({
            kind: "explosion",
            x: projectile.x,
            y: projectile.y,
            playerId: projectile.ownerId,
            bulletStyle: projectile.bulletStyle,
            sound: projectile.bulletStyle === 4 ? "m79-explosion.wav" : "grenade-explosion.wav",
          });
        }
        this.projectiles.delete(projectile.id);
      }
    }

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
      pickups: [...this.weaponPickups.values()].map(snapshotWeaponPickup),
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
    this.broadcast({
      type: "event",
      event: {
        id: this.nextEventId++,
        ...event,
      },
    });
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
    x: round(pickup.x),
    y: round(pickup.y),
    vx: round(pickup.vx),
    vy: round(pickup.vy),
    ageTicks: pickup.ageTicks,
  };
}

function snapshotProjectile(projectile: SimProjectile): SnapshotProjectile {
  return {
    id: projectile.id,
    ownerId: projectile.ownerId,
    fireId: projectile.fireId,
    pelletIndex: projectile.pelletIndex,
    x: round(projectile.x),
    y: round(projectile.y),
    previousX: round(projectile.previousX),
    previousY: round(projectile.previousY),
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
