import { describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION, parseClientMessage } from "../src/shared/protocol";
import { createEmptyInput } from "../src/shared/sim";

describe("client packet validation", () => {
  test("accepts each valid packet family", () => {
    expect(
      parseClientMessage({ type: "hello", protocol: PROTOCOL_VERSION, name: "Player" }),
    ).toEqual({ type: "hello", protocol: PROTOCOL_VERSION, name: "Player" });
    expect(parseClientMessage({ type: "input", input: createEmptyInput() })).toEqual({
      type: "input",
      input: createEmptyInput(),
    });
    expect(parseClientMessage({ type: "respawn" })).toEqual({ type: "respawn" });
    expect(parseClientMessage({ type: "team", team: 2 })).toEqual({ type: "team", team: 2 });
  });

  test("rejects malformed and non-finite input instead of trusting JSON shapes", () => {
    const valid = createEmptyInput();
    const invalidPackets = [
      null,
      [],
      { type: "unknown" },
      { type: "hello", protocol: 1.5 },
      { type: "team", team: 5 },
      { type: "input", input: { ...valid, right: 1 } },
      { type: "input", input: { ...valid, seq: -1 } },
      { type: "input", input: { ...valid, aimX: Number.NaN } },
      { type: "input", input: { ...valid, aimY: Number.POSITIVE_INFINITY } },
    ];
    for (const packet of invalidPackets) {
      expect(parseClientMessage(packet)).toBeUndefined();
    }
  });

  test("bounds coordinates before they reach simulation math", () => {
    const parsed = parseClientMessage({
      type: "input",
      input: { ...createEmptyInput(), seq: 1, aimX: 1e12, aimY: -1e12 },
    });
    expect(parsed?.type).toBe("input");
    if (parsed?.type === "input") {
      expect(parsed.input.aimX).toBe(32_767);
      expect(parsed.input.aimY).toBe(-32_768);
    }
  });

  test("uses Pascal round-to-even for signed 16-bit aim fields", () => {
    const parsed = parseClientMessage({
      type: "input",
      input: { ...createEmptyInput(), seq: 1, aimX: 10.5, aimY: 11.5 },
    });
    expect(parsed?.type).toBe("input");
    if (parsed?.type === "input") {
      expect(parsed.input.aimX).toBe(10);
      expect(parsed.input.aimY).toBe(12);
    }
  });
});
