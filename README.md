# Atlas

[Play Atlas](https://atlas.nikhilkr23.workers.dev/)

Atlas is a shared real-time world map of **3,081 land tiles**. Click any land tile to claim it in your color. A white dot marks your tiles. Each claim stays protected for **3 seconds**, after which anyone can take it back.

## How to play

- **Navigate:** Drag to pan, scroll or pinch to zoom, or press `K` to fly smoothly to any of 18 cities. On touch devices, tapping from globe view zooms in before claiming.
- **Keyboard:** With the map focused, use arrow keys to select land, `Enter` or `Space` to claim, `+` and `−` to zoom, and `Home` to fit the world.
- **Identity & sharing:** Pick a display name on entry (or click your badge in the bottom-left pill anytime to rename). Tabs in the same browser profile share one guest identity; open a private window to play as a second guest. **Copy view** shares your exact coordinates and zoom on the live board.
- **Territories & presence:** Adjacent tiles owned by the same player fuse visually while remaining individually claimable. Live cursors show where other connected players are pointing, and clicking the top-left status pill opens real connection telemetry.

## Architecture

```text
Browser (React + Canvas 2D)
  ├── POST /session   ──▶  Cloudflare Worker (stateless edge)
  └── WSS  /live      ──▶  Origin check + SHA-256 cookie digest
                              │
                              ▼
                     Durable Object: World ("land-<mapHash>")
                     ├── Co-located SQLite (players, tiles, captures, world_meta)
                     ├── Warm in-memory tile snapshot & 200-event delta ring
                     └── Hibernatable WebSocket broadcast & coalescing queues
```

- **Map data:** Precomputed offline from [Natural Earth 110m land vectors](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) via [world-atlas](https://github.com/topojson/world-atlas) using a D3 Robinson projection onto a `164 × 71` grid (`3,081` land cells) with 4-way NESW adjacency bitmasks. Changing the land mask produces a new hash and isolates storage in a separate Durable Object so existing coordinates are never remapped.
- **Guest sessions:** `POST /session` sets an `HttpOnly`, `SameSite=Strict` guest cookie (`Secure` over HTTPS). Simultaneous tabs coordinate initial session setup through `navigator.locks` so they agree on one guest cookie. The Worker hashes that cookie with SHA-256 before forwarding it to the Durable Object.
- **Persistence:** Co-located SQLite inside the Durable Object stores `players` (session digest + optional display name), current `tiles` (`cell`, `owner`, `version`, `until`), an append-only `captures` log (`seq`, `player`, `op`, `cell`, `previous`, `time`), and `world_meta` (`epoch`).

## Real-time updates, conflicts & reconnection

- **WebSockets & hibernation:** Sockets attach via `ctx.acceptWebSocket` with `{ id, map }` stored in `ws.serializeAttachment()`. Heartbeats (`"ping"` / `"pong"`) are answered at Cloudflare's edge with `setWebSocketAutoResponse` so idle connections stay hibernated without waking the Durable Object.
- **Atomic captures & conflict handling:** Every capture sends `{ cell, expected, op }` and runs synchronously inside `ctx.storage.transactionSync`. The server checks same-player ownership, optimistic concurrency (`expected === tile.version`), and the 3-second lock (`tile.until > now`), appends a capture with a monotonic `seq`, upserts `tiles` (`ON CONFLICT DO UPDATE`), and replies with `accepted`, `conflict`, `locked`, or `owned` plus the authoritative tile state.
- **Reconnect recovery:** Clients track `(epoch, seq)` and reconnect with `?epoch=...&since=...`. Gaps up to 200 captures replay from the in-memory delta ring; stale clients or fresh epochs receive the cached full snapshot. `offline`/`online`, `pagehide`/`pageshow`, and `visibilitychange` listeners pause retries offline and probe immediately when a backgrounded tab becomes active.
- **Fan-out & rendering efficiency:** The Durable Object keeps warm in-memory mirrors (`tilesMap`, `deltaRing`, `sessionCache`, `playerNames`) to avoid repeated full table scans across joins, coalesces cursor updates into `100ms` batches, debounces presence broadcasts over `150ms` (only emitting when unique online count changes), and micro-batches capture bursts over `20ms` while sending quiet single clicks immediately. On the client, live tiles and peer cursors live in a mutable `WorldStore` rendered by a single demand-driven `requestAnimationFrame` Canvas 2D loop (with viewport culling, cached coastlines, capped effect pools, and up to 20 full cursor nameplates in view), while React HUD counters update on a throttled `100ms` cadence.

## Trade-offs

- **Single Durable Object vs. sharded multi-region:** One SQLite-backed Durable Object keeps locks linearizable, transactions local, and sequence numbers strictly ordered without Redis or external database pools—at the cost of higher latency for distant regions and a single-isolate scaling ceiling. Scaling to much larger rooms would separate fan-out into regional relay Durable Objects or shard the grid spatially (captures are single-tile atomic; territory merging is purely visual).
- **Authoritative optimistic concurrency vs. CRDTs:** Contested ownership with a 3-second lock requires linearizability; CRDTs would let two players believe they hold the same lock before silently reconciling. Instead, clients show a pending shimmer until the server commits or returns localized conflict feedback.
- **Native WebSockets vs. Socket.IO:** Native WebSockets integrate directly with Cloudflare's Hibernation API, avoid fallback transport weight, and keep the shared wire protocol small (`src/protocol.ts`).
- **Anonymous cookies vs. accounts:** Enables instant play and consistent multi-tab identity per browser profile, trading away cross-device persistence.
- **Append-only capture log:** Powers `since`-based delta recovery and auditability, while growing over time unless periodic compaction (retaining the latest `MAX_DELTA` rows and `MAX(seq)`) is added.

## Run locally & deploy

Requires Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Wrangler (state is stored under `.wrangler/` and needs no Cloudflare account). Run `npm run build` after client edits, `npm run map` to regenerate the Natural Earth grid, and `npm run deploy` with a unique Worker name in `wrangler.jsonc` to publish to Cloudflare.
