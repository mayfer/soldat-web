# Soldat Web Port

This is a first playable browser port shell for the downloaded Soldat base content. The local checkout only contains `soldat-base-master` assets and maps, not the original native engine source, so this port starts with the reusable game data:

- parses `.pms` maps directly from `soldat-base-master/shared/maps`
- renders terrain and scenery in Canvas
- runs a Bun TypeScript authoritative game server
- uses WebSocket networking everywhere by default
- can enable WebTransport when the optional HTTP/3 package and TLS certs are present

## Run

```sh
cd web
bun run dev
```

Open `http://127.0.0.1:3000`.

## WebTransport

Browsers require secure contexts for WebTransport. The server has an optional WebTransport listener that is disabled unless the optional dependency and certificate paths are available:

```sh
cd web
bun install
WT_CERT_FILE=cert.pem WT_KEY_FILE=key.pem WT_PORT=4433 bun run dev
```

The browser client attempts WebTransport only from HTTPS or with `?wt=1`; if that fails it reconnects through `/net` WebSocket.

## Current Scope

This is not a one-to-one Soldat engine translation yet. It is a web-native foundation: PMS loading, map rendering, approximate player physics, authoritative multiplayer snapshots, aiming, firing, respawn, and transport abstraction. The next hard pieces are the original animation state machine, weapon definitions, exact collision responses, bot/game-mode rules, and full asset tinting.
