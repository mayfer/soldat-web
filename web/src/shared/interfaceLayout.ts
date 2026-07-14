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
} as const;

export const DEFAULT_INTERFACE_ASSET_PATHS = Object.values(DEFAULT_INTERFACE_ASSETS);

export type InterfacePoint = { x: number; y: number };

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
  if (!Number.isFinite(gameWidth) || gameWidth <= 0) {
    throw new RangeError(`Interface width must be positive; received ${gameWidth}`);
  }
  const xScale = gameWidth / SOLDAT_INTERFACE_WIDTH;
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
