import { isLoadoutPrimaryWeapon, type WeaponDefinition } from "./weapons";

const KEY = "soldat-primary-weapon-v1";
type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export function readWeaponPreference(storage: Storage, choices: WeaponDefinition[]): WeaponDefinition | undefined {
  try {
    const id = storage.getItem(KEY);
    return choices.find(weapon => weapon.id === id && isLoadoutPrimaryWeapon(weapon));
  } catch { return undefined; }
}

export function saveWeaponPreference(storage: Storage, weapon: WeaponDefinition): void {
  if (!isLoadoutPrimaryWeapon(weapon)) return;
  try { storage.setItem(KEY, weapon.id); } catch { /* Storage may be unavailable or full. */ }
}
