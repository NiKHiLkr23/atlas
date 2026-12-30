# Atlas

[Play Atlas](https://atlas.nikhilkr23.workers.dev/)

Atlas is a shared world of 3,081 land tiles. Pick a square to claim it in your color. A white dot marks your tiles. Each claim lasts at least three seconds, then anyone can take it back.

Drag to pan, scroll or pinch to zoom, or jump to a city. On a phone, tap the world to zoom in before picking a tile. With the map focused, use the arrow keys to move, Enter or Space to claim, + and − to zoom and Home to fit the world.

Neighboring tiles of the same color form a territory. Each tile can still change hands independently. Other guests can see which land tile you point at while live.

**Replay** follows the last 200 captures. Play, pause or drag the timeline to see ownership at each step. The live board keeps updating while you watch. Choose **Go live** to catch up and claim tiles again. Open the connection indicator to see the latest revision, round-trip time and sync status.

**Copy view** shares your current location and zoom on the live board, even during replay. Tabs in the same browser profile share one guest. Open a private window to play as a second guest.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the address printed by Wrangler. Run `npm run build` after client changes. Local play stores the board under `.wrangler/` and needs no Cloudflare account.

## Deploy

Set a unique Worker name in `wrangler.jsonc` and run `npm run deploy` with Wrangler signed in to Cloudflare. The Worker serves the client and connects players over WebSockets to a SQLite-backed Durable Object.

The map uses [Natural Earth land data](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) via [world-atlas](https://github.com/topojson/world-atlas). Run `npm run map` to regenerate it. Changing the land mask starts a separate world.
