import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INTERFACE_ASSETS,
  SOLDAT_INTERFACE_CURSOR_IMAGE_SCALE,
  SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE,
  createDefaultInterfaceLayout,
  createDefaultTeamBoxLayout,
  defaultInterfaceBarCrop,
  defaultInterfaceTextureScale,
} from "../src/shared/interfaceLayout";

describe("default Soldat interface layout", () => {
  test("matches the canonical 640x480 anchors", () => {
    expect(createDefaultInterfaceLayout()).toEqual({
      width: 640,
      height: 480,
      xScale: 1,
      healthIcon: { x: 5, y: 439 },
      healthBar: { x: 45, y: 449 },
      ammoIcon: { x: 275, y: 439 },
      ammoBar: { x: 352, y: 449 },
      fireBarBackground: { x: 402, y: 464 },
      fireBar: { x: 409, y: 464 },
      jetIcon: { x: 480, y: 439 },
      jetBar: { x: 520, y: 449 },
      bulletsText: { x: 348, y: 451 },
      weaponText: { x: 285, y: 454 },
      respawnBack: { x: 180, y: 1, width: 300, height: 22 },
      respawnText: { x: 200, y: 4 },
    });
  });

  test("applies the source widescreen reference-anchor rule without scaling offsets", () => {
    const layout = createDefaultInterfaceLayout(800);
    expect(layout.xScale).toBe(1.25);
    expect(layout.healthIcon.x).toBe(6.25);
    expect(layout.healthBar.x).toBe(46.25);
    expect(layout.ammoIcon.x).toBe(343.75);
    expect(layout.ammoBar.x).toBe(420.75);
    expect(layout.jetIcon.x).toBe(600);
    expect(layout.jetBar.x).toBe(640);
  });

  test("uses mod.ini DefaultScale and its cursor override", () => {
    expect(SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE).toBe(4.5);
    expect(SOLDAT_INTERFACE_CURSOR_IMAGE_SCALE).toBe(10);
    expect(defaultInterfaceTextureScale(DEFAULT_INTERFACE_ASSETS.health)).toBeCloseTo(1 / 4.5, 12);
    expect(defaultInterfaceTextureScale(DEFAULT_INTERFACE_ASSETS.cursor)).toBe(0.1);
    expect(defaultInterfaceTextureScale(DEFAULT_INTERFACE_ASSETS.noFlag)).toBeCloseTo(1 / 4.5, 12);
  });

  test("matches the native two-team CTF, INF, and HTF team box", () => {
    expect(createDefaultTeamBoxLayout()).toEqual({
      teamCount: 2,
      xScale: 1,
      background: { x: 575, y: 330, width: 57, height: 88 },
      scoreOrigin: { x: 577, y: 355 },
      scoreSpacing: 40,
      scoreRows: [
        { x: 577, y: 355 },
        { x: 577, y: 395 },
      ],
      alphaFlagAway: { x: 579, y: 335 },
      bravoFlagAway: { x: 610, y: 335 },
      centeredFlag: { x: 594, y: 333 },
      flagIconSize: 16,
    });
  });

  test("matches the native four-row TeamMatch spacing", () => {
    const layout = createDefaultTeamBoxLayout(640, 4);
    expect(layout.scoreOrigin).toEqual({ x: 577, y: 330 });
    expect(layout.scoreSpacing).toBe(24);
    expect(layout.scoreRows).toEqual([
      { x: 577, y: 330 },
      { x: 577, y: 354 },
      { x: 577, y: 378 },
      { x: 577, y: 402 },
    ]);
  });

  test("preserves the source's mixed widescreen scaling rules", () => {
    const layout = createDefaultTeamBoxLayout(800);
    expect(layout.background.x).toBe(718.75);
    expect(layout.scoreOrigin.x).toBe(720.75);
    expect(layout.alphaFlagAway.x).toBe(723.75);
    // Native adds this 31-unit separation after scaling the first flag anchor.
    expect(layout.bravoFlagAway.x).toBe(754.75);
    expect(layout.centeredFlag.x).toBe(742.5);
    expect(layout.background.width).toBe(57);
  });

  test("matches RenderBar source cropping and clamps progress", () => {
    expect(defaultInterfaceBarCrop(518, 95, 0.25)).toEqual({
      sourceX: 0,
      sourceY: 0,
      sourceWidth: 129.5,
      sourceHeight: 95,
    });
    expect(defaultInterfaceBarCrop(257, 72, 0.25, false)).toEqual({
      sourceX: 192.75,
      sourceY: 0,
      sourceWidth: 64.25,
      sourceHeight: 72,
    });
    expect(defaultInterfaceBarCrop(518, 95, 2).sourceWidth).toBe(518);
    expect(defaultInterfaceBarCrop(518, 95, -1).sourceWidth).toBe(0);
  });
});
