# Atlas

[Play Atlas](https://atlas.nikhilkr23.workers.dev/)

Atlas is a shared board of 400 tiles. Pick a spot to claim it in your color. After three seconds anyone can take it back. A white dot marks your tiles.

Copy the board link to play with someone else. Tabs in the same browser profile share a player. To play against yourself, open the link in a private window. You can also move with the arrow keys and claim with Enter or Space.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the local address printed by Wrangler. The client builds before the local Worker starts. After changing the client, run `npm run build` again. Wrangler stores the local board under `.wrangler/`. Local play needs no Cloudflare account.

## How a move travels

The React client sends a cell, its last observed version and a unique operation ID over a native WebSocket. The Worker validates the origin and derives a guest identity from an HTTP-only cookie. One SQLite-backed Durable Object coordinates the board.

The object checks the current tile and commits the event and ownership together. The event sequence becomes the new version of that cell. Two claims against the same version have a single winner. An unrelated capture elsewhere never invalidates the version. Retrying an accepted operation returns its original result. Claiming your own tile cannot extend its protection.

The server broadcasts confirmed changes. The client shows pending input separately and asks for a fresh board on reconnect or a sequence gap. A full snapshot is small at this size. Disconnected clicks are never queued. The server stores protection deadlines so reconnecting cannot restart the countdown.

Presence counts distinct guests across open sockets. Socket attachments preserve identity across hibernation. Ownership persists even after the last player leaves.

## Check the board

```sh
npm run check
npm run build
npx playwright install chromium
npm test
```

Keep the local server running on port 8787 during the browser test. Set `ATLAS_ORIGIN` for a different isolated test address, or `CHROME_CHANNEL=chrome` to use installed Chrome. The test makes real moves. It needs three free tiles and no concurrent outside players.

## Hosting

`npm run deploy` builds and deploys the Worker and static assets with Wrangler. Choose a unique Worker name in `wrangler.jsonc` for your own deployment. The board runs at the Worker’s public `workers.dev` address. Version preview URLs are disabled.

One object gives the board a single order of moves. It also concentrates traffic in one location. The current design keeps the capture history and guest records, and limits bursts per connected guest in memory. A long-running public board will need storage retention and additional abuse controls.
