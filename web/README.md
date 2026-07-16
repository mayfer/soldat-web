# Soldat Web Port

An unofficial browser port that is being transliterated against OpenSoldat 1.8
revision `967097b7623f6e8b24b3bc7ad10d97a9367a99f0`, with base content `v0.2`.
The parity rule is simple: source behavior and data win over browser-specific
reinvention.

## Prerequisites

- [Bun](https://bun.sh/) for the authoritative server and browser bundle
- OpenSSL for a short-lived local WebTransport certificate
- the OpenSoldat base and reference-source checkouts beside this directory

The existing local checkouts are used automatically. To fetch the pinned
versions into an otherwise empty parent directory:

```sh
cd web
./scripts/fetch-upstream.sh
bun install
```

Override their locations with `SOLDAT_BASE_ROOT` and `SOLDAT_SOURCE_ROOT`.
See `.env.example` for the complete local configuration.

## Run

The normal development command starts the Bun room server and its native
HTTP/3/WebTransport listener. It generates (then reuses) a 13-day P-256
development certificate under the system temporary directory:

```sh
cd web
bun run dev
```

Open `http://localhost:3000`. The transport indicator should say
`webtransport`; if QUIC cannot connect, the same client falls back to WebSocket.
To expose the development server over HTTPS/WSS on this machine's public IPv4,
use:

```sh
bun run dev --https
```

The launcher detects the public IPv4, puts it in the short-lived self-signed
certificate's subject alternative names, and prints the resulting public URL.
Set `PUBLIC_IPV4=198.51.100.10` to override detection. The browser will require
you to accept the self-signed certificate warning. Forward/open TCP port 3000
for HTTPS/WSS and UDP port 4433 for WebTransport (or the configured `PORT` and
`WT_PORT` values).

For a deliberate WebSocket-only run:

```sh
bun run dev:ws
```

For a separately managed/public endpoint, set `WT_CERT_FILE`, `WT_KEY_FILE`,
`WT_PORT`, and `WT_PUBLIC_URL` before starting the server. The default helper
advertises `127.0.0.1` deliberately because its native listener is IPv4.

WebTransport certificate hashes require an ECDSA P-256 certificate whose
validity is no more than 14 days. Production deployment should give the native
HTTP/3 listener an intentionally managed short-lived certificate and apply an
explicit origin/admission policy before exposing it publicly.

## Verify

```sh
cd web
bun run check
```

Useful narrower checks are `bun run test` and `bun run typecheck`.

## Architecture

- Bun owns rooms, validates inputs, and advances the authoritative world at
  exact 60 Hz ticks.
- Room-selected bots load the original `.bot` profiles and run the native
  `AI.pas` distance-band and PMS-waypoint decisions on that same authoritative
  tick. Bots are soft occupants: a joining human evicts one before the room is
  considered full, and the configured bot population returns when space opens.
- The native `@fails-components/webtransport` HTTP/3 listener connects each
  WebTransport session to the room registry; the versioned hello then routes
  it directly to the selected authoritative room. There is no WebSocket proxy
  in the primary path.
- Hello/welcome, maps, notices, gameplay events, and respawn use a
  length-prefixed reliable bidirectional stream.
- Current input and snapshots use QUIC datagrams because a newer state replaces
  an older one. Snapshot datagrams use a compact versioned binary codec and
  tick-tagged fragmentation above the negotiated/path-safe payload; incomplete
  old ticks are abandoned instead of blocking reliable events.
- The browser rebuilds local prediction from authoritative movement state and
  replays only input sequence numbers the server has not acknowledged. Small
  reconciliations preserve the exact last rendered pose and decay visually,
  without feeding smoothing back into Soldat's fixed-step physics.
- Predicted shots carry cumulative `fireId` and pellet identities through the
  authoritative server and snapshot codec. The client merges by identity,
  renders exactly one projectile, and decays trajectory error over 60 ms;
  dropped input datagrams cannot create an unacknowledged duplicate shot.
- Completed F actions carry a separate cumulative `throwId` plus the exact
  release-time binary32 position and velocity. As in native Soldat, the owner
  keeps that locally created knife as visual truth; server snapshots only
  acknowledge its identity, and a reliable terminal identity retires even a
  point-blank hit that occurs before the first 20 Hz snapshot.
- Retained Gostek weapon anchors travel in snapshots, so held weapons, the
  source `Skeleton.Pos[15]` bullet origin, and local fire prediction keep the
  same pre-`DoAnimation` phase across reconciliation.
- The lobby exposes public rooms, locally remembered private rooms, and a
  permanent General Admission room. Empty public rooms remain joinable but are
  grouped below active/default rooms. Room creation supports fixed or shuffled
  game modes and fixed or rotating maps.
- All seven classic game styles are present: Deathmatch, Pointmatch,
  Teammatch, Capture the Flag, Rambomatch, Infiltration, and Hold the Flag.
  Team/objective state travels in the compact snapshot codec, including flag
  carry/drop/return/capture state and round scores.
- Room creation also offers Knife-Only Deathmatch. Players spawn with Combat
  Knife and Punch, Q swaps owned slots, F charges/releases the knife or drops
  another held weapon, deaths drop weapons, and unarmed players can recover
  world pickups on the native first-eligible Thing update (update 32).
- R performs the original manual reload (discarding an ordinary partial clip).
  Hold E through Throw frame 15 and release to toss a frag grenade; strength
  grows through frame 36, players start with one, and grenade kits refill two.
  Room creation can enable the map-authored medikit and grenade-kit population;
  this defaults on, and collected kits remain absent for 20 seconds before
  selecting their next map-authored spawn.

## Parity status

The source audit and exact references live in `PARITY_AUDIT.md`. Implemented
parity includes fixed-tick Euler/control ordering, native roll/jet timing,
PMS sector retention, native camera aim offset, world-anchored map background,
PNG scenery override resolution, and core 20-point POA Gostek composition.
It also includes the stationary-slope anti-slide branch, collision-resolved
between-tick player rendering, primary held-weapon pivots, and the standard
native Fire-origin/creation-tick/render-lead path.

Ground rolls follow the original state gate: while grounded and already in a
run, fall, or late-prone movement state, hold Down plus a horizontal direction.
Moving with the avatar's facing uses the 34-frame `skokdolobrot.poa`; moving
against it uses the 32-frame `skokdolobrottyl.poa`. Jetpack plus an opposing
`JumpSide` direction starts the airborne `RollBack` backflip. Both POAs drive
the full 20-point body with aim-locked arms. Because native Soldat builds the
pose before advancing its 60 Hz counters and transitions on the terminal
counter, the visible synchronized phases are exactly 1–33 and 1–31.

Combat Knife throwing now follows the source ThrowWeapon frames, charge clamp,
point-16 origin, thrown-knife speed/damage, seven-second lifetime, and
native per-tick bullet damping and weapon-thing recovery lifecycle. Stock
rest throws preserve the 270–540 px/s launch range and 443.327–886.654 px
open-air lifetime range; moving throws intentionally inherit the thrower's
full world velocity for more physical relative motion. Rendering uses
the original 37x9 texture at `1/4.5`, pivot `(4,1)`, rotation sign, and
authoritative timeout/velocity, so the knife spins around its center without a
prediction or snapshot phase jump. The owner follows its uninterrupted local
BulletParts path rather than being corrected onto a later server reconstruction.
Throw aim receives the native velocity adjustment, the source roll/change
animation gates apply, and `throwgun.wav` plays on ThrowWeapon frame 2. Collision now runs
in the original pre-Euler order: sector-local `DetAcc` samples, colliders, then
seven prioritized Gostek circles with the stock hit push. Impact creates the
source two-point `RifleSkeleton18` knife Thing; its endpoints, left/right
texture choice, Verlet tumble, map settling, and `(0,2)` draw pivot are carried
through snapshots as complete `Pos`/`OldPos` state and advanced locally with
the same fixed tick. The collision path preserves PolyMap's second Single
normalization on sloped edges and the final five-second 3-off/3-on blink.
Native `MoveSkeleton` ordering is
also preserved: the random endpoint offsets seed the initial resting angle but
are copied into `OldPos`, so they do not inject false torque or center drift.

This is not yet the complete Soldat engine. The audit deliberately calls out
remaining work instead of hiding it behind plausible approximations: remaining
collision branches, vertex-exact textured terrain, the full 134-entry
Gostek equipment/overlay table and corpse constraints, TSpark styles/weather,
the complete weapon/bullet model, original chat/scoreboard/minimap behavior,
exact flag-object animation, and the native audio registry. Add golden traces
or frames when porting each of those systems.

See `THIRD_PARTY_NOTICES.md` for OpenSoldat's MIT notice, base-content
attribution, and the unofficial-project disclaimer.
