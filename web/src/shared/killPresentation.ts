import type { TeamId } from "./gameModes";
import { SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE } from "./interfaceLayout";

/** Constants traced from Constants.pas, Client.pas, and InterfaceGraphics.pas. */
export const KILL_MESSAGE_WAIT_TICKS = 60 * 4;
export const MULTIKILL_INTERVAL_TICKS = 180;
export const KILL_CONSOLE_COUNT_MAX = 15;
export const KILL_CONSOLE_SCROLL_TICKS = 240;
export const KILL_CONSOLE_NEW_MESSAGE_WAIT_TICKS = 70;
export const KILL_CONSOLE_SEPARATE_HEIGHT = 8;
export const KILL_CONSOLE_TEXT_ALPHA = 245;
export const KILL_CONSOLE_ICON_ALPHA = 255;
export const KILL_CONSOLE_TEXT_RIGHT_X = 595;
export const KILL_CONSOLE_ICON_X = 605;
export const KILL_CONSOLE_TEXT_Y = 60;
export const KILL_CONSOLE_ICON_Y = 59;
export const KILL_CONSOLE_FONT_SIZE = 8;
export const KILL_CONSOLE_SMALL_FONT_SIZE = 7;
export const KILL_CONSOLE_FONT_STRETCH = 1.25;
export const KILL_CONSOLE_ROW_STEP = KILL_CONSOLE_FONT_SIZE + 2;
export const KILL_CONSOLE_ICON_SCALE = 0.8 / SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE;
export const BIG_MESSAGE_Y = 420;
export const BIG_MESSAGE_FONT_SIZE = 28;
export const BIG_MESSAGE_FONT_STRETCH = 1.5;

/** Source colors retain their original $AARRGGBB representation. */
export const KILL_MESSAGE_COLOR = 0xffea3530;
export const DIE_MESSAGE_COLOR = 0xffc53025;
export const DEATH_MESSAGE_COLOR = 0xee801304;
export const KILLER_MESSAGE_COLOR = 0xee52d119;
export const SPECTATOR_D_MESSAGE_COLOR = 0xebd3b727;

export const KILLER_MESSAGE_COLORS: Readonly<Record<TeamId, number>> = {
  0: KILLER_MESSAGE_COLOR,
  1: 0xebffe3e3,
  2: 0xebd3e3ff,
  3: 0xebffffe3,
  4: 0xebd3ffe3,
};

export const DEATH_MESSAGE_COLORS: Readonly<Record<TeamId, number>> = {
  0: DEATH_MESSAGE_COLOR,
  1: 0xebdab0b0,
  2: 0xeba0b0da,
  3: 0xebd0d0b0,
  4: 0xeba0d0ba,
};

const INTERFACE_ROOT = "/assets/shared/interface-gfx";

const STOCK_WEAPON_ICON_PATHS = [
  `${INTERFACE_ROOT}/guns/1.png`,
  `${INTERFACE_ROOT}/guns/2.png`,
  `${INTERFACE_ROOT}/guns/3.png`,
  `${INTERFACE_ROOT}/guns/4.png`,
  `${INTERFACE_ROOT}/guns/5.png`,
  `${INTERFACE_ROOT}/guns/6.png`,
  `${INTERFACE_ROOT}/guns/7.png`,
  `${INTERFACE_ROOT}/guns/8.png`,
  `${INTERFACE_ROOT}/guns/9.png`,
  `${INTERFACE_ROOT}/guns/0.png`,
  `${INTERFACE_ROOT}/guns/10.png`,
  `${INTERFACE_ROOT}/guns/knife.png`,
  `${INTERFACE_ROOT}/guns/chainsaw.png`,
  `${INTERFACE_ROOT}/guns/law.png`,
  `${INTERFACE_ROOT}/guns/fist.png`,
  `${INTERFACE_ROOT}/nade.png`,
  `${INTERFACE_ROOT}/guns/m2.png`,
  `${INTERFACE_ROOT}/guns/flamer.png`,
  `${INTERFACE_ROOT}/guns/bow.png`,
  `${INTERFACE_ROOT}/guns/bow.png`,
] as const;

const STOCK_WEAPON_ICON_BY_NAME: Readonly<Record<string, string>> = {
  "desert eagles": STOCK_WEAPON_ICON_PATHS[0],
  "hk mp5": STOCK_WEAPON_ICON_PATHS[1],
  "ak-74": STOCK_WEAPON_ICON_PATHS[2],
  "steyr aug": STOCK_WEAPON_ICON_PATHS[3],
  "spas-12": STOCK_WEAPON_ICON_PATHS[4],
  "ruger 77": STOCK_WEAPON_ICON_PATHS[5],
  "m79": STOCK_WEAPON_ICON_PATHS[6],
  "barret m82a1": STOCK_WEAPON_ICON_PATHS[7],
  "barrett m82a1": STOCK_WEAPON_ICON_PATHS[7],
  "fn minimi": STOCK_WEAPON_ICON_PATHS[8],
  "xm214 minigun": STOCK_WEAPON_ICON_PATHS[9],
  "ussocom": STOCK_WEAPON_ICON_PATHS[10],
  "combat knife": STOCK_WEAPON_ICON_PATHS[11],
  "chainsaw": STOCK_WEAPON_ICON_PATHS[12],
  "m72 law": STOCK_WEAPON_ICON_PATHS[13],
  "punch": STOCK_WEAPON_ICON_PATHS[14],
  "grenade": STOCK_WEAPON_ICON_PATHS[15],
  "stationary gun": STOCK_WEAPON_ICON_PATHS[16],
  "flamer": STOCK_WEAPON_ICON_PATHS[17],
  "rambo bow": STOCK_WEAPON_ICON_PATHS[18],
  "flamed arrows": STOCK_WEAPON_ICON_PATHS[19],
  "cluster grenades": `${INTERFACE_ROOT}/cluster-nade.png`,
  "clusters": `${INTERFACE_ROOT}/cluster-nade.png`,
};

export const KILL_CONSOLE_ASSET_PATHS = [
  ...new Set([
    ...STOCK_WEAPON_ICON_PATHS,
    `${INTERFACE_ROOT}/cluster-nade.png`,
  ]),
] as readonly string[];

export type KillWeaponIdentity = {
  weaponIndex?: number;
  weaponName?: string;
  bulletStyle?: number;
};

export type KillPresentationDeath = KillWeaponIdentity & {
  killerId: string;
  victimId: string;
  killerName: string;
  victimName: string;
  killerKills: number;
  killerTeam: TeamId;
  victimTeam: TeamId;
};

export type KillConsoleRow = {
  text: string;
  color: number;
  iconPath?: string;
};

export type KillConsoleRowLayout = KillConsoleRow & {
  fontSize: number;
  textRightX: number;
  textY: number;
  iconX: number;
  iconY: number;
};

export type KillBigMessage = {
  text: string;
  color: number;
  remainingTicks: number;
};

export type KillMultikillState = {
  count: number;
  remainingTicks: number;
};

export type KillPresentationState = {
  rows: KillConsoleRow[];
  consoleScrollTick: number;
  bigMessage?: KillBigMessage;
  multikills: Record<string, KillMultikillState>;
};

export function createKillPresentationState(): KillPresentationState {
  return {
    rows: [],
    consoleScrollTick: 0,
    multikills: {},
  };
}

/**
 * Maps the port's stock zero-based weapon index to the original kill-console
 * bitmap. Special bullet styles take precedence, matching KillBullet's source
 * overrides in NetworkServerSprite.pas.
 */
export function killConsoleIconPath(
  identity: KillWeaponIdentity,
): string | undefined {
  switch (identity.bulletStyle) {
    case 2:
      return `${INTERFACE_ROOT}/nade.png`;
    case 5:
      return `${INTERFACE_ROOT}/guns/flamer.png`;
    case 6:
      return `${INTERFACE_ROOT}/guns/fist.png`;
    case 7:
    case 8:
      return `${INTERFACE_ROOT}/guns/bow.png`;
    case 10:
      return `${INTERFACE_ROOT}/cluster-nade.png`;
    case 12:
      return `${INTERFACE_ROOT}/guns/law.png`;
    case 13:
      return `${INTERFACE_ROOT}/guns/knife.png`;
    case 14:
      return `${INTERFACE_ROOT}/guns/m2.png`;
  }

  if (identity.weaponName) {
    const path = STOCK_WEAPON_ICON_BY_NAME[identity.weaponName.trim().toLowerCase()];
    if (path) {
      return path;
    }
  }

  if (
    identity.weaponIndex !== undefined &&
    Number.isInteger(identity.weaponIndex) &&
    identity.weaponIndex >= 0
  ) {
    return STOCK_WEAPON_ICON_PATHS[identity.weaponIndex];
  }
  return undefined;
}

export function killConsoleRowsForDeath(
  death: KillPresentationDeath,
): KillConsoleRow[] {
  const killer = {
    text: `${death.killerName} (${death.killerKills})`,
    color:
      death.killerId === death.victimId
        ? SPECTATOR_D_MESSAGE_COLOR
        : KILLER_MESSAGE_COLORS[death.killerTeam],
    ...(killConsoleIconPath(death) === undefined
      ? {}
      : { iconPath: killConsoleIconPath(death) }),
  };

  if (death.killerId === death.victimId) {
    return [killer];
  }
  return [
    killer,
    {
      text: death.victimName,
      color: DEATH_MESSAGE_COLORS[death.victimTeam],
    },
  ];
}

/** Source coordinates for rendering the current rows in canonical 480p space. */
export function layoutKillConsoleRows(
  rows: readonly KillConsoleRow[],
  gameWidth = 640,
): KillConsoleRowLayout[] {
  if (!Number.isFinite(gameWidth) || gameWidth <= 0) {
    throw new RangeError(`Kill-console game width must be positive; received ${gameWidth}`);
  }
  const xScale = gameWidth / 640;
  let separateHeight = 0;
  return rows.map((row, index) => {
    if (row.iconPath) {
      separateHeight += KILL_CONSOLE_SEPARATE_HEIGHT;
    }
    return {
      ...row,
      fontSize:
        row.text.length > 14
          ? KILL_CONSOLE_SMALL_FONT_SIZE
          : KILL_CONSOLE_FONT_SIZE,
      textRightX: KILL_CONSOLE_TEXT_RIGHT_X * xScale,
      textY: KILL_CONSOLE_TEXT_Y + index * KILL_CONSOLE_ROW_STEP + separateHeight,
      iconX: KILL_CONSOLE_ICON_X * xScale,
      iconY: KILL_CONSOLE_ICON_Y + index * KILL_CONSOLE_ROW_STEP + separateHeight,
    };
  });
}

export function recordKillPresentationDeath(
  state: KillPresentationState,
  death: KillPresentationDeath,
  localPlayerId: string | undefined,
): KillPresentationState {
  let rows = [...state.rows];
  for (const row of killConsoleRowsForDeath(death)) {
    rows.push(row);
    // ConsoleNum calls ScrollConsole as soon as Count equals CountMax. The
    // source cvar says 15, so the largest stable row count is fourteen.
    if (rows.length === KILL_CONSOLE_COUNT_MAX) {
      rows.shift();
    }
  }

  const multikills = cloneMultikills(state.multikills);
  let killerMultikills = multikills[death.killerId];
  if (death.killerId !== death.victimId) {
    killerMultikills = {
      count: (killerMultikills?.count ?? 0) + 1,
      remainingTicks: MULTIKILL_INTERVAL_TICKS,
    };
    multikills[death.killerId] = killerMultikills;
  }

  let bigMessage = state.bigMessage ? { ...state.bigMessage } : undefined;
  if (death.victimId === localPlayerId) {
    bigMessage = makeBigMessage(`Killed by ${death.killerName}`, DIE_MESSAGE_COLOR);
  }
  if (death.killerId === localPlayerId) {
    bigMessage = makeBigMessage(`You killed ${death.victimName}`, KILL_MESSAGE_COLOR);
    if (killerMultikills && killerMultikills.count > 1) {
      bigMessage = makeBigMessage(
        multikillMessage(killerMultikills.count),
        KILL_MESSAGE_COLOR,
      );
    }
  }
  // ClientHandleSpriteDeath makes the calls above first, then overwrites slot
  // one a final time for a self-kill.
  if (death.killerId === localPlayerId && death.victimId === localPlayerId) {
    bigMessage = makeBigMessage("You killed yourself", DIE_MESSAGE_COLOR);
  }

  return {
    rows,
    consoleScrollTick: -KILL_CONSOLE_NEW_MESSAGE_WAIT_TICKS,
    ...(bigMessage ? { bigMessage } : {}),
    multikills,
  };
}

/** Advances all presentation state by one native 60 Hz game tick. */
export function tickKillPresentation(
  state: KillPresentationState,
): KillPresentationState {
  let rows = [...state.rows];
  let consoleScrollTick = state.consoleScrollTick + 1;
  if (consoleScrollTick === KILL_CONSOLE_SCROLL_TICKS) {
    rows.shift();
    consoleScrollTick = 0;
    // The source checks the newest remaining row. A normal two-row kill ends
    // with an iconless victim, so both oldest rows scroll on the same tick.
    if (rows.length > 0 && rows.at(-1)?.iconPath === undefined) {
      rows.shift();
    }
  }

  const multikills = cloneMultikills(state.multikills);
  for (const [playerId, multikill] of Object.entries(multikills)) {
    if (multikill.remainingTicks > -1) {
      multikill.remainingTicks -= 1;
    } else {
      delete multikills[playerId];
    }
  }

  const bigMessage = state.bigMessage && state.bigMessage.remainingTicks > 1
    ? { ...state.bigMessage, remainingTicks: state.bigMessage.remainingTicks - 1 }
    : undefined;

  return {
    rows,
    consoleScrollTick,
    ...(bigMessage ? { bigMessage } : {}),
    multikills,
  };
}

export function bigMessageAlpha(message: KillBigMessage | undefined): number {
  if (!message || message.remainingTicks <= 0) {
    return 0;
  }
  const sourceAlpha = message.color >>> 24 || 255;
  return Math.max(
    0,
    Math.min(3 * message.remainingTicks + 25, sourceAlpha),
  );
}

export function multikillMessage(count: number): string {
  const messages: Readonly<Record<number, string>> = {
    2: "DOUBLE KILL",
    3: "TRIPLE KILL",
    4: "MULTI KILL",
    5: "MULTI KILL X2",
    6: "SERIAL KILL",
    7: "INSANE KILLS",
    8: "GIMME MORE!",
    9: "MASTA KILLA!",
    10: "MASTA KILLA!",
    11: "MASTA KILLA!",
    12: "STOP IT!!!!",
    13: "MERCY!!!!!!!!!!",
    14: "CHEATER!!!!!!!!",
    15: "Phased-plasma rifle in the forty watt range",
    16: "Hey, just what you see, pal",
    17: "just what you see, pal...",
  };
  return messages[count] ?? messages[9];
}

/** Converts a source $AARRGGBB constant to a Canvas-compatible CSS color. */
export function sourceColorCss(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`;
}

function makeBigMessage(text: string, color: number): KillBigMessage {
  return {
    text,
    color,
    remainingTicks: KILL_MESSAGE_WAIT_TICKS,
  };
}

function cloneMultikills(
  multikills: Readonly<Record<string, KillMultikillState>>,
): Record<string, KillMultikillState> {
  return Object.fromEntries(
    Object.entries(multikills).map(([playerId, multikill]) => [
      playerId,
      { ...multikill },
    ]),
  );
}
