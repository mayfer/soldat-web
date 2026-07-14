# OpenSoldat parity audit

Audit baseline: OpenSoldat 1.8 source revision
`967097b7623f6e8b24b3bc7ad10d97a9367a99f0` and base content tag `v0.2`.
“Exact” below means traceable to that baseline, not merely visually similar.

## Verdict

The previous attempt was a useful browser prototype, but it had re-invented
movement timing, collision, character posing, particles, terrain shading, HUD,
camera aim offset, audio, death, and packet delivery. This pass replaced the
core movement/collision path, core Gostek pose, default HUD/cursor, camera, and
transport policy with source-traced implementations and tests. Primary weapon
attachment and the standard Fire-origin path are now source-traced as well. A
multi-room lobby and the seven classic game styles are now functional, with
the objective/scoring constants below traced to the same source baseline.
The weapon lifecycle now also includes Q slot switching, F gun drops, charged
Combat Knife throws, death drops, recoverable weapon things, and a dedicated
Knife-Only Deathmatch room mode.

It is still not the complete Soldat engine. The largest remaining fidelity
gaps are textured vertex terrain, special/team collision state, the complete
Gostek/equipment/corpse renderer, TSpark/weather, full weapon/bullet behavior,
exact flag-object animation, menus/chat/scoreboard/minimap, and the native
audio registry.

The rule for future work is: transliterate source behavior first, preserve its
fixed-tick ordering and assignment semantics, and require numerical traces or
golden frames before calling a subsystem exact.

## Physics and animation

### Implemented: fixed tick and force order

Native code runs at 60 Hz. `Parts.pas:106-123` adds gravity and the previous
tick’s pending force to velocity, moves by the *undamped* velocity, multiplies
velocity by `0.99`, then clears force. Client/server loops call this before
`TSprite.Update` (`client/UpdateFrame.pas:54-62`,
`server/ServerLoop.pas:292-299`). `ControlSprite` then prepares the next tick’s
force; direction, animation, and collision follow (`Sprites.pas:438-876`).

The old port consumed current input immediately and integrated arbitrary render
frame `dt`. The shared simulation now uses whole 60 Hz ticks, pending force,
native Euler order, and source velocity units. Position, velocity, force, and
collision-vector assignments round at the Pascal `Single`/binary32 boundaries
instead of remaining JavaScript binary64. Numerical tests include an exact
120-tick Euler/control trace and identical authoritative results under 60 Hz
and 144 Hz render cadence.

### Implemented: movement branches, jumps, prone, rolls, and jets

The invented `-135`/`-120` launch impulses, side boost, and normal displacement
were removed. Vertical jump now queues `forceY=-0.66` only on Jump frames 9–14;
side jump queues `forceX=±0.30` and `forceY=-0.30/1.2` only on JumpSide frames
4–10 (`Control.pas:1777-1898`).

Control uses native branch priority: roll/backflip, Down+Right, Down+Left,
prone, Up+Right, Up+Left, Up, Down, Right, Left, idle
(`Control.pas:1582-1983`). Tests cover assignment versus addition, roll
asymmetry, facing update timing, final animation frames, integer jet drain, and
global-tick alternating air recharge (`Control.pas:313-388`,
`Sprites.pas:1136-1144`).

Native signed-16-bit mouse aim updates, simultaneous left/right history,
team-0 spawn selection/fallback, immediate sector-boundary respawn, the
90-server-tick stale-input cutoff, and normal `STARTHEALTH=150` are now covered
as source-sized state and regression tests.

### Implemented subset: player/map collision

The old iterative minimum-translation resolver, ground snap, `ny < -0.38`
walkability rule, and tangent lock were removed. Neutral-player collision now
ports the native sequence: strict sector candidates; two velocity-offset head
probes; slope leg adjustment; short-circuited foot probes; stepped radius and
vertex probes; polygon normals; infinite-edge `ClosestPerpendicular`; mutable
old position; surface coefficients; ice; and raw-normal bounciness
(`Sprites.pas:819-870,2462-2906`, `PolyMap.pas:457-534`).

The stationary `Step.Y > SLIDELIMIT` branch now retains the source's second
binary32 perpendicular normalization and locks an idle player to `OldPos`.
Between fixed ticks, rendering speculates one isolated collision-resolved tick
instead of projecting raw Euler motion into a slope; a 600-tick mild-slope lock
and a real `ctf_B2b` seam are regression fixtures.

Still missing are team/flag-carrier decisions, stateful background transitions,
hurt/regen/lava/explosion polygon side effects, realistic fall damage,
collision sound/particles, and `OnGroundPermanent`/LAW state. Those require
new simulation state; they must not be guessed from polygon type alone.

Deadly and bloody-deadly polygons now port the source's immediate self-kill,
including the normal 360-tick death countdown, weapon/objective drops, and the
server death event
(`Sprites.pas:2522-2529,2613-2623,2887-2894,3021-3037`). The separate absolute
sector-bound check remains the source's immediate no-death respawn
(`Sprites.pas:3399-3422`).

## Rendering and presentation

### Implemented: asset overrides and background anchoring

Native checks for a same-stem PNG override before loading a referenced bitmap
(`GameRendering.pas:284-300`). The static resolver now does so case
insensitively and has byte-level regression tests; `ctf_B2b` alone contains 28
affected scenery entries. The map background gradient is now anchored to the
sector-derived world Y extent (`MapGraphics.pas:647-675`).

### Remaining P0: map triangles

Native submits every terrain vertex’s position, UV, and RGBA directly
(`MapGraphics.pas:677-714`). Canvas still averages vertex colors and cannot
reproduce barycentric color/texture interpolation and native blending exactly.
A WebGL2 terrain path is required; further Canvas color tuning would only create
another approximation.

### Implemented subset: Gostek and animations

The procedural seven-sprite/sine-wave pose was removed. The client loads all 14
POAs expressible by the current state enum, composes the native 20-point
skeleton, applies head/arm aim, and draws the 15 always-visible core definitions
in native order with source pivots, flex, flips, `y+1`, and
`[SCALE] DefaultScale=4.5` (`Anims.pas`, `Sprites.pas`,
`GostekGraphics.inc`).

The full native table has 134 definitions and 44 animations. Remaining work is
clips and secondary equipment, grenades, complete bow states, jet feet, wounds,
vest/team variants, hair/headgear/chains/cigar, color channels, 29 currently
unrepresented body animations, and retained corpse/half-dead constraint
simulation.

### Implemented subset: held weapons and Fire origin

Primary weapons attach to the native skeleton points and pivots from
`GostekGraphics.inc` (normally 16→15; the knife uses 16→20). The one-tick fire
bitmap uses its own per-weapon pivot, point 16 anchor, point 15 rotation,
left-facing axial mirror, and `DefaultScale=4.5`; the former centered,
heuristically scaled 80 ms flash was removed.

For standard firearms, `TSprite.Fire` now sees retained point 15/16 from the
preceding sprite update, aims from point 15, starts at `Pos15 - direction*4`
with `Y-2`, applies the native inside-polygon `Y+2.5` correction, and inherits
the post-Euler/pre-Control player velocity (`Sprites.pas:3974-4196,
4852-4873`). Knife-style weapons use the retained hands direction. Flamer and
Chainsaw preserve their 3×/2× velocity origin offsets, `CreatePart` starts
`OldPos` at `Start`, and a local predicted bullet is advanced through its
native creation tick before first display. Native velocity-led projectile
styles render at `BulletPos + BulletVel`, with their bitmap anchored at the
leading tip and the first two tick bitmaps suppressed (`Bullets.pas:743-835`).
Snapshot codec v7 carries retained anchors, authoritative weapon slots and
world pickups, plus stable `fireId`/pellet identities, so prediction
reconciliation never reconstructs weapon phase or guesses projectile identity
from spatial proximity.

Locally predicted and authoritative projectiles are one visual entity. A
cumulative fire counter survives superseded WebTransport input datagrams, the
server consumes skipped counters in order, and spread uses the same per-shot
seed on prediction and authority. On acknowledgement, the authoritative state
is placed under the exact last predicted visual and positional/velocity error
decays with a 60 ms half-life. This is presentation-only; hits and map
collisions remain server authoritative.

### Implemented subset: weapon slots, drops, and Combat Knife

Q follows `TAction.ChangeWeapon`; only the authoritative primary/secondary
slots can be selected. F follows `TAction.DropWeapon`. Ordinary weapons use
the `ThrowWeapon` POA and drop at frame 19, while Combat Knife runs that POA at
speed 2 and releases when F is lifted or frame 16 is reached
(`Control.pas:645-739`). The source charge factor
`clamp(frame, 8, 16) / 16` produces the original 50–100% throw, starts at
`Skeleton.Pos[16]`, and uses `Guns[THROWNKNIFE].Speed * 1.5 * charge` with the
source velocity-dependent hit multiplier.

Thrown knives use bullet style 13, the seven-second bullet timeout, native
gravity scale, `BulletParts.EDamping = 0.99`, and the source spinning
knife/knife2 bitmaps. Damage uses damped impact speed and the native 500/900
unit HitMultiply reductions. Swept map tests stop thin-wall tunneling and
truncate the player-hit segment at the first wall. Map or player impact
converts the projectile into a Combat Knife weapon thing using the owner's
current velocity and aim kick. Friendly-fire-protected teammates still stop
the knife without taking damage, and its owner becomes vulnerable after the
native 20-tick grace period. Held weapons also become things on F/drop or death.
Things last `GUNRESISTTIME` (20 seconds) and cannot be recovered during their
first 30 ticks; pickup requires the current weapon to be Punch/NOWEAPON
(`Things.pas:1668-1676,1897-1936`). These entities and both weapon slots travel
in the compact snapshot datagram.

The 1.8 normal and realistic configs both set Combat Knife
`InheritedVelocity = 0`, even though `Control.pas` supports the term. This port
deliberately applies a restrained `0.25` player-velocity contribution for the
stock zero value, capped at 1.5 native units/tick, so movement influences a
throw without jet speed dominating it. Explicit nonzero weapon-mod values are
preserved verbatim. This is an intentional feel tune, not a source-parity
claim (`Weapons.pas:705-722,1090-1107,1300-1314`; `Control.pas:728-736`).

Throw commands use a cumulative `throwId` distinct from firearm `fireId`. The
predicted and authoritative thrown knife share a reserved identity bit and the
normal projectile error decay, so superseded input datagrams cannot erase a
throw or leave duplicate client/server knives. The server retains the original
knife/aim command until the post-Euler player phase even if a later datagram
already reports Punch; local extrapolation uses the same drag and terrain-stop
time as authority. Knife-Only Deathmatch enforces Combat Knife + Punch spawn
loadouts, clears old weapon things at round/map boundaries, and otherwise uses
Deathmatch scoring.

Spread, recoil/bink, special fire restrictions, dual-Eagle placement, exact
per-style bullet physics/hit logic, and the remaining weapon/body animation
state are still part of the larger incomplete weapon subsystem.

### Implemented subset: HUD, camera, and death

The permanent glass toolbar and line crosshair were removed. The in-game HUD
now uses canonical interface images, 640×480 source anchors, widescreen relative
anchors, native bar cropping, mod.ini scales, cursor alpha, and the original
respawn text coordinates (`InterfaceGraphics.pas:151-230,409-454,1620-1641`).
Development controls live behind Escape. The original full Esc/team/weapon
menus, chat, scoreboard, minimap, and spectator UI are still missing.

Camera follow and aim offset now use `client/UpdateFrame.pas:315-337`. Death is
durable with the default 360-tick server countdown instead of immediate
respawn. A live Gostek is no longer drawn while dead; corpse skeleton physics is
still required for complete presentation.

### Remaining P0/P1: sparks, weather, and audio

Native `TSpark` styles 1–73 define exact sprites, physics, collision, lifetime,
and sound (`Sparks.pas`). Timer/random recipes for dust, jet, blood, and
explosions remain placeholders. Weather needs styles 38/39/53 and wind audio
(`client/WeatherEffects.pas:25-116`).

Only a small sound subset is loaded and the port still has invented random
pitch/throttling. Native has a full sample registry, spatial variants,
dedicated channels, loops, and map-step families.

## Classic game modes and rooms

All native `GAMESTYLE_*` values from `Constants.pas:347-353` are represented:
Deathmatch, Pointmatch, Teammatch, Capture the Flag, Rambomatch, Infiltration,
and Hold the Flag. The room applies mode-aware team assignment/spawns,
friendly-fire rejection, individual/team score limits, timed rounds, and a
five-second intermission before applying the configured mode/map policy.

The objective implementation follows the source constants and branches:

- CTF uses spawn teams 5/6, `BASE_RADIUS=75`, `TOUCHDOWN_RADIUS=28`, enemy
  take/carry, death or disconnect drop, teammate return, own-flag-at-base
  capture gating, and the native 25-second `FLAG_TIMEOUT`. Carried-flag
  presentation follows the carrier's interpolated/predicted Gostek point 8,
  matching the source `Skeleton.Pos[1]` attachment instead of stepping at the
  20 Hz objective snapshot rate (`Things.pas:750-761`).
- Pointmatch uses the yellow flag (spawn team 14), doubles a carrier's kill
  value, and applies the source 1/2/4/8/16/32 multikill ladder over the native
  180-tick interval (`Sprites.pas:1656-1684`).
- Teammatch supports Alpha, Bravo, Charlie, and Delta team scores. The other
  team objective modes use Alpha/Bravo and expose reliable in-game switching.
- Rambomatch spawns the bow at team 15, grants the bundled Rambo Bow while it
  is held, and scores only kills involving Rambo while a holder exists.
- Infiltration gives Alpha the source-default 30-point objective capture and
  Bravo one defense point per five seconds while both teams are present and
  the objective is home (`Things.pas:821-844`, `ServerLoop.pas:539-552`).
- Hold the Flag gives the carrier's team one point per source-default five
  seconds while both teams are present (`ServerLoop.pas:554-580`).

The lobby registry always owns a non-removable General Admission room. It
validates/bounds creation payloads, routes both WebTransport and WebSocket from
the same hello, keeps private credentials out of public listings, and accepts
only locally remembered private id/token pairs for rediscovery. Active public
rooms sort first, General Admission remains in the main group when empty, and
empty user-created rooms are deliberately grouped last.

Remaining fidelity work in this subsystem is the native articulated flag PO
animation, exact team wave-respawn timing, survival variants, and the original
scoreboard/limbo presentation.

## Multiplayer and WebTransport

### Implemented transport path

The old adapter put every message on lossy datagrams and its optional native
module had not installed its ARM64 binary. The normal development path now
uses the native `@fails-components/webtransport` HTTP/3 implementation and
connects sessions to the Bun room registry, which routes the versioned hello
directly to the selected authoritative room:

- datagrams carry current input and compact snapshots, because newer state
  supersedes older state;
- a four-byte big-endian length-framed bidirectional stream carries hello,
  welcome, maps, notices, events, and protocol-compatible respawn packets;
- WebSocket remains the fallback with the same validated room protocol.

Snapshots use a versioned binary codec. Velocity is stored at the native
binary32 tick-unit boundary rather than rounding a pixels/second conversion.
Snapshots above the negotiated/path-safe datagram size are split into ticked
fragments; the receiver reassembles only the newest tick, so a 32-player
snapshot remains supersedable datagram traffic instead of blocking durable
events on the reliable stream.

The registry now requires a valid versioned hello before routing a player,
validates all input fields, rejects stale sequences, limits packet sizes and
concurrent WebTransport sessions, keeps map changes under round-policy control,
advances each room with an elapsed-time 60 Hz clock, and owns the death
countdown. WebTransport
startup/session waits are bounded, essential-stream failure reconnects through
WebSocket before retrying QUIC, and oversized reliable client frames are
rejected before buffering.

The browser restores pending force, direction, animation tick, and collision
state from each authoritative snapshot, drops acknowledged input, and replays
newer 60 Hz samples. Reconciliation never blends back into physics: ordinary
authoritative differences become a render-only offset from the exact last
displayed fractional-tick position, then decay continuously. This removes the
recurring player/camera snaps in the old port while respawns and real teleports
still snap deliberately.

### Remaining multiplayer work

- delta/interest encoding and measured high-player-count bandwidth;
- redundant edge-input history so a one-tick jump/prone press survives a lost
  input datagram;
- server-side rewind/lag-compensation policy for hits;
- account authentication and production per-origin/rate policy;
- multi-client automated loss, duplication, reordering, and latency tests;
- browser compatibility coverage beyond the current Chrome/loopback path;
- production admission, origin, certificate-rotation, and rate-limit policy.

The Deno 2.9 sidecar experiment was removed from the supported path after a
real-Chrome test exposed a one-way interoperability failure: Deno reported its
stream and datagram writes complete, while Chromium received no application
traffic and closed at its four-second QUIC idle timeout. The native listener
then passed the same Chrome test, stayed on WebTransport, delivered snapshots,
and cleaned up to one room player.

## Ordered implementation path

1. ~~Fixed-tick Euler/control trace parity.~~
2. ~~Neutral-player sector/probe collision core.~~ Extend special/team state.
3. ~~Compact snapshots and acknowledged-input replay.~~ Add interest/deltas.
4. WebGL2 PMS triangles with exact per-vertex attributes.
5. ~~Core POA Gostek.~~ Complete the 134-entry table and corpse constraints.
6. Port TSpark, bullet, and weather styles with deterministic event inputs.
7. Complete native menus/chat/scoreboard/minimap and the audio registry.
8. Add full native-versus-web trace and golden-image harnesses at each stage.
