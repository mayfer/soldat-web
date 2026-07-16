import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { GameMode, ObjectiveState } from "../shared/gameModes";
import type { PmsMap, PmsPolygon, PmsWaypoint } from "../shared/pms";
import { createEmptyInput, type InputState, type SimPlayer, type SimWeaponPickup } from "../shared/sim";
import type { WeaponDefinition } from "../shared/weapons";
import { usesPunchAttack, weaponByIndex } from "../shared/weapons";
import { BASE_ROOT } from "./maps";

// AI.pas distance bands. Keeping these values here makes deviations from the
// original controller visible and reviewable.
const DIST_TOO_FAR = 730;
const DIST_VERY_FAR = 500;
const DIST_FAR = 350;
const DIST_ROCK_THROW = 180;
const DIST_CLOSE = 95;
const DIST_VERY_CLOSE = 55;
const DIST_TOO_CLOSE = 35;
const WAYPOINT_TIMEOUT = 480;
const WAYPOINT_SEEK_RADIUS = 21;

export type BotProfile = {
  name: string;
  color: string;
  favoriteWeapon: string;
  accuracy: number;
  camper: number;
  deadKill: boolean;
};

export type BotBrain = {
  profile: BotProfile;
  currentWaypoint: number;
  nextWaypoint: number;
  oldWaypoint: number;
  lastWaypoint: number;
  waypointTime: number;
  waypointTimeoutCounter: number;
  onePlaceCount: number;
  previousX: number;
  previousY: number;
  randomState: number;
  knifeChargeTicks: number;
};

export type BotContext = {
  mode: GameMode;
  map: PmsMap;
  weapons: WeaponDefinition[];
  players: Iterable<SimPlayer>;
  objectives: readonly ObjectiveState[];
  pickups: Iterable<SimWeaponPickup>;
};

let profilesPromise: Promise<BotProfile[]> | undefined;

export function loadBotProfiles(): Promise<BotProfile[]> {
  profilesPromise ??= readBotProfiles();
  return profilesPromise;
}

async function readBotProfiles(): Promise<BotProfile[]> {
  const root = resolve(BASE_ROOT, "server/configs/bots");
  const files = (await readdir(root)).filter((name) => name.toLowerCase().endsWith(".bot")).sort();
  const profiles = await Promise.all(files.map(async (file) => parseBotProfile(await Bun.file(resolve(root, file)).text())));
  // ServerHelper.pas excludes these two placeholders from RandomBot.
  return profiles.filter((profile) => profile.name !== "Boogie Man" && profile.name !== "Dummy");
}

export function parseBotProfile(text: string): BotProfile {
  const values = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*([^;=]+?)\s*=\s*(.*?)\s*$/.exec(raw);
    if (match) values.set(match[1].toLowerCase(), match[2]);
  }
  return {
    name: values.get("name") || "Sniper",
    color: pascalColor(values.get("color1")),
    favoriteWeapon: values.get("favourite_weapon") || "Barrett M82A1",
    accuracy: integer(values.get("accuracy"), 10),
    camper: integer(values.get("camping"), 0),
    deadKill: integer(values.get("shoot_dead"), 0) === 1,
  };
}

export function createBotBrain(profile: BotProfile, seed: number): BotBrain {
  return {
    profile,
    currentWaypoint: 0,
    nextWaypoint: 0,
    oldWaypoint: 0,
    lastWaypoint: 0,
    waypointTime: 0,
    waypointTimeoutCounter: 320,
    onePlaceCount: 0,
    previousX: 0,
    previousY: 0,
    randomState: seed || 1,
    knifeChargeTicks: 0,
  };
}

/** Port of ControlBot/SimpleDecision for mechanics present in the web runtime. */
export function controlBot(player: SimPlayer, brain: BotBrain, context: BotContext): InputState {
  const input = { ...createEmptyInput(), seq: player.input.seq + 1, fireId: player.input.fireId,
    throwId: player.input.throwId, weaponIndex: player.weaponIndex, aimX: player.input.aimX, aimY: player.input.aimY };
  if (player.health <= 0) return input;

  const enemies = [...context.players].filter((candidate) => candidate.id !== player.id &&
    candidate.health > 0 && (player.team === 0 || candidate.team !== player.team));
  let target: SimPlayer | undefined;
  let closest = 652;
  for (const candidate of enemies) {
    const distance = Math.hypot(candidate.x - player.x, candidate.y - player.y);
    if (distance < closest && !rayBlocked(context.map, player.x, player.y - 12, candidate.x, candidate.y - 12)) {
      target = candidate;
      closest = distance;
      if (context.mode === "rambomatch" && context.objectives[0]?.carrierId === candidate.id) break;
    }
  }

  const carried = context.objectives.some((objective) => objective.carrierId === player.id);
  if (target && !carried) simpleDecision(input, player, target, brain, context.weapons);
  else followWaypoint(input, player, brain, context, carried);

  // Native bots pursue visible Things after their player/waypoint decision.
  const thing = closestThing(player, context, carried);
  if (thing) goTo(input, player, thing.x, thing.y);

  // AI.pas fall-save compares native per-tick velocity (web stores px/s).
  if (player.vy / 60 > 3.35) input.jet = true;

  const weapon = weaponByIndex(context.weapons, player.weaponIndex);
  if (weapon.name === "Combat Knife" && target && closest <= DIST_ROCK_THROW) {
    input.throwWeapon = true;
    if (brain.knifeChargeTicks >= 30) {
      input.throwId += 1;
      input.throwChargeTicks = brain.knifeChargeTicks;
      input.throwWeapon = false;
      brain.knifeChargeTicks = 0;
      input.fire = false;
    } else brain.knifeChargeTicks += 1;
  } else {
    brain.knifeChargeTicks = 0;
  }

  // A fire command is generated only when the authoritative weapon is ready;
  // this avoids building a stale cumulative-shot queue.
  if (
    input.fire &&
    !usesPunchAttack(weapon) &&
    player.fireCooldown <= 0 &&
    player.reloadTimer <= 0
  ) input.fireId += 1;
  brain.previousX = player.x;
  brain.previousY = player.y;
  return input;
}

function simpleDecision(input: InputState, player: SimPlayer, target: SimPlayer, brain: BotBrain, weapons: WeaponDefinition[]): void {
  const dx = Math.abs(target.x - player.x);
  input.right = target.x > player.x;
  input.left = target.x < player.x;
  if (dx <= DIST_TOO_CLOSE) {
    input.left = target.x > player.x;
    input.right = target.x < player.x;
    input.fire = true;
  } else if (dx <= DIST_VERY_CLOSE) {
    input.left = false; input.right = false; input.fire = true;
    if ((player.ammoByWeapon[player.weaponIndex] ?? 0) === 0) {
      input.left = target.x > player.x; input.right = target.x < player.x; input.fire = false;
    }
  } else if (dx <= DIST_CLOSE) {
    input.left = false; input.right = false; input.down = true; input.fire = true;
  } else if (dx <= DIST_ROCK_THROW) {
    input.down = true; input.fire = true;
  } else if (dx <= DIST_FAR) {
    input.fire = true;
    if (brain.profile.camper > 127) { input.up = false; input.down = true; }
  } else if (dx <= DIST_VERY_FAR) {
    input.up = true;
    input.fire = random(brain, 2) === 0 || weaponByIndex(weapons, player.weaponIndex).name === "XM214 Minigun";
    if (brain.profile.camper > 0) { input.left = false; input.right = false; input.up = false; input.down = true; }
  } else if (dx <= DIST_TOO_FAR) {
    input.fire = random(brain, 4) === 0 || weaponByIndex(weapons, player.weaponIndex).name === "XM214 Minigun";
    if (brain.profile.camper > 0) { input.left = false; input.right = false; input.up = false; input.down = true; }
  }
  if (Math.abs(target.y - player.y) >= DIST_VERY_CLOSE && player.y > target.y) input.jet = true;
  const weapon = weaponByIndex(weapons, player.weaponIndex);
  const leadX = target.x + target.vx / 6;
  const leadY = target.y + target.vy / 6;
  const overAim = (dx <= DIST_ROCK_THROW ? 0.5 : 1.75) * dx / Math.max(1, weapon.speed);
  const error = brain.profile.accuracy ? random(brain, brain.profile.accuracy) - brain.profile.accuracy : 0;
  input.aimX = Math.round(leadX);
  input.aimY = Math.round(leadY - overAim + error);
}

function followWaypoint(input: InputState, player: SimPlayer, brain: BotBrain, context: BotContext, carried: boolean): void {
  const byId = new Map(context.map.waypoints.map((waypoint) => [waypoint.id, waypoint]));
  const current = byId.get(brain.currentWaypoint);
  const radius = current ? WAYPOINT_SEEK_RADIUS : DIST_FAR;
  const found = context.map.waypoints.find((waypoint) => waypoint.active && waypoint.id !== brain.currentWaypoint &&
    Math.hypot(waypoint.x - player.x, waypoint.y - player.y) < radius);
  const path = objectivePath(player, context.mode, carried);
  if (found && (!current || path === 0 || found.path === path)) {
    brain.oldWaypoint = brain.currentWaypoint;
    brain.currentWaypoint = found.id;
    const candidates = found.connections.map((id) => byId.get(id)).filter((waypoint): waypoint is PmsWaypoint => Boolean(waypoint));
    // ControlBot chooses directly from the current waypoint's connection list;
    // path filtering applies when accepting a current waypoint, not here.
    brain.nextWaypoint = candidates.length ? candidates[random(brain, candidates.length)].id : found.id;
  }
  const next = byId.get(brain.nextWaypoint) ?? byId.get(brain.currentWaypoint);
  if (next) {
    input.left = next.left; input.right = next.right; input.up = next.up;
    input.down = next.down; input.jet = next.jet; input.aimX = next.x; input.aimY = next.y;
    const waitTicks = [0, Number.POSITIVE_INFINITY, 60, 300, 600, 900, 1200][next.specialAction] ?? 0;
    if (waitTicks && brain.onePlaceCount < waitTicks) {
      input.left = false; input.right = false; input.up = false; input.down = false; input.jet = false;
      brain.onePlaceCount += 1;
      if (brain.profile.camper > 0 && brain.onePlaceCount > 180) input.down = true;
    } else if ((input.left || input.right) && !input.down && Math.hypot(player.x - brain.previousX, player.y - brain.previousY) < 3) {
      brain.onePlaceCount += 1;
      if (brain.onePlaceCount > 90) input.up = true;
    } else brain.onePlaceCount = 0;
  }
  brain.waypointTime = brain.lastWaypoint === brain.currentWaypoint ? brain.waypointTime + 1 : 0;
  brain.lastWaypoint = brain.currentWaypoint;
  brain.waypointTimeoutCounter -= 1;
  if (brain.waypointTimeoutCounter < 0) {
    brain.currentWaypoint = brain.oldWaypoint; brain.waypointTimeoutCounter = 320; input.up = true;
  }
  if (brain.waypointTime > WAYPOINT_TIMEOUT) {
    brain.currentWaypoint = 0; brain.waypointTime = 0;
  }
}

function objectivePath(player: SimPlayer, mode: GameMode, carried: boolean): number {
  if (mode === "ctf" || mode === "htf") return carried ? (player.team === 1 ? 2 : 1) : (player.team ?? 0);
  if (mode === "infiltration") return carried ? (player.team === 1 ? 2 : 1) : (player.team === 1 ? 1 : 2);
  return 0;
}

function closestThing(player: SimPlayer, context: BotContext, carried: boolean): { x: number; y: number } | undefined {
  const things: Array<{ x: number; y: number; allowed: boolean }> = [];
  for (const objective of context.objectives) {
    const ownAtBase = objective.team === player.team && objective.status === "base";
    things.push({ x: objective.x, y: objective.y, allowed: !carried && !ownAtBase && objective.carrierId !== player.id });
  }
  if (weaponByIndex(context.weapons, player.weaponIndex).name === "Punch") {
    for (const pickup of context.pickups) things.push({ x: pickup.x, y: pickup.y, allowed: true });
  }
  return things.filter((thing) => thing.allowed && Math.hypot(thing.x - player.x, thing.y - player.y) < DIST_FAR &&
    !rayBlocked(context.map, player.x, player.y - 12, thing.x, thing.y)).sort((a, b) =>
      Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y))[0];
}

function goTo(input: InputState, player: SimPlayer, x: number, y: number): void {
  input.left = x < player.x; input.right = x > player.x;
  input.aimX = x; input.aimY = y;
  if (player.y > y && Math.abs(player.y - y) >= DIST_VERY_CLOSE) input.jet = true;
}

function rayBlocked(map: PmsMap, x1: number, y1: number, x2: number, y2: number): boolean {
  return map.polygons.some((polygon) => blocksSight(polygon) && segmentTouchesTriangle(x1, y1, x2, y2, polygon));
}

function blocksSight(polygon: PmsPolygon): boolean {
  return ![1, 3, 24, 25].includes(polygon.type);
}

function segmentTouchesTriangle(x1: number, y1: number, x2: number, y2: number, polygon: PmsPolygon): boolean {
  if (Math.max(x1, x2) < polygon.bounds.minX || Math.min(x1, x2) > polygon.bounds.maxX ||
      Math.max(y1, y2) < polygon.bounds.minY || Math.min(y1, y2) > polygon.bounds.maxY) return false;
  const vertices = polygon.vertices;
  return intersects(x1, y1, x2, y2, vertices[0].x, vertices[0].y, vertices[1].x, vertices[1].y) ||
    intersects(x1, y1, x2, y2, vertices[1].x, vertices[1].y, vertices[2].x, vertices[2].y) ||
    intersects(x1, y1, x2, y2, vertices[2].x, vertices[2].y, vertices[0].x, vertices[0].y);
}

function intersects(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const abC = cross(ax, ay, bx, by, cx, cy);
  const abD = cross(ax, ay, bx, by, dx, dy);
  const cdA = cross(cx, cy, dx, dy, ax, ay);
  const cdB = cross(cx, cy, dx, dy, bx, by);
  return abC * abD <= 0 && cdA * cdB <= 0;
}

function random(brain: BotBrain, maximum: number): number {
  brain.randomState = (Math.imul(brain.randomState, 1664525) + 1013904223) >>> 0;
  return maximum > 0 ? brain.randomState % maximum : 0;
}

function integer(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function pascalColor(value: string | undefined): string {
  const packed = Number.parseInt((value ?? "$004080c0").replace(/^\$/, ""), 16) >>> 0;
  const r = packed & 0xff;
  const g = (packed >>> 8) & 0xff;
  const b = (packed >>> 16) & 0xff;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}
