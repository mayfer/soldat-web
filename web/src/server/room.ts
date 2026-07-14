import type {
  ClientMessage,
  ServerMessage,
  ServerGameEvent,
  SnapshotPlayer,
  SnapshotProjectile,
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
  reloadProgressForPlayer,
  spawnProjectile,
  stepPlayer,
  stepProjectile,
  switchWeapon,
  type SimPlayer,
  type SimProjectile,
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

export class GameRoom {
  private mapName = DEFAULT_MAP;
  private map: PmsMap;
  private readonly weapons: WeaponDefinition[];
  private readonly gostekAnimations: GostekAnimationLibrary;
  private readonly connections = new Map<string, RoomConnection>();
  private readonly players = new Map<string, SimPlayer>();
  private readonly projectiles = new Map<number, SimProjectile>();
  private readonly helloReceived = new Set<string>();
  private readonly lastInputTick = new Map<string, number>();
  private readonly lastFiredClientId = new Map<string, number>();
  private hostId: string | undefined;
  private tick = 0;
  private nextEventId = 1;
  private nextProjectileId = 1;
  private snapshotAccumulator = 0;
  private clockAccumulator = 0;
  private lastClockAt = 0;
  private timer: Timer | undefined;

  private constructor(
    map: PmsMap,
    weapons: WeaponDefinition[],
    gostekAnimations: GostekAnimationLibrary,
  ) {
    this.map = map;
    this.weapons = weapons;
    this.gostekAnimations = gostekAnimations;
  }

  static async create(): Promise<GameRoom> {
    const [map, weapons, gostekAnimations] = await Promise.all([
      loadMap(DEFAULT_MAP),
      loadWeapons(),
      loadGostekAnimations(),
    ]);
    return new GameRoom(map, weapons, gostekAnimations);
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

  addConnection(connection: RoomConnection): void {
    this.connections.set(connection.id, connection);
  }

  removeConnection(id: string): void {
    this.connections.delete(id);
    this.players.delete(id);
    this.helloReceived.delete(id);
    this.lastInputTick.delete(id);
    this.lastFiredClientId.delete(id);
    if (this.hostId === id) {
      this.hostId = [...this.connections.keys()].find((candidate) =>
        this.helloReceived.has(candidate),
      );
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
          player = createPlayer(
            id,
            `Player ${this.players.size + 1}`,
            COLORS[this.players.size % COLORS.length],
            this.map,
            DEFAULT_WEAPON_INDEX,
          );
          // Air-jet recharge is phased by the global MainTickCounter.
          player.simulationTick = this.tick;
          initializePlayerGostekSkeleton(player, this.gostekAnimations);
          this.players.set(id, player);
          this.lastInputTick.set(id, this.tick);
          this.lastFiredClientId.set(id, 0);
        }
        this.helloReceived.add(id);
        this.hostId ??= id;
        if (typeof message.name === "string" && message.name.trim()) {
          player.name = message.name.trim().slice(0, 22);
        }
        const requestedMap = await normalizeMapName(message.map);
        if (requestedMap !== this.mapName) {
          if (id === this.hostId) {
            await this.changeMap(requestedMap);
          } else {
            this.send(id, { type: "notice", message: "Only the room host can change maps" });
          }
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
        const previousWeapon = player.weaponIndex;
        const switched = switchWeapon(player, message.input.weaponIndex, this.weapons);
        player.input = message.input;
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
        break;
      }
      case "respawn": {
        // Native servers own the RespawnCounter. A client packet must not
        // bypass the six-second death phase or act as a suicide command.
        break;
      }
    }
  }

  private async changeMap(mapName: string): Promise<void> {
    this.map = await loadMap(mapName);
    this.mapName = mapName;
    this.projectiles.clear();
    for (const player of this.players.values()) {
      respawnPlayer(player, this.map);
      initializePlayerGostekSkeleton(player, this.gostekAnimations);
    }
    this.broadcast({
      type: "mapChanged",
      map: this.mapName,
      bounds: this.map.bounds,
    });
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
    for (const player of this.players.values()) {
      if (player.health <= 0) {
        // Cancel any shot identities that arrived too late to be legal before
        // death; they must not leak into the next life.
        this.lastFiredClientId.set(player.id, player.input.fireId);
        if (advanceRespawnCounter(player, this.map)) {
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
      if (
        stepPlayer(player, this.map, dt, {
          controlsEnabled,
          gostekAnimations: this.gostekAnimations,
        })
      ) {
        this.broadcastEvent({
          kind: "spawn",
          x: player.x,
          y: player.y,
          playerId: player.id,
          sound: "spawn.wav",
        });
      }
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
        const weapon = weaponByIndex(this.weapons, player.weaponIndex);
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

    for (const projectile of [...this.projectiles.values()]) {
      const alive = stepProjectile(projectile, this.map, dt);
      const hit = damagePlayersFromProjectile(projectile, this.players.values(), this.map);
      if (!alive || hit) {
        if (hit) {
          const owner = this.players.get(projectile.ownerId);
          if (owner && hit.killed) {
            owner.kills += 1;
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
