import { MAX_INPUT_HISTORY, type ClientInputMessage } from "./protocol";
import type { InputState } from "./sim";
import { encodeDatagramMessage, SAFE_DATAGRAM_PAYLOAD_BYTES } from "./wire";

export const INPUT_TICK_MS = 1000 / 60;
export const MAX_QUEUED_INPUTS = 8;
const MAX_INPUT_CATCHUP_MS = MAX_QUEUED_INPUTS * INPUT_TICK_MS;

/** Timers/render callbacks wake the clock; elapsed time determines the ticks. */
export class InputClock {
  private previousAt: number | undefined;
  private remainderMs = 0;

  reset(now: number): void {
    this.previousAt = now;
    this.remainderMs = 0;
  }

  advance(now: number, tick: (at: number) => void): void {
    if (this.previousAt === undefined) {
      this.reset(now);
      return;
    }
    const elapsed = Math.max(0, now - this.previousAt);
    this.previousAt = now;
    // Discard stale tab-suspension time instead of sending seconds of old input.
    this.remainderMs = Math.min(this.remainderMs + elapsed, MAX_INPUT_CATCHUP_MS);
    while (this.remainderMs + 1e-7 >= INPUT_TICK_MS) {
      this.remainderMs = Math.max(0, this.remainderMs - INPUT_TICK_MS);
      tick(now - this.remainderMs);
    }
  }
}

/** One received sample per world tick: packet bursts must not erase key edges. */
export class PlayerInputQueue {
  private samples: InputState[] = [];
  private latestSequence = -1;

  push(input: InputState, appliedSequence: number): boolean {
    if (input.seq <= Math.max(this.latestSequence, appliedSequence)) return false;
    this.latestSequence = input.seq;
    this.samples.push({ ...input });
    // Bound latency/memory after long stalls or excessive send rates. Never
    // advance extra world ticks to catch up with a client's packet count.
    if (this.samples.length > MAX_QUEUED_INPUTS) this.samples.shift();
    return true;
  }

  shift(): InputState | undefined {
    return this.samples.shift();
  }
}

/** Recover short datagram losses/backpressure with recent immutable samples. */
export function inputMessageWithHistory(
  input: InputState,
  previous: readonly InputState[],
  maxBytes = SAFE_DATAGRAM_PAYLOAD_BYTES,
): ClientInputMessage {
  const message: ClientInputMessage = { type: "input", input };
  const history = previous.filter((sample) => sample.seq < input.seq).slice(-MAX_INPUT_HISTORY);
  while (history.length > 0) {
    message.previousInputs = history;
    if (encodeDatagramMessage(message).byteLength <= maxBytes) return message;
    history.shift();
  }
  delete message.previousInputs;
  return message;
}
