import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INTERFACE_ASSETS,
  SOLDAT_INTERFACE_CURSOR_IMAGE_SCALE,
  SOLDAT_INTERFACE_DEFAULT_IMAGE_SCALE,
  createDefaultInterfaceLayout,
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
