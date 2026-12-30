# Atlas

[Play Atlas](https://atlas.nikhilkr23.workers.dev/)

Atlas is a shared real-time world map of **3,081 land tiles**. Click any land tile to claim it in your color. A white dot marks your tiles. Each claim stays protected for **3 seconds**, after which anyone can take it back.

Drag to pan, scroll or pinch to zoom, or press `K` to fly smoothly to any of 18 cities. On touch screens, tapping from globe view flies in closer before claiming. With the map focused, use arrow keys to select land, `Enter` or `Space` to claim, `+` and `−` to zoom, and `Home` to fit the world.

Adjacent tiles owned by the same guest fuse visually into continuous territories while each tile remains independently claimable. Live cursors show where other guests are pointing. **Copy view** shares your exact coordinates and zoom on the live world. Tabs in the same browser profile share one guest identity; open a private window to play as a second guest.

---

## How it works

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

- **Map data:** Generated offline from [Natural Earth 110m land vectors](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) via [world-atlas](https://github.com/topojson/world-atlas) using a D3 Robinson projection onto a `164 × 71` grid (`3,081` land cells) with precomputed 4-way NESW adjacency bitmasks. Changing the land mask changes the hash and automatically isolates storage into a new Durable Object without remapping old coordinates.
- **Identity & multi-tab coordination:** `POST /session` mints an `HttpOnly`, `SameSite=Strict` guest cookie. The browser serializes initial session setup across simultaneous tabs using the Web Locks API (`navigator.locks`) so opening multiple tabs together never creates duplicate guest IDs. New visitors can choose a display name in a welcome modal (or edit it anytime from the bottom-left pill); names persist in SQLite and sync live across open tabs, cursors, and tile tooltips. On upgrade, the Worker hashes the cookie with SHA-256 and forwards only the digest to the Durable Object.
- **Persistence:** SQLite inside the Durable Object stores `players`, current `tiles` (`cell`, `owner`, `version`, `until`), an append-only `captures` log (`seq`, `player`, `op`, `cell`, `previous`, `time`), and `world_meta` (`epoch`).

---

## How real-time updates work (and scale to 100+ concurrent players)

- **Native WebSockets + Edge Hibernation:** Connections attach directly to the Durable Object via `ctx.acceptWebSocket` with `{ id, map }` persisted via `ws.serializeAttachment()`. Heartbeats (`"ping"` / `"pong"`) are answered at Cloudflare's edge using `setWebSocketAutoResponse` so idle rooms stay truly hibernated with zero compute wakes.
- **Linearizable captures & conflict resolution:** Every claim carries `{ cell, expected, op }` and runs synchronously inside `ctx.storage.transactionSync`. The server checks same-player ownership, optimistic concurrency (`expected === tile.version`), and the 3-second server lock (`tile.until > now`), appends to `captures` (assigning a monotonic global `seq`), upserts `tiles` in place (`ON CONFLICT DO UPDATE`), and returns an explicit `accepted`, `conflict`, `locked`, or `owned` result alongside the authoritative tile.
- **Gapless reconnect recovery:** Clients track `(epoch, seq)` and reconnect with `?epoch=...&since=...`. Gaps up to 200 captures stream straight from the in-memory delta ring; stale clients or fresh epochs receive the cached full snapshot. Browser `offline`/`online`, `pagehide`/`pageshow`, and `visibilitychange` listeners pause retries offline and probe immediately when a backgrounded tab returns.
- **Built for 100+ simultaneous players without lag:**
  - **Server-side:** Full `SELECT * FROM tiles` runs at most once per cold wake (warm `tilesMap` + `deltaRing` + `sessionCache` serve subsequent joins from RAM). Cursor updates coalesce per player and flush as one batched `cursors` frame every 100ms; presence updates debounce over 150ms and only broadcast when the unique online count actually changes; rapid capture bursts micro-batch over 20ms while single clicks stay 0ms immediate.
  - **Client-side:** Live board state lives in a mutable store (`WorldStore`) rather than React state—incoming captures mutate in `O(1)` with zero 3,081-tile `Map` cloning and zero React re-renders per remote move. A single demand-driven `requestAnimationFrame` loop renders viewport-culled tiles, cached stationary coastlines, capped ripple/pop effects, parabolic `flyTo` camera arcs, and world-space interpolated remote cursors directly on Canvas 2D (capping full nameplates to the 20 most recently active peers in view).

---

## Trade-offs

- **Single SQLite Durable Object vs. sharded multi-region:** A single DO guarantees linearizable locks, synchronous sub-millisecond transactions, and a simple global `seq` without Redis or external DB pools, at the cost of higher RTT for distant regions and a single-isolate ceiling. Scaling past thousands of concurrent sockets would split fan-out into regional relay DOs subscribing to the writer DO, or spatially shard the grid (captures are single-tile atomic; territory fusion is purely visual).
- **Authoritative optimistic concurrency vs. CRDTs:** Contested tiles with 3-second protection locks require linearizability—CRDTs would let two players both think they hold a lock before silently overwriting. Instead, the client shows a crisp pending shimmer until the server commits or rejects with localized recoil feedback.
- **Native WebSockets vs. Socket.IO:** Native WebSockets pair cleanly with Cloudflare's Hibernation API, avoid ~40 KB of fallback transport overhead, and keep the shared protocol to ~55 lines of strict TypeScript (`src/protocol.ts`).
- **Anonymous cookies vs. accounts:** Zero-friction instant play across tabs, trading away cross-device identity and persistent profiles.
- **Append-only capture log:** Preserves full audit history and powers `since`-based delta recovery, with unbounded growth over very long lifetimes (periodic compaction keeping the latest `MAX_DELTA` rows and `MAX(seq)` would be the next operational step).

---

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the local address printed by Wrangler. Run `npm run build` after client changes. Local state is stored under `.wrangler/` and requires no Cloudflare account.

## Deploy

Set a unique Worker name in `wrangler.jsonc` and run `npm run deploy` with Wrangler signed in to Cloudflare. Run `npm run map` to regenerate the Natural Earth grid (`src/land.json` and `src/client/places.json`).
