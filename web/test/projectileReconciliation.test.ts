import { describe, expect, test } from "bun:test";
import type { SnapshotProjectile } from "../src/shared/protocol";
import {
  applyProjectileVisualCorrection,
  decayProjectileVisualCorrection,
  matchesProjectileTermination,
  nextAuthoritativeFireId,
  projectilePredictionKey,
  projectileVisualCorrection,
  schedulePredictedFire,
} from "../src/shared/projectileReconciliation";

describe("predicted projectile reconciliation", () => {
  test("matches by stable fire and pellet identity regardless of trajectory error", () => {
    const predicted = projectile({ id: -1, x: 500, y: -300 });
    const authoritative = projectile({ id: 42, x: 30, y: 80 });

    expect(projectilePredictionKey(predicted)).toBe(
      projectilePredictionKey(authoritative),
    );
    expect(
      projectilePredictionKey({ ...authoritative, pelletIndex: 1 }),
    ).not.toBe(projectilePredictionKey(predicted));
  });

  test("retires a local knife from a reliable pre-snapshot terminal identity", () => {
    const predicted = projectile({
      ownerId: "local-owner",
      fireId: 81,
      bulletStyle: 13,
      weaponName: "Combat Knife",
    });
    const terminal = {
      id: 1,
      kind: "projectileTerminate" as const,
      x: 20,
      y: 30,
      playerId: "local-owner",
      fireId: 81,
      bulletStyle: 13,
    };

    expect(matchesProjectileTermination(predicted, terminal)).toBe(true);
    expect(matchesProjectileTermination(
      predicted,
      { ...terminal, fireId: 82 },
    )).toBe(false);
    expect(matchesProjectileTermination(
      predicted,
      { ...terminal, playerId: "someone-else" },
    )).toBe(false);
  });

  test("starts on the predicted visual and halves correction smoothly", () => {
    const predicted = projectile({
      id: -1,
      x: 150,
      y: 60,
      previousX: 140,
      previousY: 58,
    });
    const authoritative = projectile({
      id: 42,
      x: 110,
      y: 40,
      previousX: 102,
      previousY: 39,
    });
    const correction = projectileVisualCorrection(predicted, authoritative);

    expect(applyProjectileVisualCorrection(authoritative, correction)).toMatchObject({
      x: predicted.x,
      y: predicted.y,
      previousX: predicted.previousX,
      previousY: predicted.previousY,
    });

    const halfway = decayProjectileVisualCorrection(correction, 0.06);
    expect(halfway.x).toBeCloseTo(correction.x / 2, 10);
    expect(halfway.y).toBeCloseTo(correction.y / 2, 10);
  });

  test("recovers every cumulative shot identity after dropped input datagrams", () => {
    expect(nextAuthoritativeFireId(9, 6)).toBe(7);
    expect(nextAuthoritativeFireId(9, 7)).toBe(8);
    expect(nextAuthoritativeFireId(9, 8)).toBe(9);
    expect(nextAuthoritativeFireId(9, 9)).toBeUndefined();
  });

  test("does not let 20 Hz snapshots rewind automatic-fire cadence", () => {
    const interval = 10 / 60;
    const firstDeadline = schedulePredictedFire(1_000, 0, interval)!;
    expect(firstDeadline).toBeCloseTo(1_166.6666667, 5);
    expect(schedulePredictedFire(1_050, firstDeadline, interval)).toBeUndefined();
    expect(schedulePredictedFire(1_100, firstDeadline, interval)).toBeUndefined();
    expect(schedulePredictedFire(1_150, firstDeadline, interval)).toBeUndefined();
    expect(schedulePredictedFire(1_167, firstDeadline, interval)).toBeGreaterThan(1_300);
  });
});

function projectile(overrides: Partial<SnapshotProjectile>): SnapshotProjectile {
  return {
    id: 1,
    ownerId: "owner",
    fireId: 17,
    pelletIndex: 0,
    x: 0,
    y: 0,
    previousX: -1,
    previousY: 0,
    timeoutTicks: 420,
    radius: 2,
    weaponIndex: 6,
    weaponName: "M79",
    bulletStyle: 4,
    color: "#ffb14a",
    ...overrides,
  };
}
