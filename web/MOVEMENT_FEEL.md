# Jumping uphill and transitioning into flight

The reported symptom was that repeated uphill jumps and the transition into fast
flight felt less fluid than original Soldat, possibly because jump presses were
not registering promptly. Comparing the bundled Pascal source with the web port
identified two reproducible input/timing defects. These are plausible contributors
to the reported feel; the investigation did not include a side-by-side playtest
of the original executable and the browser game.

## What the original movement code does

The reference is the bundled OpenSoldat 1.8 source at revision
`967097b7623f6e8b24b3bc7ad10d97a9367a99f0`.

- **Sideways jumps apply several small forces.** Jump plus a horizontal direction
  starts `JumpSide` when grounded in an eligible run, stand, or crouch state.
  Animation frames 4–10 queue horizontal force `±0.30` and vertical force
  `-0.30 / 1.2`. The web implementation uses the same window and forces.
- **The release between hops matters.** Releasing Jump while continuing left or
  right selects `Run`/`RunBack`, including in the air. On ground contact, another
  press can then start `JumpSide` again. If that release disappears, the current
  `JumpSide` animation cannot simply restart on the next press. A held jump can
  eventually cycle through its terminal-frame transition, which is a different
  rhythm from deliberately chaining hops.
- **Jets and slope contact depend on the current movement state.** Jet control
  precedes the movement branches; ordinary airborne jets queue vertical force
  `-0.10`, while ground jets use `-2.5 * 0.10`. The following movement branch can
  replace forces or change animation. Collision response also depends on the
  animation. Losing a transition can therefore affect more than the visible pose.
- **Forces take effect on the next physics tick.** Euler integration consumes
  the preceding tick's forces before Control queues new ones. Animation windup
  and this tick ordering are part of the original movement behavior.

Sources: [Control.pas](../soldat-source/shared/mechanics/Control.pas)
(`ControlSprite`, jet branch and movement branches),
[Sprites.pas](../soldat-source/shared/mechanics/Sprites.pas)
(`Update` and `CheckMapCollision`), and
[Parts.pas](../soldat-source/shared/Parts.pas) (`Euler`). The corresponding web
code is in [sim.ts](src/shared/sim.ts).

There was already one intentional difference: the web port's vertical jump
queues its six `-0.66` impulses on frames 6–11 instead of the original 9–14,
starting the force window 50 ms earlier at 60 Hz. This investigation retained
that existing adjustment. It did not change jump forces, sideways-jump timing,
jet forces, or slope collision rules.

## Reproduced defects and fixes

**Received inputs overwrote one another before simulation.** The server assigned
each incoming sample directly to `player.input`. A release and re-press arriving
before the next world tick left only the re-press. Snapshots also acknowledged
the newest sequence, so prediction discarded the missing release instead of
replaying it. A regression beginning in `JumpSide` frame 20 reproduced this:
after receiving sequences 11 (release) and 12 (press), the old server already
acknowledged 12 while the world was still at the state for sequence 10.

The server now queues accepted samples and consumes one per world tick. Receipt
alone does not advance the acknowledged sequence. The regression now observes
`Run` on the release tick and a fresh `JumpSide` on the subsequent grounded tick.
Input packets repeat up to two recent samples so brief datagram loss or writer
backpressure can also recover a release. Duplicates and stale sequences are
ignored. This is protocol version 17; client and server must be updated together.

**Client prediction followed timer callbacks instead of elapsed time.** Each
`setInterval(1000 / 60)` callback advanced one physics tick. The server already
used an elapsed-time accumulator. Rounded or late browser callbacks could thus
make prediction advance at a different rate, leading to periodic reconciliation.

Client prediction now uses an elapsed-time clock with exact 60 Hz steps and
retains fractional time. Timer, render, and control-event callbacks pump that
same clock. Prediction rendering uses the scheduled tick time rather than the
late callback time. See [inputStream.ts](src/shared/inputStream.ts),
[client.ts](public/client.ts), and [room.ts](src/server/room.ts).

## Verification and limits

The completed change passed 287 tests, TypeScript checking, and browser bundling.
New regressions cover:

- Release/re-press bursts and acknowledgements through both transport paths,
  including recovery of a lost release and duplicate delivery.
- Exactly 600 ticks over ten seconds with 4 ms, 16 ms, 60 Hz, 144 Hz, and 23 ms
  callback intervals, plus late callbacks and suspended-tab catchup limits.
- A 180-tick sequence of repeated uphill jumps across changing slopes followed
  by jet flight. Recovered input bursts produce the same complete simulation
  state as direct per-tick input, with at least three jumps and retained flight
  momentum. This is a deterministic simulation test, not a measurement of feel
  or a full real-time network-jitter benchmark.
- History validation, datagram size limits, bounded queues, and existing weapon,
  reload, grenade, collision, and prediction behavior.

Recovery is bounded: history is shortened to fit the datagram budget, the server
keeps at most eight queued samples, and suspended-client catchup is also capped
at eight ticks. Long stalls/loss can still discard transitions or require
reconciliation. Queued input can add authoritative delay during bursts; the
browser continues to predict local movement immediately on its simulation ticks.

The remaining check is a gameplay comparison: use the same uphill route to chain
short sideways jumps with a release between them, then transition into jets.
Repeat in both directions and over a slope seam, first locally and then with
network latency. Observe missed hops, speed loss, and visible corrections. That
playtest is needed before claiming the subjective feel matches original Soldat.
