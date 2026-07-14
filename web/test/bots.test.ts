import { describe, expect, test } from "bun:test";
import { controlBot, createBotBrain, parseBotProfile } from "../src/server/bots";
import { createPlayer } from "../src/shared/sim";
import { parseWeaponsIni } from "../src/shared/weapons";
import type { PmsMap } from "../src/shared/pms";

const emptyMap: PmsMap = {
  version: 1, name: "bot-test", texture: "", backgroundTop: { r: 0, g: 0, b: 0, a: 255 },
  backgroundBottom: { r: 0, g: 0, b: 0, a: 255 }, jetAmount: 100, grenades: 0, medikits: 0,
  weather: 0, steps: 0, randomId: 1, polygons: [], sectorsDivision: 1, sectorsNum: 0, sectors: [],
  scenery: [], props: [], colliders: [], spawnpoints: [{ active: true, x: 0, y: 0, team: 0 }],
  waypoints: [], bounds: { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 },
  bytesRead: 0, trailingBytes: 0, byteLength: 0,
};

describe("source bot controller", () => {
  test("loads native .bot fields and applies the close-range AI.pas decision", async () => {
    const profile = parseBotProfile(`[BOT]\nName=Commando\nColor1=$001B1BCD\nFavourite_Weapon=Steyr AUG\nAccuracy=23\nShoot_Dead=0\nCamping=255`);
    expect(profile).toEqual({
      name: "Commando", color: "#cd1b1b", favoriteWeapon: "Steyr AUG",
      accuracy: 23, camper: 255, deadKill: false,
    });
    const weapons = parseWeaponsIni(await Bun.file("../soldat-base-master/shared/weapons.ini").text());
    const weapon = weapons.find((candidate) => candidate.name === "Steyr AUG")!;
    const bot = createPlayer("bot", profile.name, profile.color, emptyMap, weapon.index);
    const enemy = createPlayer("enemy", "Enemy", "#fff", emptyMap, weapon.index);
    bot.x = 0; bot.y = 0; bot.team = 1;
    enemy.x = 80; enemy.y = 0; enemy.team = 2;
    const input = controlBot(bot, createBotBrain(profile, 1), {
      mode: "deathmatch", map: emptyMap, weapons, players: [bot, enemy], objectives: [], pickups: [],
    });
    expect(input).toMatchObject({ left: false, right: false, down: true, fire: true, fireId: 1 });
    expect(input.aimX).toBe(80);
  });

  test("uses native waypoint movement flags when no enemy is visible", async () => {
    const profile = parseBotProfile(`[BOT]\nName=Sniper\nFavourite_Weapon=Barrett M82A1\nAccuracy=10\nCamping=255`);
    const weapons = parseWeaponsIni(await Bun.file("../soldat-base-master/shared/weapons.ini").text());
    const map = { ...emptyMap, waypoints: [{
      active: true, id: 1, x: 5, y: 0, left: false, right: true, up: true,
      down: false, jet: false, path: 0, specialAction: 0, connections: [],
    }] };
    const bot = createPlayer("bot", profile.name, profile.color, map, 2);
    const input = controlBot(bot, createBotBrain(profile, 2), {
      mode: "deathmatch", map, weapons, players: [bot], objectives: [], pickups: [],
    });
    expect(input).toMatchObject({ right: true, up: true, left: false, aimX: 5, aimY: 0 });
  });

  test("auto-releases a fully charged knife on the control tick after frame 16", async () => {
    const weapons = parseWeaponsIni(await Bun.file("../soldat-base-master/shared/weapons.ini").text());
    const knife = weapons.find((weapon) => weapon.name === "Combat Knife")!;
    const profile = parseBotProfile(`[BOT]\nName=Knife Bot\nAccuracy=0\nCamping=0`);
    const bot = createPlayer("knife-bot", profile.name, "#fff", emptyMap, knife.index);
    const enemy = createPlayer("enemy", "Enemy", "#fff", emptyMap, knife.index);
    bot.x = 0; bot.y = 0; bot.team = 1;
    enemy.x = 100; enemy.y = 0; enemy.team = 2;
    const brain = createBotBrain(profile, 3);
    const context = {
      mode: "deathmatch" as const,
      map: emptyMap,
      weapons,
      players: [bot, enemy],
      objectives: [],
      pickups: [],
    };

    for (let tick = 1; tick <= 30; tick += 1) {
      bot.input = controlBot(bot, brain, context);
      expect(bot.input.throwWeapon).toBe(true);
      expect(bot.input.throwId).toBe(0);
    }
    bot.input = controlBot(bot, brain, context);
    expect(bot.input).toMatchObject({
      throwWeapon: false,
      throwId: 1,
      throwChargeTicks: 30,
    });
  });
});
