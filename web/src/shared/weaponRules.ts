import type { GameMode } from './gameModes';
import { isLoadoutPrimaryWeapon, type WeaponDefinition } from './weapons';

export const ROOM_WEAPON_IDS = [
  'desert-eagles', 'hk-mp5', 'ak-74', 'steyr-aug', 'spas-12', 'ruger-77', 'm79',
  'barret-m82a1', 'fn-minimi', 'xm214-minigun', 'ussocom', 'combat-knife', 'chainsaw', 'm72-law', 'grenade',
] as const;

export function modeWeaponIds(mode: GameMode): readonly string[] | undefined {
  if (mode === 'knifeDeathmatch') return ['combat-knife'];
  if (mode === 'sniperDeathmatch') return ['ruger-77', 'barret-m82a1'];
  return undefined;
}

export function effectiveWeaponIds(mode: GameMode, configured?: readonly string[]): readonly string[] {
  const preset = modeWeaponIds(mode);
  const selected = configured ?? ROOM_WEAPON_IDS;
  return preset ? selected.filter(id => preset.includes(id)) : selected;
}

export function selectableWeapon(weapon: WeaponDefinition): boolean {
  return isLoadoutPrimaryWeapon(weapon) || weapon.id === 'combat-knife';
}

/** First ten choices use 1–9/0; additional choices use Alt+1 onwards. */
export function weaponShortcut(slot: number): string {
  return slot < 10 ? String((slot + 1) % 10) : `Alt+${slot - 9}`;
}

export function weaponShortcutSlot(code: string, alt: boolean): number | undefined {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
  if (digit === undefined) return undefined;
  const slot = digit === '0' ? 9 : Number(digit) - 1;
  return slot + (alt ? 10 : 0);
}
