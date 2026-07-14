import type { PmsMap, Rgba } from "./pms";

const MAX_SECTOR = 25;

/** World-space background extent from client/MapGraphics.pas:647-675. */
export function soldatBackgroundExtent(
  sectorsDivision: number,
  gameHeight: number,
): number {
  return MAX_SECTOR * Math.max(sectorsDivision, Math.ceil(0.5 * gameHeight / MAX_SECTOR));
}

export function soldatBackgroundColorAt(
  map: Pick<PmsMap, "backgroundTop" | "backgroundBottom" | "sectorsDivision">,
  worldY: number,
  gameHeight: number,
): Rgba {
  const extent = soldatBackgroundExtent(map.sectorsDivision, gameHeight);
  const amount = Math.max(0, Math.min(1, (worldY + extent) / (2 * extent)));
  return {
    r: channel(map.backgroundTop.r, map.backgroundBottom.r, amount),
    g: channel(map.backgroundTop.g, map.backgroundBottom.g, amount),
    b: channel(map.backgroundTop.b, map.backgroundBottom.b, amount),
    a: 255,
  };
}

function channel(top: number, bottom: number, amount: number): number {
  return Math.round(top + (bottom - top) * amount);
}
