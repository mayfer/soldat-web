export const SOLDAT_INTERFACE_WIDTH = 640;
export const SOLDAT_INTERFACE_HEIGHT = 480;
export const SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE = 4.5;
export const SOLDAT_INTERFACE_CURSOR_IMAGE_SCALE = 10;

export const DEFAULT_INTERFACE_ASSETS = {
  health: "/assets/shared/interface-gfx/health.png",
  ammo: "/assets/shared/interface-gfx/ammo.png",
  jet: "/assets/shared/interface-gfx/jet.png",
  healthBar: "/assets/shared/interface-gfx/health-bar.png",
  jetBar: "/assets/shared/interface-gfx/jet-bar.png",
  reloadBar: "/assets/shared/interface-gfx/reload-bar.png",
  fireBar: "/assets/shared/interface-gfx/fire-bar.png",
  fireBarBackground: "/assets/shared/interface-gfx/fire-bar-r.png",
  cursor: "/assets/shared/interface-gfx/cursor.png",
  back: "/assets/shared/interface-gfx/back.png",
  noFlag: "/assets/shared/interface-gfx/noflag.png",
} as const;

export const DEFAULT_INTERFACE_ASSET_PATHS = Object.values(DEFAULT_INTERFACE_ASSETS);

export type InterfacePoint = { x: number; y: number };
export type InterfaceRect = InterfacePoint & { width: number; height: number };

export type TeamScoreCount = 2 | 4;

export type DefaultTeamBoxLayout = {
  teamCount: TeamScoreCount;
  xScale: number;
  background: InterfaceRect;
  scoreOrigin: InterfacePoint;
  scoreSpacing: number;
  scoreRows: InterfacePoint[];
  /** CTF red no-flag icon. */
  alphaFlagAway: InterfacePoint;
  /** CTF blue no-flag icon. */
  bravoFlagAway: InterfacePoint;
  /** Shared centered icon anchor used by INF and HTF. */
  centeredFlag: InterfacePoint;
  flagIconSize: 16;
};

export type DefaultInterfaceLayout = {
  width: number;
  height: typeof SOLDAT_INTERFACE_HEIGHT;
  xScale: number;
  healthIcon: InterfacePoint;
  healthBar: InterfacePoint;
  ammoIcon: InterfacePoint;
  ammoBar: InterfacePoint;
  fireBarBackground: InterfacePoint;
  fireBar: InterfacePoint;
  jetIcon: InterfacePoint;
  jetBar: InterfacePoint;
  bulletsText: InterfacePoint;
  weaponText: InterfacePoint;
  respawnBack: InterfacePoint & { width: number; height: number };
  respawnText: InterfacePoint;
};

/**
 * LoadDefaultInterfaceData plus the `_iscala.x` relative-anchor formulas from
 * InterfaceGraphics.pas. The canonical coordinate space remains 480 units
 * high; widescreen only changes reference-anchor X positions.
 */
export function createDefaultInterfaceLayout(gameWidth = SOLDAT_INTERFACE_WIDTH): DefaultInterfaceLayout {
  const xScale = defaultInterfaceXScale(gameWidth);
  const relative = (referenceX: number, x: number): number => referenceX * xScale + x - referenceX;

  return {
    width: gameWidth,
    height: SOLDAT_INTERFACE_HEIGHT,
    xScale,
    healthIcon: { x: 5 * xScale, y: 439 },
    healthBar: { x: relative(5, 45), y: 449 },
    ammoIcon: { x: 275 * xScale, y: 439 },
    ammoBar: { x: relative(275, 352), y: 449 },
    fireBarBackground: { x: relative(275, 402), y: 464 },
    fireBar: { x: relative(275, 409), y: 464 },
    jetIcon: { x: 480 * xScale, y: 439 },
    jetBar: { x: relative(480, 520), y: 449 },
    bulletsText: { x: relative(275, 348), y: 451 },
    weaponText: { x: relative(275, 285), y: 454 },
    respawnBack: { x: 180 * xScale, y: 1, width: 300, height: 22 },
    respawnText: { x: 200 * xScale, y: 4 },
  };
}

/**
 * Native default Team Box geometry from InterfaceGraphics.pas.
 *
 * Score rows are display slots for the already score-sorted teams: two rows
 * for CTF/INF/HTF and four for TeamMatch. Native widescreen scaling moves the
 * 575 anchor horizontally while keeping text offsets and row spacing fixed.
 */
export function createDefaultTeamBoxLayout(
  gameWidth = SOLDAT_INTERFACE_WIDTH,
  teamCount: TeamScoreCount = 2,
): DefaultTeamBoxLayout {
  const xScale = defaultInterfaceXScale(gameWidth);
  if (teamCount !== 2 && teamCount !== 4) {
    throw new RangeError(`Team score count must be 2 or 4; received ${teamCount}`);
  }

  const boxX = 575 * xScale;
  const boxY = 330;
  const scoreSpacing = teamCount === 4 ? 24 : 40;
  const scoreOrigin = {
    x: boxX + 2,
    y: boxY + (teamCount === 4 ? 0 : 25),
  };
  const alphaFlagAway = { x: (575 + 4) * xScale, y: boxY + 5 };

  return {
    teamCount,
    xScale,
    background: { x: boxX, y: boxY, width: 57, height: 88 },
    scoreOrigin,
    scoreSpacing,
    scoreRows: Array.from({ length: teamCount }, (_, index) => ({
      x: scoreOrigin.x,
      y: scoreOrigin.y + scoreSpacing * index,
    })),
    alphaFlagAway,
    // InterfaceGraphics first scales/pixel-aligns Alpha, then adds 31.
    bravoFlagAway: { x: alphaFlagAway.x + 31, y: alphaFlagAway.y },
    centeredFlag: { x: (575 + 19) * xScale, y: boxY + 3 },
    flagIconSize: 16,
  };
}

export function defaultInterfaceTextureScale(path: string): number {
  return path === DEFAULT_INTERFACE_ASSETS.cursor
    ? 1 / SOLDAT_INTERFACE_CURSOR_IMAGE_SCALE
    : 1 / SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE;
}

export type InterfaceBarCrop = {
  sourceX: number;
  sourceY: 0;
  sourceWidth: number;
  sourceHeight: number;
};

/** Horizontal branch of RenderBar, including its left/right source selection. */
export function defaultInterfaceBarCrop(
  sourceWidth: number,
  sourceHeight: number,
  progress: number,
  leftAligned = true,
): InterfaceBarCrop {
  if (sourceWidth < 0 || sourceHeight < 0) {
    throw new RangeError("Interface bar dimensions cannot be negative");
  }
  const amount = Math.max(0, Math.min(1, progress));
  return {
    sourceX: leftAligned ? 0 : sourceWidth * (1 - amount),
    sourceY: 0,
    sourceWidth: sourceWidth * amount,
    sourceHeight,
  };
}

function defaultInterfaceXScale(gameWidth: number): number {
  if (!Number.isFinite(gameWidth) || gameWidth <= 0) {
    throw new RangeError(`Interface width must be positive; received ${gameWidth}`);
  }
  return gameWidth / SOLDAT_INTERFACE_WIDTH;
}
