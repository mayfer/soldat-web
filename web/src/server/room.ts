import type {
  ClientMessage,
  ServerMessage,
  ServerGameEvent,
  SnapshotPlayer,
  SnapshotProjectile,
  TransportName,
} from "../shared/protocol";
import type { PmsMap } from "../shared/pms";
import {
  ammoInClip,
  createPlayer,
  damagePlayersFromProjectile,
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
import { DEFAULT_MAP, loadMap, normalizeMapName } from "./maps";

export type RoomConnection = {
  id: string;
  transport: TransportName;
  send: (message: string) => void;
};

const COLORS = [
  "#d9534f",
  "#3aa2ff",
  "#7ac943",
  "#f5b942",
  "#c178ff",
  "#ff7f50",
];

export class GameRoom {
  private mapName = DEFAULT_MAP;
  private map: PmsMap;
  private readonly weapons: WeaponDefinition[];
  private readonly connections = new Map<string, RoomConnection>();
  private readonly players = new Map<string, SimPlayer>();
  private readonly projectiles = new Map<number, SimProjectile>();
  private tick = 0;
  private nextEventId = 1;
  private nextProjectileId = 1;
  private snapshotAccumulator = 0;
  private timer: Timer | undefined;

  private constructor(map: PmsMap, weapons: WeaponDefinition[]) {
    this.map = map;
    this.weapons = weapons;
  }

  static async create(): Promise<GameRoom> {
    return new GameRoom(await loadMap(DEFAULT_MAP), await loadWeapons());
  }

  getWeaponDefinitions(): WeaponDefinition[] {
    return this.weapons;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const stepMs = 1000 / 60;
    this.timer = setInterval(() => this.step(stepMs / 1000), stepMs);
  }

  addConnection(connection: RoomConnection): void {
    this.connections.set(connection.id, connection);
    const player = createPlayer(
      connection.id,
      `Player ${this.players.size + 1}`,
      COLORS[this.players.size % COLORS.length],
      this.map,
      DEFAULT_WEAPON_INDEX,
    );
    this.players.set(connection.id, player);
    this.send(connection.id, {
      type: "welcome",
      protocol: 1,
      id: connection.id,
      map: this.mapName,
      tick: this.tick,
      transport: connection.transport,
    });
    this.send(connection.id, {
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

  removeConnection(id: string): void {
    this.connections.delete(id);
    this.players.delete(id);
  }

  handleRawMessage(id: string, raw: string | Uint8Array): void {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    let message: ClientMessage;
    try {
      message = JSON.parse(text) as ClientMessage;
    } catch {
      this.send(id, { type: "notice", message: "Malformed packet ignored" });
      return;
    }

    void this.handleMessage(id, message);
  }

  private async handleMessage(id: string, message: ClientMessage): Promise<void> {
    const player = this.players.get(id);
    if (!player) {
      return;
    }

    switch (message.type) {
      case "hello": {
        if (typeof message.name === "string" && message.name.trim()) {
          player.name = message.name.trim().slice(0, 22);
        }
        const requestedMap = await normalizeMapName(message.map);
        if (requestedMap !== this.mapName) {
          await this.changeMap(requestedMap);
        }
        break;
      }
      case "input": {
        const previousWeapon = player.weaponIndex;
        const switched = switchWeapon(player, message.input.weaponIndex, this.weapons);
        player.input = message.input;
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
        player.deaths += player.health <= 0 ? 0 : 1;
        respawnPlayer(player, this.map);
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
    }
    this.broadcast({
      type: "mapChanged",
      map: this.mapName,
      bounds: this.map.bounds,
    });
  }

  private step(dt: number): void {
    this.tick += 1;
    for (const player of this.players.values()) {
      stepPlayer(player, this.map, dt);
      if (player.input.fire) {
        const weapon = weaponByIndex(this.weapons, player.weaponIndex);
        const canFireFromHeldInput = weapon.fireMode !== 2 || !player.wasFiring;
        if (!canFireFromHeldInput) {
          player.wasFiring = player.input.fire;
          continue;
        }
        const hadReloadTimer = player.reloadTimer > 0;
        const projectiles = spawnProjectile(this.nextProjectileId, player, weapon);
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
      player.wasFiring = player.input.fire;
    }

    for (const projectile of [...this.projectiles.values()]) {
      const alive = stepProjectile(projectile, this.map, dt);
      const hit = damagePlayersFromProjectile(projectile, this.players.values(), this.map);
      if (!alive || hit) {
        if (hit) {
          const owner = this.players.get(projectile.ownerId);
          if (owner) {
            owner.kills += 1;
          }
          this.broadcastEvent({
            kind: hit.killed ? "death" : "hit",
            x: hit.x,
            y: hit.y,
            playerId: projectile.ownerId,
            targetId: hit.playerId,
            bulletStyle: projectile.bulletStyle,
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
      connection.send(JSON.stringify(message));
    } catch {
      this.removeConnection(id);
    }
  }

  private broadcast(message: ServerMessage): void {
    const payload = JSON.stringify(message);
    for (const connection of this.connections.values()) {
      try {
        connection.send(payload);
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

function snapshotPlayer(player: SimPlayer): SnapshotPlayer {
  const weapon = weaponByIndex(roomWeapons, player.weaponIndex);
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    x: round(player.x),
    y: round(player.y),
    vx: round(player.vx),
    vy: round(player.vy),
    aimX: round(player.input.aimX),
    aimY: round(player.input.aimY),
    health: Math.max(0, Math.round(player.health)),
    jetFuel: round(player.jetFuel),
    onGround: player.onGround,
    jetting: player.input.jet && player.jetFuel > 0,
    inputSeq: player.input.seq,
    weaponIndex: player.weaponIndex,
    weaponName: weapon.name,
    ammoInClip: ammoInClip(player, weapon),
    reloading: player.reloadTimer > 0,
    reloadProgress: round(reloadProgressForPlayer(player)),
    kills: player.kills,
    deaths: player.deaths,
  };
}

function snapshotProjectile(projectile: SimProjectile): SnapshotProjectile {
  return {
    id: projectile.id,
    ownerId: projectile.ownerId,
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
  const text = await Bun.file(`${import.meta.dir}/../../../soldat-base-master/shared/weapons.ini`).text();
  roomWeapons = parseWeaponsIni(text);
  return roomWeapons;
}

function weaponSwitchSound(previous: number, next: number): string {
  return previous === next ? "menuclick.wav" : "changeweapon.wav";
}
