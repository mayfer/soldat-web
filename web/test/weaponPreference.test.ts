import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { parseWeaponsIni } from "../src/shared/weapons";
import { readWeaponPreference, saveWeaponPreference } from "../src/shared/weaponPreference";

const weapons = parseWeaponsIni(await Bun.file(resolve(import.meta.dir, "../../soldat-base-master/shared/weapons.ini")).text());

test("restores a primary by stable ID without losing it in restricted rooms or on knife selection", () => {
  let value: string | null = null;
  const storage = { getItem: () => value, setItem: (_key: string, next: string) => { value = next; } };
  const primary = weapons.find(weapon => weapon.name === "Ak-74")!;
  expect(readWeaponPreference(storage, weapons)).toBeUndefined();
  saveWeaponPreference(storage, primary);
  expect(readWeaponPreference(storage, weapons)).toEqual(primary);
  expect(readWeaponPreference(storage, weapons.filter(weapon => weapon.id !== primary.id))).toBeUndefined();
  saveWeaponPreference(storage, weapons.find(weapon => weapon.name === "Combat Knife")!);
  expect(readWeaponPreference(storage, weapons)).toEqual(primary);
  value = "unknown-weapon";
  expect(readWeaponPreference(storage, weapons)).toBeUndefined();
});

test("unavailable storage does not break weapon selection", () => {
  const storage = { getItem(): string | null { throw new Error("blocked"); }, setItem() { throw new Error("full"); } };
  expect(readWeaponPreference(storage, weapons)).toBeUndefined();
  expect(() => saveWeaponPreference(storage, weapons[0])).not.toThrow();
});
