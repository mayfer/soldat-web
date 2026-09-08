import { describe, expect, test } from "bun:test";
import {
  InputClock, INPUT_TICK_MS, MAX_QUEUED_INPUTS, PlayerInputQueue, inputMessageWithHistory,
} from "../src/shared/inputStream";
import { parseClientMessage } from "../src/shared/protocol";
import { createEmptyInput } from "../src/shared/sim";
import { encodeDatagramMessage, SAFE_DATAGRAM_PAYLOAD_BYTES } from "../src/shared/wire";

describe("movement input clock", () => {
  test("runs exactly 600 ticks in ten seconds across timer and render cadences", () => {
    for (const interval of [4, 16, 1000 / 60, 1000 / 144, 23]) {
      const clock = new InputClock();
      clock.reset(0);
      const ticks: number[] = [];
      for (let frame = 1; frame * interval < 10_000; frame++) {
        const now = frame * interval;
        clock.advance(now, (at) => ticks.push(at));
        // A render callback can pump the same clock as the timer.
        clock.advance(now, (at) => ticks.push(at));
      }
      clock.advance(10_000, (at) => ticks.push(at));
      expect(ticks).toHaveLength(600);
      for (let tick = 0; tick < ticks.length; tick++) {
        expect(ticks[tick]).toBeCloseTo((tick + 1) * INPUT_TICK_MS, 6);
      }
    }
  });

  test("catches a late wakeup without shifting subsequent tick deadlines", () => {
    const clock = new InputClock();
    clock.reset(100);
    const ticks: number[] = [];
    clock.advance(140, (at) => ticks.push(at));
    clock.advance(150, (at) => ticks.push(at));
    expect(ticks).toHaveLength(3);
    expect(ticks[0]).toBeCloseTo(100 + INPUT_TICK_MS, 8);
    expect(ticks[2]).toBeCloseTo(150, 8);
  });

  test("bounds catchup after a suspended tab and resets when reconnecting", () => {
    const clock = new InputClock();
    clock.reset(0);
    const ticks: number[] = [];
    clock.advance(60_000, (at) => ticks.push(at));
    expect(ticks).toHaveLength(MAX_QUEUED_INPUTS);
    expect(ticks.at(-1)).toBe(60_000);
    clock.reset(70_000);
    clock.advance(70_001, (at) => ticks.push(at));
    expect(ticks).toHaveLength(MAX_QUEUED_INPUTS);
  });
});

describe("movement input stream", () => {
  test("recovers a lost release and its following press in order, without duplicates", () => {
    const queue = new PlayerInputQueue();
    const held = { ...createEmptyInput(), seq: 10, right: true, jump: true };
    const release = { ...held, seq: 11, jump: false };
    const press = { ...held, seq: 12 };
    const packet = inputMessageWithHistory(press, [held, release]);
    const parsed = parseClientMessage(JSON.parse(JSON.stringify(packet)));
    expect(parsed?.type).toBe("input");
    if (parsed?.type !== "input") throw new Error("Invalid input packet");
    for (const sample of [...(parsed.previousInputs ?? []), parsed.input]) queue.push(sample, 10);
    // Duplicate/reordered delivery cannot overwrite accepted samples.
    expect(queue.push({ ...press, jump: false }, 10)).toBe(false);
    expect(queue.push(release, 10)).toBe(false);
    expect(queue.shift()).toEqual(release);
    expect(queue.shift()).toEqual(press);
    expect(queue.shift()).toBeUndefined();
  });

  test("bounds stale bursts and never manufactures extra simulation ticks", () => {
    const queue = new PlayerInputQueue();
    const input = createEmptyInput();
    for (let seq = 1; seq <= 100; seq++) queue.push({ ...input, seq }, 0);
    const received = [];
    for (let next = queue.shift(); next; next = queue.shift()) received.push(next.seq);
    expect(received).toEqual(Array.from({ length: MAX_QUEUED_INPUTS }, (_, i) => 93 + i));
    expect(queue.push({ ...input, seq: 100 }, 100)).toBe(false);
    expect(queue.push({ ...input, seq: 102 }, 100)).toBe(true);
    // A loss beyond the redundant history must not block waiting for seq 101.
    expect(queue.shift()?.seq).toBe(102);
  });

  test("keeps recent history within a QUIC payload, including knife launch fields", () => {
    const input = {
      ...createEmptyInput(), seq: 1000, fireId: 1000, throwId: 1000,
      throwLaunchX: Math.fround(123.123456789), throwLaunchY: Math.fround(-45.987654321),
      throwVelocityX: Math.fround(7.2), throwVelocityY: Math.fround(-5.4),
    };
    const history = [998, 999].map((seq) => ({ ...input, seq }));
    const packet = inputMessageWithHistory(input, history);
    expect(encodeDatagramMessage(packet).byteLength).toBeLessThanOrEqual(SAFE_DATAGRAM_PAYLOAD_BYTES);
    expect(packet.previousInputs?.at(-1)?.seq).toBe(999);
    expect(history).toHaveLength(2);
    const single = inputMessageWithHistory(input, history, encodeDatagramMessage({ type: "input", input }).byteLength);
    expect(single.previousInputs).toBeUndefined();
    expect(single.input).toBe(input);
  });

  test("validates all historical samples and rejects oversized or unordered histories", () => {
    const input = { ...createEmptyInput(), seq: 4 };
    const one = { ...input, seq: 1 };
    for (const previousInputs of [null, {}, [one, one], [{ ...one, jump: 1 }], [input],
      [one, { ...one, seq: 2 }, { ...one, seq: 3 }], [{ ...one, seq: 3 }, one]]) {
      expect(parseClientMessage({ type: "input", input, previousInputs })).toBeUndefined();
    }
  });
});
