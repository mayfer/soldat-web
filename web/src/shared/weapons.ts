export type WeaponDefinition = {
  index: number;
  id: string;
  name: string;
  damage: number;
  fireIntervalTicks: number;
  ammo: number;
  reloadTimeTicks: number;
  speed: number;
  bulletStyle: number;
  startUpTimeTicks: number;
  bink: number;
  movementAcc: number;
  bulletSpread: number;
  recoil: number;
  push: number;
  inheritedVelocity: number;
  modifierHead: number;
  modifierChest: number;
  modifierLegs: number;
  fireMode: number;
};

export type WeaponListResponse = {
  weapons: WeaponDefinition[];
  defaultWeaponIndex: number;
};

export const DEFAULT_WEAPON_INDEX = 2;

export function parseWeaponsIni(text: string): WeaponDefinition[] {
  const sections: Array<{ name: string; values: Record<string, string> }> = [];
  let current: { name: string; values: Record<string, string> } | undefined;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/;.*/, "").trim();
    if (!line) {
      continue;
    }
    const section = /^\[(.+)]$/.exec(line);
    if (section) {
      current = { name: section[1], values: {} };
      sections.push(current);
      continue;
    }
    const assignment = /^([^=]+)=(.*)$/.exec(line);
    if (assignment && current) {
      current.values[assignment[1].trim().toLowerCase()] = assignment[2].trim();
    }
  }

  return sections
    .filter((section) => section.values.damage !== undefined)
    .map((section, index) => weaponFromSection(index, section.name, section.values));
}

export function weaponByIndex(
  weapons: WeaponDefinition[],
  index: number,
): WeaponDefinition {
  return weapons[index] ?? weapons[DEFAULT_WEAPON_INDEX] ?? weapons[0] ?? fallbackWeapon;
}

export function fireIntervalSeconds(weapon: WeaponDefinition): number {
  return Math.max(1, weapon.fireIntervalTicks) / 60;
}

export function reloadSeconds(weapon: WeaponDefinition): number {
  return Math.max(1, weapon.reloadTimeTicks) / 60;
}

export function isMeleeWeapon(weapon: WeaponDefinition): boolean {
  return weapon.bulletStyle === 6 || weapon.bulletStyle === 11 || weapon.name === "Chainsaw";
}

/**
 * NOWEAPON and Combat Knife attack through Control.pas' Punch animation.
 * Chainsaw shares the knife bullet style, but still uses the ordinary weapon
 * fire/ammo cadence and must not enter this path.
 */
export function usesPunchAttack(
  weapon: Pick<WeaponDefinition, "name"> | undefined,
): boolean {
  return weapon?.name === "Combat Knife" || weapon?.name === "Punch";
}

/** Ordinary selectable weapons, excluding melee fallback and map/bonus arms. */
export function isLoadoutPrimaryWeapon(
  weapon: Pick<WeaponDefinition, "name"> | undefined,
): boolean {
  return weapon !== undefined && ![
    "Combat Knife",
    "Punch",
    "Grenade",
    "Stationary Gun",
    "Flamer",
    "Rambo Bow",
    "Flamed Arrows",
  ].includes(weapon.name);
}

function weaponFromSection(
  index: number,
  name: string,
  values: Record<string, string>,
): WeaponDefinition {
  return {
    index,
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    name,
    damage: numberValue(values.damage),
    fireIntervalTicks: numberValue(values.fireinterval),
    ammo: Math.max(1, Math.round(numberValue(values.ammo))),
    reloadTimeTicks: numberValue(values.reloadtime),
    speed: numberValue(values.speed),
    bulletStyle: Math.round(numberValue(values.bulletstyle)),
    startUpTimeTicks: numberValue(values.startuptime),
    bink: numberValue(values.bink),
    movementAcc: numberValue(values.movementacc),
    bulletSpread: numberValue(values.bulletspread),
    recoil: numberValue(values.recoil),
    push: numberValue(values.push),
    inheritedVelocity: numberValue(values.inheritedvelocity),
    modifierHead: numberValue(values.modifierhead, 1),
    modifierChest: numberValue(values.modifierchest, 1),
    modifierLegs: numberValue(values.modifierlegs, 1),
    fireMode:
      values.firemode === undefined
        ? fireModeForName(name)
        : Math.round(numberValue(values.firemode)),
  };
}

function numberValue(value: string | undefined, fallback = 0): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function fireModeForName(name: string): number {
  switch (name) {
    case "Desert Eagles":
    case "Spas-12":
    case "Ruger 77":
    case "Barret M82A1":
    case "USSOCOM":
      return 2;
    default:
      return 0;
  }
}

export function fireSoundForWeapon(weapon: WeaponDefinition): string {
  switch (weapon.name) {
    case "Desert Eagles":
      return "deserteagle-fire.wav";
    case "HK MP5":
      return "mp5-fire.wav";
    case "Ak-74":
      return "ak74-fire.wav";
    case "Steyr AUG":
      return "steyraug-fire.wav";
    case "Spas-12":
      return "spas12-fire.wav";
    case "Ruger 77":
      return "ruger77-fire.wav";
    case "M79":
      return "m79-fire.wav";
    case "Barret M82A1":
      return "barretm82-fire.wav";
    case "FN Minimi":
      return "m249-fire.wav";
    case "XM214 Minigun":
      return "minigun-fire.wav";
    case "USSOCOM":
      return "colt1911-fire.wav";
    case "Combat Knife":
      return "knife.wav";
    case "Chainsaw":
      return "chainsaw-m.wav";
    case "M72 LAW":
      return "law.wav";
    case "Grenade":
      return "grenade-throw.wav";
    case "Flamer":
      return "flamer.wav";
    case "Rambo Bow":
    case "Flamed Arrows":
      return "bow-fire.wav";
    default:
      return "ak74-fire.wav";
  }
}

export function reloadSoundForWeapon(weapon: WeaponDefinition): string {
  switch (weapon.name) {
    case "Desert Eagles":
      return "deserteagle-reload.wav";
    case "HK MP5":
      return "mp5-reload.wav";
    case "Ak-74":
      return "ak74-reload.wav";
    case "Steyr AUG":
      return "steyraug-reload.wav";
    case "Spas-12":
      return "spas12-reload.wav";
    case "Ruger 77":
      return "ruger77-reload.wav";
    case "M79":
      return "m79-reload.wav";
    case "Barret M82A1":
      return "barretm82-reload.wav";
    case "FN Minimi":
      return "m249-reload.wav";
    case "XM214 Minigun":
      return "minigun-reload.wav";
    case "USSOCOM":
      return "colt1911-reload.wav";
    case "M72 LAW":
      return "law-start.wav";
    case "Rambo Bow":
    case "Flamed Arrows":
      return "bow-reload.wav";
    default:
      return "changeweapon.wav";
  }
}

const fallbackWeapon: WeaponDefinition = {
  index: 0,
  id: "ak-74",
  name: "Ak-74",
  damage: 1.11,
  fireIntervalTicks: 11,
  ammo: 40,
  reloadTimeTicks: 150,
  speed: 24,
  bulletStyle: 1,
  startUpTimeTicks: 0,
  bink: 0,
  movementAcc: 0,
  bulletSpread: 0.09,
  recoil: 0,
  push: 0.014,
  inheritedVelocity: 0.5,
  modifierHead: 1.1,
  modifierChest: 0.95,
  modifierLegs: 0.85,
  fireMode: 0,
};
