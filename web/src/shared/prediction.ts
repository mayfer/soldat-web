import type { PmsMap } from "./pms";
import {
  stepPlayer,
  type InputState,
  type SimPlayer,
  type StepPlayerOptions,
} from "./sim";

export const PREDICTION_TICK_SECONDS = 1 / 60;
export const MAX_PENDING_INPUTS = 240;
export const VISUAL_CORRECTION_HALF_LIFE_SECONDS = 0.05;
export const VISUAL_CORRECTION_SNAP_DISTANCE = 64;

export type VisualCorrection = { x: number; y: number };

/**
 * Interpolates toward the next collision-resolved Soldat tick. A raw Euler
 * projection can put the rendered player inside a slope between fixed ticks,
 * exposing the following map correction as apparent downhill motion.
 *
 * The speculative tick is isolated from authoritative prediction state. Only
 * its final position is used, so none of its side effects feed into gameplay.
 */
export function interpolateCollisionResolvedPlayerPosition(
  player: SimPlayer,
  map: PmsMap,
  tickFraction: number,
): { x: number; y: number } {
  const fraction = Math.min(1, Math.max(0, tickFraction));
  if (fraction === 0 || player.health <= 0) {
    return { x: player.x, y: player.y };
  }

  const next: SimPlayer = {
    ...player,
    ammoByWeapon: { ...player.ammoByWeapon },
    input: { ...player.input },
  };
  const respawned = stepPlayer(next, map, PREDICTION_TICK_SECONDS);
  if (respawned) {
    return { x: player.x, y: player.y };
  }

  return {
    x: player.x + (next.x - player.x) * fraction,
    y: player.y + (next.y - player.y) * fraction,
  };
}

/**
 * Adds an immutable input sample to the prediction journal. Four seconds is
 * enough to bridge normal packet loss without allowing an offline tab to grow
 * memory forever.
 */
export function recordPendingInput(
  pending: readonly InputState[],
  input: InputState,
): InputState[] {
  const next = [...pending, { ...input }];
  return next.length > MAX_PENDING_INPUTS
    ? next.slice(next.length - MAX_PENDING_INPUTS)
    : next;
}

/**
 * Starts from an authoritative snapshot state, discards every input the server
 * acknowledged, and deterministically replays the rest at Soldat's 60 Hz tick.
 */
export function replayUnacknowledgedInputs(
  authoritative: SimPlayer,
  map: PmsMap,
  pending: readonly InputState[],
  acknowledgedSequence: number,
  stepOptions: StepPlayerOptions = {},
): InputState[] {
  const unacknowledged = pending.filter((sample) => sample.seq > acknowledgedSequence);
  for (const sample of unacknowledged) {
    authoritative.input = { ...sample };
    if (authoritative.health > 0) {
      stepPlayer(authoritative, map, PREDICTION_TICK_SECONDS, stepOptions);
    }
  }
  return unacknowledged;
}

/**
 * Moves a physics reconciliation into a render-only offset. `renderedBefore`
 * is the position actually presented on the previous frame, including any
 * fractional-tick extrapolation and older correction. Computing from that
 * final position prevents snapshot jitter from leaking through as a partial
 * snap while authoritative prediction state is replaced and replayed.
 *
 * Corrections are not accumulated: every snapshot derives one directly from
 * the last presented position. Any correction below the teleport threshold is
 * therefore safe to preserve in full and decay visually. Teleports and invalid
 * state intentionally snap.
 */
export function preserveReconciledVisualPosition(
  renderedBefore: Pick<SimPlayer, "x" | "y">,
  predictedAfter: Pick<SimPlayer, "x" | "y">,
  forceSnap = false,
): VisualCorrection {
  const errorX = renderedBefore.x - predictedAfter.x;
  const errorY = renderedBefore.y - predictedAfter.y;
  if (
    forceSnap ||
    !Number.isFinite(errorX) ||
    !Number.isFinite(errorY) ||
    Math.hypot(errorX, errorY) >= VISUAL_CORRECTION_SNAP_DISTANCE
  ) {
    return { x: 0, y: 0 };
  }
  return { x: errorX, y: errorY };
}

/** Smoothly removes a render-only correction without feeding it into physics. */
export function decayVisualCorrection(
  correction: VisualCorrection,
  dt: number,
): VisualCorrection {
  if (!Number.isFinite(dt) || dt <= 0) {
    return correction;
  }
  const retain = Math.pow(
    0.5,
    dt / VISUAL_CORRECTION_HALF_LIFE_SECONDS,
  );
  const x = correction.x * retain;
  const y = correction.y * retain;
  return {
    x: Math.abs(x) < 0.001 ? 0 : x,
    y: Math.abs(y) < 0.001 ? 0 : y,
  };
}
