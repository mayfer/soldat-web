import { expect, test, describe } from "bun:test";
import { parsePoObject, parsePoaAnimation } from "../src/shared/po";

const ROOT = `${import.meta.dir}/../..`;

describe("Soldat PO/POA parsers", () => {
  test("loads the official gostek skeleton object", async () => {
    const text = await Bun.file(`${ROOT}/soldat-base-master/shared/objects/gostek.po`).text();
    const object = parsePoObject(text);
    expect(object.points).toHaveLength(24);
    expect(object.constraints).toHaveLength(30);
    expect(object.points[0].x).toBeCloseTo(-2.5, 5);
    expect(object.points[0].y).toBeCloseTo(0, 5);
  });

  test("loads the official standing animation frames", async () => {
    const text = await Bun.file(`${ROOT}/soldat-base-master/shared/anims/stoi.poa`).text();
    const animation = parsePoaAnimation(text);
    expect(animation.frames).toHaveLength(17);
    expect(animation.frames.every((frame) => frame.filter(Boolean).length === 20)).toBe(true);
    expect(animation.frames[0][0]?.x).toBeCloseTo(-4.12622, 5);
    expect(animation.frames[0][0]?.y).toBeCloseTo(0.05546, 5);
  });
});
