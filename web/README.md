# Soldat Web Port

An unofficial browser port that is being transliterated against OpenSoldat 1.8
revision `967097b7623f6e8b24b3bc7ad10d97a9367a99f0`, with base content `v0.2`.
The parity rule is simple: source behavior and data win over browser-specific
reinvention.

## Prerequisites

- [Bun](https://bun.sh/) for the authoritative server and browser bundle
- OpenSSL for a short-lived local WebTransport certificate
- the bundled OpenSoldat base and reference source beside this directory

The repository includes `soldat-base-master/` (base v0.2 game assets) and
`soldat-source/` (original Pascal reference code, revision recorded in
`UPSTREAM_REVISION`). Both are tracked directly; no submodule setup is needed.
The web port loads the base assets at runtime and uses the Pascal code as its
behavioral reference. Development of the browser port happens in `web/`.

The bundled directories are used automatically. To fetch the pinned
versions if they are absent from the parent directory:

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

## Sign in with X

Public rooms require X login to create or join. Public player names are
`@username`, enforced on the server for both WebSocket and WebTransport, including
subsequent rename packets. Private rooms use manually entered names and do not
require X login. Room lists and room configuration are readable without login.

1. In the [X Developer Console](https://developer.x.com/), enable OAuth 2.0 user
   authentication for a **Web App**. Keep **Request email from users** disabled.
2. Register the exact callback URL, such as
   `http://localhost:3000/auth/x/callback` for local development or
   `https://your-host.example/auth/x/callback` for deployment.
3. Set `X_CLIENT_ID` and `X_CLIENT_SECRET` in `web/.env` or the server
   environment. These are OAuth 2.0 credentials, not the OAuth 1.0 API key/secret.
   Restart the server. Callback URLs adapt to the request host, trusting
   `X-Forwarded-Host` and `X-Forwarded-Proto` when present. The reverse proxy
   should overwrite these headers. Register each site's callback URL with X.

The implementation follows [X's OAuth 2.0 PKCE flow](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)
with S256, browser-bound state, and the `tweet.read users.read` scopes used for
`GET /2/users/me`. It never requests `users.email`, email fields, write scopes,
or offline access. Only the X account ID and username are retained; provider
access tokens and other profile fields are discarded after login.

Sessions use HttpOnly, SameSite=Lax cookies (Secure on HTTPS). They expire after
seven days and are held in server memory, so restarting the server signs everyone
out. This is intended for the existing single-process room server. Each transport
connection uses a single-use, 60-second admission ticket from the authenticated
HTTP session for public rooms, or its room/name grant for private rooms. Sign out
invalidates the X session and its public-room tickets. Login sessions persist across
server restarts in `web/data/auth.sqlite` (override with `AUTH_DB_PATH`) and expire
seven days after sign-in. Keep this file on persistent storage when deploying.
Only session-token hashes and account identities are stored, not X access tokens
or email. In-progress OAuth flows and game tickets remain short-lived and in-memory.
Existing in-memory logins require one new sign-in after upgrading.

## Create and share rooms

Open `/room` to create a room using the existing title, visibility, mode, map,
rotation, score/time limits, player limits, Max bots, allowed weapons, and kit settings. New rooms get a
share URL such as `/room/friends-night-<random-id>`. The random suffix prevents
collisions, including concurrent creation with the same title. The original
lobby's creation form uses the same flow. Maps are selected by the room server
from its creation configuration and round rotation policy. Join URLs contain
only the room path; old `/?room=general&map=...` bookmarks redirect to
`/room/general`, and client-provided map fields in join packets are ignored.

- **Private:** anyone can create one and anyone holding its URL can join. It is
  excluded from global room lists. Every visitor must enter/confirm a name,
  including visitors already signed in with X. Their X username (or the last
  name used in that tab for this room) can prefill the input, but the name stays
  editable. Names are 1–22 characters with no `@` or control characters; duplicate
  names are allowed and carry no global identity guarantee. Private participation
  does not change the visitor's X session or contribute to global account stats.
- **Public:** requires X login for both creation and admission. A shared public
  URL preserves the destination through OAuth and uses the verified `@username`.
- The private entry screen and in-game settings include the room URL and a
  **Copy link** button. No extra query key is needed: the unlisted room ID is the
  invitation. Private rooms can appear in that browser's remembered private list,
  but never in the global public list.
- Each game ticket is single-use, expires in 60 seconds, and authorizes exactly
  one room and one name. Private tickets work without a login cookie; public
  tickets depend on an active X session. Tickets cannot be used to switch rooms.
- Rooms retain the existing in-memory lifetime: restarting the server removes
  rooms and invalidates their share URLs. Persisted global stats remain intact.

The old global `?username=...` login bypass is removed. Manual entry is available
only through a private room link. When X credentials are not configured, private
room creation/play still works, while public creation/play remains unavailable.

## Global statistics

Open `/stats` on the same server for the public, read-only global dashboard.
It shows lifetime player totals and a searchable, sortable leaderboard for
kills, deaths, points, flag captures, games won, and games lost. Results combine
public rooms and refresh every 15 seconds. Private-room names are unverified and
do not contribute to global account stats. The lobby shows ten leaderboard slots
with a button to reveal 50 more at a time; the in-game HUD shows the top three. `GET /api/stats` supplies the data; it does not accept writes
or reveal account IDs, session tokens, or private room details.

Stats are recorded by the authoritative room server, starting with this feature;
previous sessions cannot be reconstructed. The SQLite database defaults to
`web/data/stats.sqlite` (ignored by Git). Set `STATS_DB_PATH` to use another path.
Keep the database on persistent storage and include its WAL/SHM sidecars when
backing up a running server, or stop the server before copying it. No external
database or extra dependency is required.

- **Kills:** enemy kills, separately from score; self-kills/friendly kills do not
  count. **Deaths:** includes combat and map/self deaths.
- **Points:** changes in the mode's individual score, including Pointmatch
  multipliers and Rambomatch penalties. Team-only objective points are not
  duplicated into individual points.
- **Flags:** completed CTF/Infiltration captures, not pickups or returns.
- **Won/lost:** one result per account at round completion. Solo modes compare
  round points (combined across reconnects/tabs); team modes compare team scores.
  Ties award neither. Departed players get a loss at completion unless they have
  rejoined. Empty, solo-practice, and one-team rounds do not award results.
  A round interrupted by a server restart has no win/loss result; combat totals
  already recorded remain saved. Intermission actions do not count.
- X records use the stable X account ID, so usernames can change without losing
  history. Any previously recorded legacy URL-bypass rows remain marked as
  **GUEST**; new private-room names do not create global records.
- Bots do not get leaderboard rows. Human actions against bots and rounds with
  bot opponents do count. The totals for games won/lost are player results, while
  completed rounds counts each contested round once.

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
  tick. Max bots is a target total population: with a setting of four, one human
  gets three bots, and four humans get none. Bots return as humans leave. Rooms
  with no humans pause simulation and resume without catching up idle time.
- The native `@fails-components/webtransport` HTTP/3 listener connects each
  WebTransport session to the room registry; the versioned hello then routes
  it directly to the selected authoritative room. There is no WebSocket proxy
  in the primary path.
- Hello/welcome, maps, notices, gameplay events, and respawn use a
  length-prefixed reliable bidirectional stream.
- Input and snapshots use QUIC datagrams. Input packets repeat up to two recent
  samples, trimmed to the safe datagram size, so a brief loss can recover a jump
  release followed by another press. The server consumes accepted samples in
  order, one per world tick, and acknowledges them only after simulation. Its
  queue is capped at eight samples to bound backlog after a stall.
  Snapshot datagrams use a compact versioned binary codec and
  tick-tagged fragmentation above the negotiated/path-safe payload; incomplete
  old ticks are abandoned instead of blocking reliable events.
- The browser rebuilds local prediction from authoritative movement state and
  replays only input sequence numbers the server has not acknowledged. Small
  reconciliations preserve the exact last rendered pose and decay visually,
  without feeding smoothing back into Soldat's fixed-step physics.
- Client input/prediction uses elapsed time at exactly 60 Hz. Timer, render,
  and control-event callbacks pump the same clock; delayed callbacks retain
  fractional time instead of changing simulation speed. This prevents timer
  rounding/drift from periodically losing or repeating a predicted input tick.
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
  permanent General Admission, Open Deathmatch, Capture The Flag, Knives Only,
  and Snipers Only rooms. Each defaults to four players filled by bots. Rooms
  appear as clickable cards with eight per page. Room creation supports fixed
  or shuffled game modes and fixed or rotating maps.
- All seven classic game styles are present: Deathmatch, Pointmatch,
  Teammatch, Capture the Flag, Rambomatch, Infiltration, and Hold the Flag.
  Team/objective state travels in the compact snapshot codec, including flag
  carry/drop/return/capture state and round scores.
- Room creation also offers Knives Only and Snipers Only (Ruger 77 and Barret
  M82A1). An expanded weapon checklist further restricts each room. The server
  enforces restrictions on spawns, loadouts, pickups, and attacks. The persistent
  weapon HUD lists permitted choices: 1–9 and 0 select the first ten, then
  Alt+number selects the rest. Q swaps owned slots, F charges/releases the knife
  or drops another held weapon, deaths drop weapons, and unarmed players can recover
  world pickups on the native first-eligible Thing update (update 32).
- R performs the original manual reload (discarding an ordinary partial clip).
  Hold E through Throw frame 15 and release to toss a frag grenade; strength
  grows through frame 36, players start with one, and grenade kits refill two.
  Room creation can enable the map-authored medikit and grenade-kit population;
  this defaults on, and collected kits remain absent for 20 seconds before
  selecting their next map-authored spawn.

## Parity status

The [jump and flight feel investigation](MOVEMENT_FEEL.md) documents the original
movement timing, reproduced input-loss/clock defects, fixes, and playtest limits.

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

### In-game leaderboards

The lobby shows global leaders by all-time points. During play, a small bottom-right hint points to Tab without covering recent kills. The Tab screen shows homepage-style global rankings in its right column, with ten slots and Show 50 more. Scores refresh every 15 seconds. Private rooms do not contribute to global totals. `/stats` remains available as a standalone dashboard.

Hold **Tab** during play for two-column standings: the current match on the left (players, teams, score, deaths, alive/respawning status, map, round, time, and team totals), and the global leaderboard on the right. Release Tab to return. **Escape** closes the global leaderboard or toggles settings. The match keeps running while either scoreboard is open.
