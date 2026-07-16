import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { isLoadoutPrimaryWeapon, parseWeaponsIni } from "../src/shared/weapons";

describe("weapon config parser", () => {
  test("loads official Soldat weapon definitions", async () => {
    const text = await Bun.file(resolve(import.meta.dir, "../../soldat-base-master/shared/weapons.ini")).text();
    const weapons = parseWeaponsIni(text);
    expect(weapons.length).toBeGreaterThanOrEqual(15);
    expect(weapons[0].name).toBe("Desert Eagles");
    expect(weapons.find((weapon) => weapon.name === "Ak-74")?.ammo).toBe(40);
    expect(weapons.find((weapon) => weapon.name === "Spas-12")?.bulletStyle).toBe(3);
    expect(isLoadoutPrimaryWeapon(weapons.find((weapon) => weapon.name === "M79"))).toBe(true);
    expect(isLoadoutPrimaryWeapon(weapons.find((weapon) => weapon.name === "Combat Knife"))).toBe(false);
    expect(isLoadoutPrimaryWeapon(weapons.find((weapon) => weapon.name === "Rambo Bow"))).toBe(false);
  });
});
