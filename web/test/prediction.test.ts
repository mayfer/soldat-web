import { describe, expect, test } from "bun:test";
import { parsePmsMap } from "../src/shared/pms";
import {
  MAX_PENDING_INPUTS,
  PREDICTION_TICK_SECONDS,
  VISUAL_CORRECTION_HALF_LIFE_SECONDS,
  VISUAL_CORRECTION_SNAP_DISTANCE,
  decayVisualCorrection,
  interpolateCollisionResolvedPlayerPosition,
  preserveReconciledVisualPosition,
  recordPendingInput,
  replayUnacknowledgedInputs,
} from "../src/shared/prediction";
import {
  createEmptyInput,
  createPlayer,
  extrapolatePlayerEulerPosition,
  stepPlayer,
  type InputState,
} from "../src/shared/sim";

const map = parsePmsMap(
  await Bun.file("../soldat-base-master/shared/maps/ctf_B2b.pms").arrayBuffer(),
);

describe("acknowledged-input prediction", () => {
  test("interpolates toward the collision-resolved endpoint at a map seam", () => {
    const player = createPlayer("local", "Local", "#fff", map);
    Object.assign(player, {
      x: 1611.36279296875,
      y: 633.8626098632812,
      vx: 0,
      vy: 7.092359662055969,
      forceX: 0,
      forceY: 0,
      onGround: false,
      legsAnimation: "fall",
      legsFrame: 7,
      legsFrameTick: 0,
      simulationAccumulator: 0,
    });
    player.input = createEmptyInput();

    const before = structuredClone(player);
    const expectedNext = structuredClone(player);
    stepPlayer(expectedNext, map, PREDICTION_TICK_SECONDS);
    const rawEuler = extrapolatePlayerEulerPosition(player, 1);
    const resolved = interpolateCollisionResolvedPlayerPosition(player, map, 1);
    const halfway = interpolateCollisionResolvedPlayerPosition(player, map, 0.5);

    expect(resolved).toEqual({ x: expectedNext.x, y: expectedNext.y });
    expect(halfway.x).toBeCloseTo((player.x + expectedNext.x) / 2, 12);
    expect(halfway.y).toBeCloseTo((player.y + expectedNext.y) / 2, 12);
    expect(Math.hypot(rawEuler.x - resolved.x, rawEuler.y - resolved.y)).toBeGreaterThan(0.9);
    expect(player).toEqual(before);
  });

  test("rebuilds from authoritative state and replays only newer input ticks", () => {
    const authoritative = createPlayer("local", "Local", "#fff", map);
    // Keep this fixture in empty air but inside Soldat's native sector-world
    // respawn boundary. Crossing that boundary intentionally respawns at a
    // random active spawnpoint, which would make the replay comparison random.
    authoritative.x = 0;
    authoritative.y = -2_000;
    authoritative.vx = 0;
    authoritative.vy = 0;
    authoritative.forceX = 0.125;
    authoritative.forceY = -0.25;
    authoritative.simulationAccumulator = 0;
    authoritative.simulationTick = 100;

    const samples = [9, 10, 11, 12].map((seq) => ({
      ...createEmptyInput(),
      seq,
      right: seq === 11,
      left: seq === 12,
      aimX: authoritative.x + 100,
      aimY: authoritative.y,
    }));
    const expected = structuredClone(authoritative);
    for (const sample of samples.slice(2)) {
      expected.input = { ...sample };
      stepPlayer(expected, map, 1 / 60);
    }

    const remaining = replayUnacknowledgedInputs(authoritative, map, samples, 10);
    expect(remaining.map((sample) => sample.seq)).toEqual([11, 12]);
    expect(authoritative).toEqual(expected);
  });

  test("bounds an offline prediction journal without mutating input objects", () => {
    let pending: InputState[] = [];
    const first = { ...createEmptyInput(), seq: 1 };
    pending = recordPendingInput(pending, first);
    first.left = true;
    for (let seq = 2; seq <= MAX_PENDING_INPUTS + 5; seq += 1) {
      pending = recordPendingInput(pending, { ...createEmptyInput(), seq });
    }
    expect(pending).toHaveLength(MAX_PENDING_INPUTS);
    expect(pending[0].seq).toBe(6);
    expect(pending.some((sample) => sample.left)).toBe(false);
  });

  test("does not move a dead authoritative player while journaling inputs", () => {
    const dead = createPlayer("dead", "Dead", "#fff", map);
    dead.health = 0;
    dead.x = 12;
    dead.y = 34;
    const sample = { ...createEmptyInput(), seq: 2, right: true };

    const remaining = replayUnacknowledgedInputs(dead, map, [sample], 1);

    expect(remaining).toEqual([sample]);
    expect({ x: dead.x, y: dead.y, simulationTick: dead.simulationTick }).toEqual({
      x: 12,
      y: 34,
      simulationTick: 0,
    });
  });

  test("preserves the exact position that was actually rendered", () => {
    const correction = preserveReconciledVisualPosition(
      { x: 112, y: 44 },
      { x: 106, y: 47 },
    );

    expect(correction).toEqual({ x: 6, y: -3 });
    expect(106 + correction.x).toBe(112);
    expect(47 + correction.y).toBe(44);
  });

  test("preserves every non-teleport correction without a partial snap", () => {
    const rendered = { x: VISUAL_CORRECTION_SNAP_DISTANCE - 0.01, y: 0 };
    const reconciled = { x: 0, y: 0 };
    const correction = preserveReconciledVisualPosition(rendered, reconciled);

    expect(correction).toEqual(rendered);
    expect(reconciled.x + correction.x).toBe(rendered.x);
    expect(reconciled.y + correction.y).toBe(rendered.y);
  });

  test("snaps teleports, forced lifecycle changes, and invalid state", () => {
    expect(
      preserveReconciledVisualPosition(
        { x: 100, y: 0 },
        { x: 0, y: 0 },
      ),
    ).toEqual({ x: 0, y: 0 });

    expect(
      preserveReconciledVisualPosition(
        { x: 10, y: 0 },
        { x: 9, y: 0 },
        true,
      ),
    ).toEqual({ x: 0, y: 0 });
    expect(
      preserveReconciledVisualPosition(
        { x: Number.NaN, y: 0 },
        { x: 0, y: 0 },
      ),
    ).toEqual({ x: 0, y: 0 });
  });

  test("does not expose repeated 20 Hz acknowledgement-phase jitter as snaps", () => {
    const renderedPositions = [
      { x: 101.25, y: 49.8 },
      { x: 104.7, y: 49.2 },
      { x: 108.4, y: 48.65 },
      { x: 112.1, y: 48.05 },
    ];
    const reconciledPositions = [
      { x: 99.9, y: 50.1 },
      { x: 106.05, y: 48.9 },
      { x: 107.1, y: 49.05 },
      { x: 113.45, y: 47.75 },
    ];

    for (let index = 0; index < renderedPositions.length; index += 1) {
      const rendered = renderedPositions[index];
      const reconciled = reconciledPositions[index];
      const correction = preserveReconciledVisualPosition(rendered, reconciled);
      expect(reconciled.x + correction.x).toBeCloseTo(rendered.x, 12);
      expect(reconciled.y + correction.y).toBeCloseTo(rendered.y, 12);
    }
  });

  test("decays exactly by half over the visual correction half-life", () => {
    expect(
      decayVisualCorrection(
        { x: 12, y: -8 },
        VISUAL_CORRECTION_HALF_LIFE_SECONDS,
      ),
    ).toEqual({ x: 6, y: -4 });
  });

  test("decay is deterministic under uneven render-frame timing", () => {
    let correction = { x: 12, y: -8 };
    for (const dt of [0.005, 0.028, 0.011, 0.006]) {
      correction = decayVisualCorrection(correction, dt);
    }
    expect(correction.x).toBeCloseTo(6, 12);
    expect(correction.y).toBeCloseTo(-4, 12);
  });
});
