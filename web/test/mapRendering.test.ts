import { describe, expect, test } from "bun:test";
import {
  soldatBackgroundColorAt,
  soldatBackgroundExtent,
} from "../src/shared/mapRendering";

describe("OpenSoldat map background", () => {
  const map = {
    backgroundTop: { r: 10, g: 20, b: 30, a: 12 },
    backgroundBottom: { r: 110, g: 220, b: 230, a: 44 },
    sectorsDivision: 100,
  };

  test("uses the native sector-derived world extent", () => {
    expect(soldatBackgroundExtent(100, 480)).toBe(2500);
    expect(soldatBackgroundExtent(1, 480)).toBe(250);
  });

  test("anchors interpolation in world space and forces opaque endpoints", () => {
    expect(soldatBackgroundColorAt(map, -2500, 480)).toEqual({
      r: 10,
      g: 20,
      b: 30,
      a: 255,
    });
    expect(soldatBackgroundColorAt(map, 0, 480)).toEqual({
      r: 60,
      g: 120,
      b: 130,
      a: 255,
    });
    expect(soldatBackgroundColorAt(map, 2500, 480)).toEqual({
      r: 110,
      g: 220,
      b: 230,
      a: 255,
    });
  });
});
